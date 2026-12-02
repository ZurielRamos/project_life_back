import { Injectable, Logger } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SearchIndexService } from './search-index.service';
import type { ServerTiming } from './server-timing';
import { familiesInQuery, isColorStem, type ColorFamily } from './color-families';
import {
  garmentFamiliesInQuery,
  isGarmentStem,
  productFamily,
  type GarmentFamily,
} from './garment-families';
import { buildFitTerms, fitsInQuery, UNISEX_COVERS, type FitTerm } from './fit-terms';
import { foldText, normalizeQuery, stems } from './search-text';

/**
 * Palabras que nombran ropa en general ("ropa de mujer"): no son contenido
 * del diseño ni una prenda concreta, así que no cuentan como texto.
 */
const GENERIC_CLOTHING = new Set([
  'ropa', 'prenda', 'prendas', 'vestimenta', 'outfit', 'outfits', 'moda',
  'producto', 'productos', 'articulo', 'articulos', 'algo', 'cosas',
]);

/**
 * Parámetros del ranking. Calibrados con el conjunto de consultas de prueba
 * (scripts/search-eval.mjs); cambiar con cuidado y volver a medir.
 */
export const SEARCH_TUNING = {
  /** Candidatos por cada vía (vector y texto). */
  candidates: 300,
  /** Resultados máximos de una búsqueda (paginables). */
  maxResults: 500,
  /** Constante de Reciprocal Rank Fusion. */
  rrfK: 60,
  /** Peso de la vía de texto frente a la vectorial. */
  lexicalWeight: 1,
  /**
   * Solo-vector: cuánto debe destacar un diseño sobre el resto del catálogo
   * (z-score de su similitud) para mostrarse. Separa "darth vader" (≈3,8) de
   * consultas sin nada relevante como "zapatos deportivos" (≈2,2).
   */
  vectorMinZ: 2.5,
  /** Solo-vector: similitud mínima absoluta (red de seguridad). */
  vectorMinSim: 0.2,
  /**
   * Texto: parte del peso (IDF) de la consulta que el diseño debe cubrir.
   * Palabras muy comunes ("ropa", "estilo") pesan poco.
   */
  lexicalMinShare: 0.6,
  /** Multiplicadores. */
  allTermsBoost: 1.2,
  /**
   * Prioridad: prenda > color. El cliente compra una prenda (el color se
   * cambia en la ficha); ambas a la vez se multiplican y van primero.
   *  - productBoost: el nombre exacto del producto ("blusón").
   *  - productFamilyBoost: su familia ("blusa" -> Blusa y Blusón).
   */
  productBoost: 1.6,
  productFamilyBoost: 1.45,
  /** Ajuste (para quién): entre la prenda y el color. Unisex, a medias. */
  fitBoost: 1.4,
  unisexFitBoost: 1.2,
  colorBoost: 1.35,
  preferenceBoost: 1.08,
  /**
   * Umbral de erratas (pg_trgm word_similarity) sobre el título. Erratas
   * reales ("batmn", "aguacte") puntúan ≥ 0,63; con 0,5 "unicornio" casaba
   * con "único" y "paris" con "para".
   */
  typoThreshold: 0.6,
  /** Vida de un ranking en caché (paginación infinita estable). */
  cacheTtlMs: 5 * 60 * 1000,
  cacheLimit: 500,
};

export interface SearchOptions {
  q: string;
  /** Ids visibles en la tienda; null = catálogo completo. */
  scope: string[] | null;
  hideCopyrighted: boolean;
  /** Intereses del visitante (guardados en su dispositivo). */
  preferences?: { collections: string[]; products: string[] };
  /** Clave de caché del contexto (tienda). */
  context: string;
  /** Medición por etapas (opcional). */
  timing?: ServerTiming;
}

interface Candidate {
  id: string;
  sim?: number;
  vRank?: number;
  lRank?: number;
  /** Parte (0..1) del peso de la consulta que cubre el texto del diseño. */
  share?: number;
  typoHit?: boolean;
  codeHit?: boolean;
}

interface CatalogTerms {
  products: {
    id: string;
    /** Raíces del nombre y de su categoría de ajuste ("Blusones"). */
    stems: string[];
    family: GarmentFamily | null;
    fit: string | null;
  }[];
  fits: FitTerm[];
  colors: { folded: string; stems: string[] }[];
  expiresAt: number;
}

