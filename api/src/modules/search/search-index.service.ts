import { InjectQueue } from '@nestjs/bullmq';
import { Injectable, Logger, OnModuleInit } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Queue } from 'bullmq';
import { DataSource } from 'typeorm';
import { AiService } from '../ai/ai.service';
import { hexToFamily } from './color-families';
import { SEARCH_QUEUE, type SearchJob } from './search.queue';
import {
  embeddingText,
  foldText,
  normalizeQuery,
  textHash,
  type DesignSearchSource,
} from './search-text';

const QUERY_CACHE_LIMIT = 2000;

/**
 * Índice de búsqueda de diseños (tablas fuera de TypeORM, para que
 * `synchronize` no toque columnas vectoriales):
 *  - design_embeddings: vector del texto completo del diseño (+ modelo y
 *    hash del texto: solo se recalcula si cambia algo o cambia el modelo).
 *  - design_search: documento de texto completo en español sin acentos
 *    (tsvector con pesos) + título normalizado para tolerar erratas.
 *  - search_query_embeddings: caché de vectores de consultas.
 *  - search_logs: búsquedas hechas en las tiendas (sin datos del cliente).
 */
@Injectable()
export class SearchIndexService implements OnModuleInit {
  private readonly logger = new Logger(SearchIndexService.name);
  private readonly queryCache = new Map<string, number[]>();
  private schemaReady: Promise<void> | null = null;

  constructor(
    private readonly dataSource: DataSource,
    private readonly aiService: AiService,
    private readonly configService: ConfigService,
    @InjectQueue(SEARCH_QUEUE) private readonly queue: Queue<SearchJob>,
  ) {}

  get model(): string {
    return (
      this.configService.get<string>('OPENROUTER_EMBEDDING_MODEL') ??
      'openai/text-embedding-3-small'
    );
  }

  async onModuleInit(): Promise<void> {
    try {
      await this.ensureSchema();
      // Indexa en segundo plano lo que falte o esté desactualizado.
      await this.queue.add(
        'reindex-stale',
        { type: 'reindex-stale' },
        { jobId: 'reindex-stale', removeOnComplete: true, removeOnFail: true },
      );
    } catch (err) {
      this.logger.error('No se pudo preparar el índice de búsqueda', err as Error);
    }
  }

  /** Crea extensiones, tablas e índices si faltan (idempotente). */
  ensureSchema(): Promise<void> {
    this.schemaReady ??= (async () => {
      const q = (sql: string) => this.dataSource.query(sql);
      await q(`CREATE EXTENSION IF NOT EXISTS vector`);
      await q(`CREATE EXTENSION IF NOT EXISTS unaccent`);
      await q(`CREATE EXTENSION IF NOT EXISTS pg_trgm`);
      await q(`CREATE TABLE IF NOT EXISTS design_embeddings (
        design_id uuid PRIMARY KEY,
        embedding vector(1536),
        updated_at timestamptz NOT NULL DEFAULT now())`);
      await q(`ALTER TABLE design_embeddings
        ADD COLUMN IF NOT EXISTS model text,
        ADD COLUMN IF NOT EXISTS text_hash text`);
      // HNSW: búsqueda aproximada rápida aunque haya miles de diseños.
      await q(`CREATE INDEX IF NOT EXISTS design_embeddings_hnsw
        ON design_embeddings USING hnsw (embedding vector_cosine_ops)`);
      await q(`CREATE TABLE IF NOT EXISTS design_search (
        design_id uuid PRIMARY KEY,
        title_norm text NOT NULL,
        colors text[] NOT NULL DEFAULT '{}',
        document tsvector NOT NULL,
        updated_at timestamptz NOT NULL DEFAULT now())`);
      await q(`ALTER TABLE design_search ADD COLUMN IF NOT EXISTS color_families text[]`);
      await q(`CREATE INDEX IF NOT EXISTS design_search_document
        ON design_search USING gin (document)`);
      await q(`CREATE INDEX IF NOT EXISTS design_search_title_trgm
        ON design_search USING gin (title_norm gin_trgm_ops)`);
      await q(`CREATE TABLE IF NOT EXISTS search_query_embeddings (
        query_norm text NOT NULL,
        model text NOT NULL,
        embedding vector(1536) NOT NULL,
        hits integer NOT NULL DEFAULT 1,
        created_at timestamptz NOT NULL DEFAULT now(),
        last_used_at timestamptz NOT NULL DEFAULT now(),
        PRIMARY KEY (query_norm, model))`);
      await q(`CREATE TABLE IF NOT EXISTS search_logs (
        id uuid PRIMARY KEY DEFAULT uuid_generate_v4(),
        store_id uuid NULL,
        query text NOT NULL,
        query_norm text NOT NULL,
        results integer NOT NULL,
        clicked_design_id uuid NULL,
        clicked_position integer NULL,
        clicked_at timestamptz NULL,
        created_at timestamptz NOT NULL DEFAULT now())`);
      await q(`CREATE INDEX IF NOT EXISTS search_logs_store_created
        ON search_logs (store_id, created_at DESC)`);
    })().catch((err) => {
      this.schemaReady = null;
      throw err;
    });
    return this.schemaReady;
  }