/**
 * Búsqueda híbrida de diseños:
 *  1. Candidatos por vector (significado) y por texto completo (palabras,
 *     raíces en español, sin acentos, erratas en el título, código exacto).
 *  2. Fusión de ambos rankings (RRF).
 *  3. Corte de relevancia: lo que solo encuentra el vector debe parecerse lo
 *     suficiente (si no, "sin resultados" en vez de resultados sin sentido).
 *  4. Prioridad a la prenda y el color mencionados y a los intereses.
 */
@Injectable()
export class SearchService {
  private readonly logger = new Logger(SearchService.name);
  private readonly cache = new Map<string, { ids: string[]; expiresAt: number }>();
  private terms: CatalogTerms | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly index: SearchIndexService,
  ) {}

  /** Ids ordenados por relevancia (todos, hasta maxResults). */
  async rank(opts: SearchOptions): Promise<string[]> {
    const qNorm = normalizeQuery(opts.q);
    if (!qNorm) return [];
    const prefs = opts.preferences ?? { collections: [], products: [] };
    const key = [
      opts.context,
      opts.hideCopyrighted ? 1 : 0,
      qNorm,
      prefs.collections.join(','),
      prefs.products.join(','),
    ].join('|');
    const hit = this.cache.get(key);
    if (hit && hit.expiresAt > Date.now()) {
      opts.timing?.add('rank-cache', 0);
      return hit.ids;
    }

    const ids = await this.compute(qNorm, opts, prefs);
    if (this.cache.size >= SEARCH_TUNING.cacheLimit) {
      const oldest = this.cache.keys().next().value;
      if (oldest !== undefined) this.cache.delete(oldest);
    }
    this.cache.set(key, { ids, expiresAt: Date.now() + SEARCH_TUNING.cacheTtlMs });
    return ids;
  }

  /** Olvida los rankings en caché (p. ej. tras reindexar). */
  clearCache(): void {
    this.cache.clear();
    this.terms = null;
  }

  private async compute(
    qNorm: string,
    opts: SearchOptions,
    prefs: { collections: string[]; products: string[] },
  ): Promise<string[]> {
    const T = SEARCH_TUNING;
    await this.index.ensureSchema();

    // El vector puede fallar (sin clave/red): se sigue solo con texto.
    const tm = opts.timing;
    const terms = await this.catalogTerms();

    // Prenda y color mencionados + intereses.
    const qStems = new Set(stems(qNorm));
    // Prenda pedida: por nombre exacto; si no, por familia ("blusa").
    const exactProducts = this.matchProducts(terms, qStems);
    const garmentFamilies = garmentFamiliesInQuery(stems(qNorm));
    const sameFamilyProducts = terms.products
      .filter((p) => p.family && garmentFamilies.includes(p.family))
      .map((p) => p.id);
    const familyProducts = new Set(exactProducts.size ? [] : sameFamilyProducts);
    const wantsProduct = exactProducts.size > 0 || familyProducts.size > 0;
    // Ajuste pedido (para quién): "de mujer", "para niños"...
    const fitKeys = fitsInQuery(terms.fits, stems(qNorm));
    const wantsFit = fitKeys.length > 0;
    const fitOf = new Map(terms.products.map((p) => [p.id, p.fit]));
    const { names: colors, families } = this.colorIntentFrom(terms, qNorm);

    // Prenda y color son ATRIBUTOS: no cuentan para la coincidencia de texto
    // (un sinónimo como "playera" no está escrito en los diseños), solo para
    // subir en el orden. Si la consulta es solo atributos ("playera negra"),
    // los candidatos son los diseños de esa prenda/color.
    const attributeStems = new Set<string>();
    for (const st of qStems) {
      if (isGarmentStem(st) || isColorStem(st)) attributeStems.add(st);
      if (terms.fits.some((f) => f.stems.has(st))) attributeStems.add(st);
    }
    for (const p of terms.products) {
      for (const st of p.stems) if (st.length >= 4 && qStems.has(st)) attributeStems.add(st);
    }
    for (const c of terms.colors) {
      if (c.stems.length && c.stems.every((st) => qStems.has(st))) {
        c.stems.forEach((st) => attributeStems.add(st));
      }
    }
    const contentQuery = qNorm
      .split(/\s+/)
      .filter((w) => {
        // Palabras genéricas de prenda: no describen el diseño.
        if (GENERIC_CLOTHING.has(foldText(w))) return false;
        const st = stems(w);
        return st.length === 0 || !st.every((x) => attributeStems.has(x));
      })
      .join(' ');
    const wantsColor = colors.length > 0 || families.length > 0;
    const attributeOnly =
      (wantsProduct || wantsFit || wantsColor) && stems(contentQuery).length === 0;

    // El vector (llamada al proveedor de IA, ~90 % del tiempo de una
    // búsqueda nueva) no aporta en consultas que son solo atributos
    // ("camiseta negra") o un código de diseño: se omite. Si hace falta, se
    // lanza ya y se espera después de la vía de texto (en paralelo).
    const isCode = /^\d{6}$/.test(qNorm.trim());
    const t0 = performance.now();
    const embeddingPromise: Promise<number[] | null> =
      attributeOnly || isCode
        ? Promise.resolve(null)
        : this.index
            .embedQuery(qNorm)
            .catch((err) => {
              this.logger.warn(`Búsqueda sin vector: ${(err as Error).message}`);
              return null;
            })
            .finally(() => tm?.add('embed', performance.now() - t0));

    // Palabras de contenido (raíces en español) y su rareza en el
    // catálogo (IDF): las comunes ("ropa", "estilo") cuentan poco.
    const tLex = performance.now();
    const lexemeRows: { l: string; df: string }[] = await this.dataSource.query(
      `WITH lx AS (
         SELECT DISTINCT unnest(tsvector_to_array(to_tsvector('spanish', unaccent($1)))) AS l
       )
       SELECT l, (SELECT count(*) FROM design_search ds
                   WHERE ds.document @@ to_tsquery('simple', quote_literal(l))) AS df
         FROM lx`,
      [contentQuery],
    );
    const [{ n: docCount }]: { n: string }[] = await this.dataSource.query(
      `SELECT count(*) AS n FROM design_search`,
    );
    const N = Math.max(1, Number(docCount));
    tm?.add('lexemes', performance.now() - tLex);
    const tSql = performance.now();
    const idf = new Map(
      lexemeRows.map((r) => {
        const df = Number(r.df);
        return [r.l, Math.log(1 + (N - df + 0.5) / (df + 0.5))] as const;
      }),
    );
    const lexemes = [...idf.keys()];
    const idfTotal = [...idf.values()].reduce((a, b) => a + b, 0);

    const runner = this.dataSource.createQueryRunner();
    await runner.connect();
    let vectorRows: { id: string; sim: number }[] = [];
    let lexicalRows: {
      id: string;
      matched: string[];
      typo_hit: boolean;
      code_hit: boolean;
      rank: number;
    }[] = [];
    let stats = { mu: 0, sd: 0 };
    let attributeRows: { id: string }[] = [];
    try {
      await runner.startTransaction();
      // Búsqueda iterativa: con el filtro de tienda no se pierden resultados.
      await runner.query(`SET LOCAL hnsw.ef_search = 200`);
      await runner.query(`SET LOCAL hnsw.iterative_scan = relaxed_order`);
      await runner.query(
        `SET LOCAL pg_trgm.word_similarity_threshold = ${Number(T.typoThreshold)}`,
      );
      // Nunca un diseño sin SEO (título y slug): sería "Generando…" y sin ficha.
      const common = `d.status = 'ready'
        AND EXISTS (SELECT 1 FROM design_seo sx WHERE sx.design_id = d.id
                     AND sx.slug IS NOT NULL AND sx.slug <> '')
        AND ($1::uuid[] IS NULL OR d.id = ANY($1::uuid[]))
        AND ($2::boolean = false OR d.has_copyright = false)
        AND EXISTS (SELECT 1 FROM design_renders r WHERE r.design_id = d.id
                     AND r.status = 'done' AND r.image_url IS NOT NULL)`;
      lexicalRows = await runner.query(
        `WITH q AS (
           SELECT CASE WHEN cardinality($3::text[]) > 0
                       THEN to_tsquery('simple', (SELECT string_agg(quote_literal(l), ' | ') FROM unnest($3::text[]) l))
                  END AS tq_any
         )
         SELECT d.id,
                CASE WHEN ds.document IS NULL THEN '{}'::text[] ELSE ARRAY(
                  SELECT l FROM unnest($3::text[]) l
                   WHERE ds.document @@ to_tsquery('simple', quote_literal(l))) END AS matched,
                COALESCE($4 <% ds.title_norm, false) AS typo_hit,
                (d.code = $5) AS code_hit,
                COALESCE(ts_rank_cd(ds.document, q.tq_any, 32), 0) AS rank
           FROM designs d LEFT JOIN design_search ds ON ds.design_id = d.id, q
          WHERE ${common}
            AND (COALESCE(ds.document @@ q.tq_any, false)
                 OR COALESCE($4 <% ds.title_norm, false) OR d.code = $5)
          LIMIT ${T.candidates * 3}`,
        [opts.scope, opts.hideCopyrighted, lexemes, foldText(qNorm), qNorm.trim()],
      );
      if (attributeOnly) {
        // Todos los atributos pedidos; si no hay resultados, se suelta el de
        // menor prioridad (prenda > ajuste > color).
        // Sin vector, los candidatos incluyen toda la familia ("blusa" ->
        // también Blusón); el nombre exacto sigue primero por su boost.
        const productIds = [...new Set([...exactProducts, ...sameFamilyProducts])];
        const fitProductIds = terms.products
          .filter(
            (p) =>
              p.fit &&
              (fitKeys.includes(p.fit) ||
                (p.fit === 'unisex' && fitKeys.some((k) => UNISEX_COVERS.has(k)))),
          )
          .map((p) => p.id);
        const combos: [boolean, boolean, boolean][] = [
          [true, true, true],
          [true, true, false],
          [true, false, true],
          [true, false, false],
          [false, true, true],
          [false, true, false],
          [false, false, true],
        ];
        const attempts: [string[] | null, boolean][] = [];
        for (const [p, f, c] of combos) {
          if ((p && !productIds.length) || (f && !wantsFit) || (c && !wantsColor)) continue;
          if (!p && !f && !c) continue;
          let products: string[] | null = null;
          if (p && f) products = productIds.filter((id) => fitProductIds.includes(id));
          else if (p) products = productIds;
          else if (f) products = fitProductIds;
          if (products && products.length === 0) continue;
          attempts.push([products, c]);
        }
        for (const [products, useColor] of attempts) {
          attributeRows = await runner.query(
            `SELECT d.id FROM designs d LEFT JOIN design_search ds ON ds.design_id = d.id
              WHERE ${common}
                AND ($3::uuid[] IS NULL OR d.product_id = ANY($3::uuid[]))
                AND ($4::boolean = false
                     OR COALESCE(ds.colors && $5::text[], false)
                     OR COALESCE(ds.color_families && $6::text[], false))
              -- Primero los que lo dicen literalmente ("Crop Top ...").
              ORDER BY COALESCE(ts_rank_cd(ds.document,
                         NULLIF(replace(plainto_tsquery('spanish', unaccent($7))::text, ' & ', ' | '), '')::tsquery, 32), 0) DESC,
                       d.created_at DESC
              LIMIT ${T.candidates}`,
            [opts.scope, opts.hideCopyrighted, products, useColor, colors, families, qNorm],
          );
          if (attributeRows.length) break;
        }
      }
      // Vía vectorial: espera el embedding (ya en marcha desde antes).
      const embedding = await embeddingPromise;
      if (embedding) {
        const literal = `[${embedding.join(',')}]`;
        vectorRows = await runner.query(
          `SELECT de.design_id AS id, 1 - (de.embedding <=> $3::vector) AS sim
             FROM design_embeddings de JOIN designs d ON d.id = de.design_id
            WHERE ${common}
            ORDER BY de.embedding <=> $3::vector
            LIMIT ${T.candidates}`,
          [opts.scope, opts.hideCopyrighted, literal],
        );
        // Distribución de similitudes en el catálogo (muestra si es grande),
        // para saber cuánto destaca cada candidato.
        const sample = N > 3000 ? `TABLESAMPLE BERNOULLI (${((3000 / N) * 100).toFixed(2)})` : '';
        const [row]: { mu: string | null; sd: string | null }[] = await runner.query(
          `SELECT avg(1 - (embedding <=> $1::vector)) AS mu,
                  stddev_pop(1 - (embedding <=> $1::vector)) AS sd
             FROM design_embeddings ${sample}`,
          [literal],
        );
        stats = { mu: Number(row?.mu ?? 0), sd: Number(row?.sd ?? 0) };
      }
      await runner.commitTransaction();
    } catch (err) {
      await runner.rollbackTransaction().catch(() => undefined);
      throw err;
    } finally {
      await runner.release();
      tm?.add('candidates', performance.now() - tSql);
    }
    const tDetails = performance.now();

    // Vía de texto: cobertura del peso de la consulta.
    const lexical = lexicalRows
      .map((r) => ({
        ...r,
        share: idfTotal > 0
          ? (r.matched ?? []).reduce((a, l) => a + (idf.get(l) ?? 0), 0) / idfTotal
          : 0,
      }))
      .filter((r) => r.code_hit || r.typo_hit || r.share >= T.lexicalMinShare)
      .sort(
        (a, b) =>
          Number(b.code_hit) - Number(a.code_hit) ||
          b.share - a.share ||
          Number(b.rank) - Number(a.rank),
      )
      .slice(0, T.candidates);

    // Fusión de rankings.
    const byId = new Map<string, Candidate>();
    const get = (id: string) => {
      let c = byId.get(id);
      if (!c) byId.set(id, (c = { id }));
      return c;
    };
    vectorRows
      .map((r) => ({ id: r.id, sim: Number(r.sim) }))
      .sort((a, b) => b.sim - a.sim) // relaxed_order: reordena exacto
      .forEach((r, i) => Object.assign(get(r.id), { sim: r.sim, vRank: i + 1 }));
    lexical.forEach((r, i) =>
      Object.assign(get(r.id), {
        lRank: i + 1,
        share: r.share,
        typoHit: r.typo_hit,
        codeHit: r.code_hit,
      }),
    );
    // Solo atributos: los diseños de esa prenda/color cuentan como coincidencia.
    attributeRows.forEach((r, i) => {
      const c = get(r.id);
      if (c.lRank === undefined) Object.assign(c, { lRank: lexical.length + i + 1, share: 1 });
    });

    // Corte de relevancia: el texto basta; el vector solo, si destaca.
    const zOf = (sim: number) => (stats.sd > 0 ? (sim - stats.mu) / stats.sd : 0);
    const kept = [...byId.values()].filter(
      (c) =>
        c.lRank !== undefined ||
        (c.sim !== undefined && c.sim >= T.vectorMinSim && zOf(c.sim) >= T.vectorMinZ),
    );
    if (kept.length === 0) return [];

    const details: {
      id: string;
      product_id: string;
      colors: string[] | null;
      color_families: string[] | null;
      collections: string[];
      art_hash: string | null;
    }[] =
      await this.dataSource.query(
        `SELECT d.id, d.product_id, ds.colors, ds.color_families,
                (SELECT pl.image_hash FROM design_placements pl
                  WHERE pl.design_id = d.id AND pl.image_hash IS NOT NULL
                  ORDER BY pl.z_index LIMIT 1) AS art_hash,
                COALESCE((SELECT array_agg(dc.collection_id::text) FROM design_collections dc
                           WHERE dc.design_id = d.id), '{}') AS collections
           FROM designs d LEFT JOIN design_search ds ON ds.design_id = d.id
          WHERE d.id = ANY($1::uuid[])`,
        [kept.map((c) => c.id)],
      );
    const info = new Map(details.map((d) => [d.id, d]));
    const prefCollections = new Set(prefs.collections);
    const prefProducts = new Set(prefs.products);

    const scored = kept.map((c) => {
      let score =
        (c.vRank ? 1 / (T.rrfK + c.vRank) : 0) +
        (c.lRank ? T.lexicalWeight / (T.rrfK + c.lRank) : 0);
      if ((c.share ?? 0) >= 0.999) score *= T.allTermsBoost;
      const d = info.get(c.id);
      if (d) {
        if (exactProducts.has(d.product_id)) score *= T.productBoost;
        else if (familyProducts.has(d.product_id)) score *= T.productFamilyBoost;
        if (wantsFit) {
          const fit = fitOf.get(d.product_id);
          if (fit && fitKeys.includes(fit)) score *= T.fitBoost;
          else if (fit === 'unisex' && fitKeys.some((k) => UNISEX_COVERS.has(k))) {
            score *= T.unisexFitBoost;
          }
        }
        // Color pedido: por nombre exacto o por familia (rojo ~ Vinotinto).
        const byName = colors.length && (d.colors ?? []).some((col) => colors.includes(col));
        const byFamily =
          families.length && (d.color_families ?? []).some((f) => families.includes(f as ColorFamily));
        if (byName || byFamily) score *= T.colorBoost;
        if (prefProducts.has(d.product_id)) score *= T.preferenceBoost;
        if (d.collections.some((id) => prefCollections.has(id))) score *= T.preferenceBoost;
      }
      if (c.codeHit) score += 10; // código exacto: primero
      return { id: c.id, score };
    });
    scored.sort((a, b) => b.score - a.score);

    // Un mismo diseño creado para varios productos (misma imagen): si se
    // pidió una prenda, se muestra solo la variante de esa prenda (o la
    // mejor, si ninguna lo es), para no repetir el mismo arte.
    let ranked = scored;
    if (wantsProduct) {
      const matches = (id: string) => {
        const pid = info.get(id)?.product_id ?? '';
        return exactProducts.has(pid) || familyProducts.has(pid);
      };
      const byArt = new Map<string, { id: string; score: number }[]>();
      for (const s of scored) {
        const hash = info.get(s.id)?.art_hash;
        if (hash) byArt.set(hash, [...(byArt.get(hash) ?? []), s]);
      }
      const drop = new Set<string>();
      for (const group of byArt.values()) {
        if (group.length < 2) continue;
        const keep = group.find((g) => matches(g.id)) ?? group[0];
        for (const g of group) if (g.id !== keep.id) drop.add(g.id);
      }
      ranked = scored.filter((s) => !drop.has(s.id));
    }
    tm?.add('rank-details', performance.now() - tDetails);
    return ranked.slice(0, T.maxResults).map((s) => s.id);
  }

  /**
   * Color pedido en la consulta: nombres exactos de colores del catálogo
   * ("palo rosa") y familias ("roja" -> rojo), en orden de aparición.
   */
  async colorIntent(q: string): Promise<{ names: string[]; families: ColorFamily[] }> {
    return this.colorIntentFrom(await this.catalogTerms(), normalizeQuery(q));
  }

  private colorIntentFrom(
    terms: CatalogTerms,
    qNorm: string,
  ): { names: string[]; families: ColorFamily[] } {
    const qStemList = stems(qNorm);
    const qStems = new Set(qStemList);
    const firstIndex = (c: { stems: string[] }) =>
      Math.min(...c.stems.map((s) => qStemList.indexOf(s)));
    const names = terms.colors
      .filter((c) => c.stems.length > 0 && c.stems.every((s) => qStems.has(s)))
      // Más específico primero ("palo rosa" antes que "rosa"), luego por posición.
      .sort((a, b) => b.stems.length - a.stems.length || firstIndex(a) - firstIndex(b))
      .map((c) => c.folded);
    return { names, families: familiesInQuery(qStemList) };
  }

  /** Productos mencionados: los que más palabras de su nombre coinciden. */
  private matchProducts(terms: CatalogTerms, qStems: Set<string>): Set<string> {
    let best = 0;
    const scores = terms.products.map((p) => {
      const n = p.stems.filter((s) => s.length >= 4 && qStems.has(s)).length;
      best = Math.max(best, n);
      return { id: p.id, n };
    });
    return new Set(best > 0 ? scores.filter((s) => s.n === best).map((s) => s.id) : []);
  }

  /** Nombres de productos y colores del catálogo (caché de 5 min). */
  private async catalogTerms(): Promise<CatalogTerms> {
    if (this.terms && this.terms.expiresAt > Date.now()) return this.terms;
    const [products, colors, fits]: [
      {
        id: string;
        name: string;
        category: string | null;
        fit: string | null;
        fit_category: string | null;
      }[],
      { name: string }[],
      { key: string; name: string }[],
    ] = await Promise.all([
      this.dataSource.query(
        `SELECT p.id, p.name, p.category, p.fit, fc.name AS fit_category
           FROM products p LEFT JOIN fit_categories fc ON fc.id = p.fit_category_id`,
      ),
      this.dataSource.query(`SELECT DISTINCT name FROM product_colors`),
      this.dataSource.query(`SELECT key, name FROM fits`).catch(() => []),
    ]);
    this.terms = {
      products: products.map((p) => ({
        id: p.id,
        // La categoría de ajuste ("Blusones") también nombra la prenda.
        stems: [...new Set([...stems(p.name), ...stems(p.fit_category ?? '')])],
        family:
          productFamily(p.name, p.category) ??
          productFamily(p.fit_category ?? '', null),
        fit: p.fit,
      })),
      fits: buildFitTerms(fits),
      colors: colors.map((c) => ({ folded: foldText(c.name), stems: stems(c.name) })),
      expiresAt: Date.now() + 5 * 60 * 1000,
    };
    return this.terms;
  }
}