  /** Encola la indexación de diseños concretos (tras cambios). */
  async enqueue(designIds: string[]): Promise<void> {
    if (designIds.length === 0) return;
    await this.queue.add(
      'index',
      { type: 'index', designIds },
      { removeOnComplete: true, removeOnFail: 50 },
    );
  }

  /** Encola reindexar todo lo desactualizado (un job a la vez). */
  async enqueueStale(): Promise<void> {
    await this.queue.add(
      'reindex-stale',
      { type: 'reindex-stale' },
      { jobId: 'reindex-stale', removeOnComplete: true, removeOnFail: true },
    );
  }

  /**
   * Indexa un diseño: documento de texto completo (siempre) y vector (solo
   * si el texto o el modelo cambiaron). Devuelve false si no hay SEO aún.
   */
  async indexDesign(designId: string): Promise<boolean> {
    await this.ensureSchema();
    const src = await this.loadSource(designId);
    if (!src) {
      await this.dataSource.query(`DELETE FROM design_search WHERE design_id = $1`, [designId]);
      return false;
    }
    const f = (s: string) => foldText(s);
    await this.dataSource.query(
      `INSERT INTO design_search (design_id, title_norm, colors, color_families, document, updated_at)
       VALUES ($1, $2, $3, $8,
         setweight(to_tsvector('spanish', unaccent($4)), 'A') ||
         setweight(to_tsvector('spanish', unaccent($5)), 'B') ||
         setweight(to_tsvector('spanish', unaccent($6)), 'C') ||
         setweight(to_tsvector('spanish', unaccent($7)), 'D'),
         now())
       ON CONFLICT (design_id) DO UPDATE SET
         title_norm = EXCLUDED.title_norm, colors = EXCLUDED.colors,
         color_families = EXCLUDED.color_families,
         document = EXCLUDED.document, updated_at = now()`,
      [
        designId,
        f([src.title, ...src.collections].join(' ')),
        src.colors.map(f),
        src.title,
        [src.productName, src.category ?? '', ...src.collections].join(' '),
        [...src.keywords, ...src.colors].join(' '),
        src.description,
        [...new Set(src.colorHexes.map(hexToFamily).filter(Boolean))],
      ],
    );

    const text = embeddingText(src);
    const hash = textHash(this.model, text);
    const [current]: { text_hash: string | null }[] = await this.dataSource.query(
      `SELECT text_hash FROM design_embeddings WHERE design_id = $1`,
      [designId],
    );
    if (current?.text_hash === hash) return true;

    const embedding = await this.aiService.embed(text);
    await this.dataSource.query(
      `INSERT INTO design_embeddings (design_id, embedding, model, text_hash, updated_at)
       VALUES ($1, $2::vector, $3, $4, now())
       ON CONFLICT (design_id) DO UPDATE SET embedding = EXCLUDED.embedding,
         model = EXCLUDED.model, text_hash = EXCLUDED.text_hash, updated_at = now()`,
      [designId, `[${embedding.join(',')}]`, this.model, hash],
    );
    return true;
  }

  /**
   * Reindexa los diseños con SEO cuyo índice falta o está desactualizado
   * (sin vector, sin documento, otro modelo o sin hash). Los cambios
   * posteriores se reindexan al momento (SEO, colecciones).
   */
  async reindexStale(): Promise<number> {
    await this.ensureSchema();
    const rows: { id: string }[] = await this.dataSource.query(
      `SELECT d.id FROM designs d
         JOIN design_seo s ON s.design_id = d.id
         LEFT JOIN design_embeddings e ON e.design_id = d.id
         LEFT JOIN design_search ds ON ds.design_id = d.id
        WHERE ds.design_id IS NULL OR e.design_id IS NULL
           OR e.model IS DISTINCT FROM $1 OR e.text_hash IS NULL
           OR ds.color_families IS NULL
        ORDER BY d.created_at DESC`,
      [this.model],
    );
    let done = 0;
    for (const { id } of rows) {
      try {
        if (await this.indexDesign(id)) done++;
      } catch (err) {
        this.logger.warn(`No se pudo indexar ${id}: ${(err as Error).message}`);
      }
    }
    if (rows.length) this.logger.log(`Búsqueda: ${done}/${rows.length} diseño(s) indexados`);
    return done;
  }

  /**
   * Vector de una consulta, con caché en memoria y en BD: las consultas
   * repetidas no vuelven a llamar al proveedor de IA.
   */
  async embedQuery(raw: string): Promise<number[]> {
    const key = normalizeQuery(raw);
    const memKey = `${this.model}|${key}`;
    const cached = this.queryCache.get(memKey);
    if (cached) {
      // Refresca su posición (LRU) y cuenta el uso sin esperar.
      this.queryCache.delete(memKey);
      this.queryCache.set(memKey, cached);
      void this.touchQuery(key);
      return cached;
    }
    await this.ensureSchema();
    // SELECT (no UPDATE … RETURNING: con TypeORM devuelve [filas, nº]).
    const [row]: { embedding: string }[] = await this.dataSource.query(
      `SELECT embedding::text AS embedding FROM search_query_embeddings
        WHERE query_norm = $1 AND model = $2`,
      [key, this.model],
    );
    let vector: number[];
    if (row) {
      vector = JSON.parse(row.embedding) as number[];
      void this.touchQuery(key);
    } else {
      vector = await this.aiService.embed(key);
      await this.dataSource.query(
        `INSERT INTO search_query_embeddings (query_norm, model, embedding)
         VALUES ($1, $2, $3::vector)
         ON CONFLICT (query_norm, model) DO UPDATE SET hits = search_query_embeddings.hits + 1,
           last_used_at = now()`,
        [key, this.model, `[${vector.join(',')}]`],
      );
    }
    if (this.queryCache.size >= QUERY_CACHE_LIMIT) {
      const oldest = this.queryCache.keys().next().value;
      if (oldest !== undefined) this.queryCache.delete(oldest);
    }
    this.queryCache.set(memKey, vector);
    return vector;
  }

  private async touchQuery(key: string): Promise<void> {
    await this.dataSource
      .query(
        `UPDATE search_query_embeddings SET hits = hits + 1, last_used_at = now()
          WHERE query_norm = $1 AND model = $2`,
        [key, this.model],
      )
      .catch(() => undefined);
  }

  /** Datos de búsqueda de un diseño (null si aún no tiene SEO). */
  private async loadSource(designId: string): Promise<DesignSearchSource | null> {
    const [row]: {
      title: string;
      description: string | null;
      keywords: string[] | null;
      product_name: string;
      category: string | null;
      collections: string[];
      colors: string[];
      color_hexes: string[];
    }[] = await this.dataSource.query(
      `SELECT s.title, s.description, s.keywords, p.name AS product_name, p.category,
              COALESCE((SELECT array_agg(c.name ORDER BY c.name)
                          FROM design_collections dc JOIN collections c ON c.id = dc.collection_id
                         WHERE dc.design_id = d.id), '{}') AS collections,
              COALESCE((SELECT array_agg(DISTINCT r.color_name)
                          FROM design_renders r
                         WHERE r.design_id = d.id AND r.status = 'done' AND r.color_name IS NOT NULL), '{}') AS colors,
              COALESCE((SELECT array_agg(DISTINCT r.color_hex)
                          FROM design_renders r
                         WHERE r.design_id = d.id AND r.status = 'done' AND r.color_hex IS NOT NULL), '{}') AS color_hexes
         FROM designs d
         JOIN design_seo s ON s.design_id = d.id
         JOIN products p ON p.id = d.product_id
        WHERE d.id = $1`,
      [designId],
    );
    if (!row) return null;
    return {
      title: row.title,
      productName: row.product_name,
      category: row.category,
      collections: row.collections ?? [],
      colors: row.colors ?? [],
      colorHexes: row.color_hexes ?? [],
      keywords: row.keywords ?? [],
      description: row.description ?? '',
    };
  }
}
