import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import type { SmartObject } from 'sudomock';
import { AiService } from '../ai/ai.service';
import { Design } from '../designs/entities/design.entity';
import { DesignRender } from '../designs/entities/design-render.entity';
import type { ProductFit } from '../products/entities/product.entity';
import {
  ListStorefrontDesignsDto,
  type StorefrontSort,
} from './dto/list-storefront-designs.dto';
import { SearchStorefrontDesignsDto } from './dto/search-storefront-designs.dto';
import { StoresService } from '../stores/stores.service';
import type { ProductOverrides } from '../stores/product-overrides';

/** Un color del producto con todas sus imágenes (renders). */
export interface StorefrontColor {
  id: string | null;
  name: string | null;
  hex: string | null;
  /** Todas las imágenes renderizadas de este color, ordenadas. */
  images: string[];
}

/** Talla disponible del producto. */
export interface StorefrontSize {
  name: string;
  label: string | null;
  /**
   * Precio específico de la talla en centavos (o null para usar el precio
   * base del producto, `priceCents`).
   */
  priceCents: number | null;
  /**
   * Medidas por dimensión del size chart (claves = sizeChartColumns).
   * Para la guía de tallas pública.
   */
  measurements: Record<string, number>;
}

/** Producto de tienda derivado de un diseño listo. */
export interface StorefrontProduct {
  id: string;
  /** Código público de 6 dígitos para búsqueda. */
  code: string | null;
  name: string;
  slug: string | null;
  description: string | null;
  fit: ProductFit | null;
  category: string | null;
  priceCents: number | null;
  currency: string | null;
  /** Portada: primera imagen del color principal. */
  cover: string | null;
  /** Colores disponibles, cada uno con su lista de imágenes. */
  colors: StorefrontColor[];
  /** Tallas disponibles (solo en el detalle). */
  sizes: StorefrontSize[];
  /** Dimensiones del size chart (columnas), p.ej. ["Chest","Sleeve"]. */
  sizeChartColumns: string[];
  /** Unidad del size chart ("cm" | "inch"). */
  sizeChartUnit: string | null;
  /** Marca de la prenda. */
  brand: string | null;
  /** Descripción de la prenda (no del diseño). */
  productDescription: string | null;
  /** Composición de la tela (solo en el detalle). */
  composition: string | null;
  /** Instrucciones de cuidado (solo en el detalle). */
  careInstructions: string | null;
  createdAt: string;
  /**
   * Datos para "crea tu propia camiseta": permiten al front dibujar el
   * lienzo del área de diseño y disparar el render con la imagen del usuario.
   * Null si el diseño no se puede personalizar (sin sesión/mockup/dise).
   */
  customization: StorefrontCustomization | null;
}

/** Datos públicos para personalizar un producto con imagen propia. */
export interface StorefrontCustomization {
  /** Producto base a renderizar. */
  productId: string;
  /** Sesión (la que generó los renders de este diseño) a reemplazar. */
  sessionId: string;
  /** uuid del smart object "dise" del primer mockup de la sesión. */
  designSmartObjectUuid: string;
  /** Tamaño del área de diseño en px (lienzo). */
  areaWidthPx: number;
  areaHeightPx: number;
}

/** Respuesta paginada de la tienda. */
export interface StorefrontListResult {
  items: StorefrontProduct[];
  total: number;
  limit: number;
  offset: number;
}

@Injectable()
export class StorefrontService {
  constructor(
    @InjectRepository(Design)
    private readonly designsRepository: Repository<Design>,
    private readonly dataSource: DataSource,
    private readonly aiService: AiService,
    private readonly storesService: StoresService,
  ) {}

  /**
   * true si hay que ocultar los diseños con copyright de la tienda pública
   * (HIDE_COPYRIGHTED_DESIGNS=true). Se lee en cada petición.
   */
  private hideCopyrighted(): boolean {
    return process.env.HIDE_COPYRIGHTED_DESIGNS === 'true';
  }

  /**
   * Ids de diseños visibles para la tienda indicada (por slug) y sus ajustes
   * de productos. `scope` es null si no se pidió tienda (catálogo completo).
   * Lanza 404 si la tienda no existe o está inactiva.
   */
  private async resolveStoreContext(slug?: string): Promise<{
    scope: string[] | null;
    overrides: ProductOverrides;
  }> {
    if (!slug) return { scope: null, overrides: {} };
    const store = await this.storesService.findActiveBySlug(slug);
    if (!store) {
      throw new NotFoundException('Tienda no encontrada');
    }
    return {
      scope: await this.storesService.getVisibleDesignIds(store.id),
      overrides: store.productOverrides ?? {},
    };
  }

  /**
   * Búsqueda SEMÁNTICA pública de diseños. Embebe la consulta con el mismo
   * modelo usado al indexar y ordena por distancia coseno (pgvector) contra
   * los embeddings guardados en `design_embeddings`. Solo devuelve diseños
   * publicados (status 'ready') y con al menos una imagen lista.
   *
   * Resiliente: si el embedding falla (p. ej. sin API key o red caída), cae
   * a la búsqueda por texto (ILIKE) para no dejar al usuario sin resultados.
   */
  async search(
    query: SearchStorefrontDesignsDto,
  ): Promise<StorefrontListResult> {
    const limit = query.limit ?? 24;
    const offset = query.offset ?? 0;
    const q = (query.q ?? '').trim();

    if (!q) {
      return { items: [], total: 0, limit, offset };
    }

    const { scope, overrides } = await this.resolveStoreContext(query.store);
    if (scope && scope.length === 0) {
      return { items: [], total: 0, limit, offset };
    }

    let embedding: number[] | null = null;
    try {
      embedding = await this.aiService.embed(q);
    } catch {
      embedding = null;
    }

    // Fallback a texto si no pudimos generar el vector.
    if (!embedding) {
      return this.listDesigns({ q, limit, offset, store: query.store });
    }

    const literal = `[${embedding.join(',')}]`;

    // ids de diseños ordenados por similitud (menor distancia coseno primero).
    const rows: { design_id: string }[] = await this.dataSource.query(
      `SELECT de.design_id
         FROM design_embeddings de
         JOIN designs d ON d.id = de.design_id
        WHERE de.embedding IS NOT NULL
          AND d.status = 'ready'
          AND ($4::boolean = false OR d.has_copyright = false)
          AND ($3::uuid[] IS NULL OR d.id = ANY($3::uuid[]))
        ORDER BY de.embedding <=> $1::vector
        LIMIT $2`,
      [literal, limit + offset + 50, scope, this.hideCopyrighted()],
    );

    const orderedIds = rows.map((r) => r.design_id);
    if (orderedIds.length === 0) {
      // Sin vecinos: intentamos texto como último recurso.
      return this.listDesigns({ q, limit, offset, store: query.store });
    }

    // Cargamos los diseños y preservamos el orden de similitud.
    const designs = await this.designsRepository.find({
      where: {
        id: In(orderedIds),
        status: 'ready',
        ...(this.hideCopyrighted() ? { hasCopyright: false } : {}),
      },
      relations: { product: true, seo: true, renders: true },
    });
    const byId = new Map(designs.map((d) => [d.id, d]));

    const mapped = orderedIds
      .map((id) => byId.get(id))
      .filter((d): d is Design => !!d)
      .map((d) => this.toStorefrontProduct(d, overrides))
      // Solo productos con portada (imagen lista).
      .filter((p) => p.cover !== null);

    return {
      items: mapped.slice(offset, offset + limit),
      total: mapped.length,
      limit,
      offset,
    };
  }

  /**
   * Lista diseños publicables (status 'ready') como productos de tienda,
   * filtrando por género (fit), categoría y texto. Público, sin auth.
   */
  async listDesigns(
    query: ListStorefrontDesignsDto,
  ): Promise<StorefrontListResult> {
    const limit = query.limit ?? 24;
    const offset = query.offset ?? 0;

    const { scope, overrides } = await this.resolveStoreContext(query.store);
    if (scope && scope.length === 0) {
      return { items: [], total: 0, limit, offset };
    }

    const qb = this.designsRepository
      .createQueryBuilder('design')
      .leftJoinAndSelect('design.product', 'product')
      .leftJoinAndSelect('design.seo', 'seo')
      .leftJoinAndSelect('design.renders', 'render', 'render.status = :done', {
        done: 'done',
      })
      .where('design.status = :ready', { ready: 'ready' });

    if (this.hideCopyrighted()) {
      qb.andWhere('design.has_copyright = false');
    }
    if (scope) {
      qb.andWhere('design.id IN (:...scope)', { scope });
    }
    if (query.fit) {
      qb.andWhere('product.fit = :fit', { fit: query.fit });
    }
    if (query.category) {
      qb.andWhere('LOWER(product.category) = LOWER(:category)', {
        category: query.category,
      });
    }
    if (query.q) {
      qb.andWhere(
        '(design.name ILIKE :q OR product.name ILIKE :q OR design.code = :code)',
        { q: `%${query.q}%`, code: query.q.trim() },
      );
    }
    if (query.product) {
      qb.andWhere('product.id = :product', { product: query.product });
    }
    // Selección manual: solo esos diseños (sin salir del alcance de la tienda).
    const ids = query.ids
      ? [...new Set(query.ids.toLowerCase().split(','))]
      : null;
    if (ids) {
      qb.andWhere('design.id IN (:...ids)', { ids });
    }

    qb.orderBy('design.created_at', query.sort === 'oldest' ? 'ASC' : 'DESC');

    const designs = await qb.getMany();
    const mapped = designs.map((d) => this.toStorefrontProduct(d, overrides));

    // Solo productos con al menos una imagen lista.
    const withImage = this.sortProducts(
      mapped.filter((p) => p.cover !== null),
      query.sort,
      ids,
    );

    return {
      items: withImage.slice(offset, offset + limit),
      total: withImage.length,
      limit,
      offset,
    };
  }

  /**
   * Orden en memoria de los productos ya filtrados. La selección manual
   * respeta el orden de `ids`; los precios nulos van al final.
   */
  private sortProducts(
    items: StorefrontProduct[],
    sort: StorefrontSort | undefined,
    ids: string[] | null,
  ): StorefrontProduct[] {
    if (ids) {
      const pos = new Map(ids.map((id, i) => [id, i]));
      return [...items].sort(
        (a, b) => (pos.get(a.id) ?? 0) - (pos.get(b.id) ?? 0),
      );
    }
    if (sort === 'price-asc' || sort === 'price-desc') {
      const dir = sort === 'price-asc' ? 1 : -1;
      return [...items].sort((a, b) => {
        if (a.priceCents == null) return b.priceCents == null ? 0 : 1;
        if (b.priceCents == null) return -1;
        return (a.priceCents - b.priceCents) * dir;
      });
    }
    if (sort === 'random') {
      const out = [...items];
      for (let i = out.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [out[i], out[j]] = [out[j], out[i]];
      }
      return out;
    }
    return items;
  }

  /** Detalle de un producto de tienda por slug SEO. */
  async getBySlug(
    slug: string,
    storeSlug?: string,
  ): Promise<StorefrontProduct> {
    const { scope, overrides } = await this.resolveStoreContext(storeSlug);
    const qb = this.designsRepository
      .createQueryBuilder('design')
      .leftJoinAndSelect('design.product', 'product')
      .leftJoinAndSelect('product.sizes', 'size')
      .leftJoinAndSelect('product.colors', 'color')
      .leftJoinAndSelect('product.photoSessions', 'session')
      .leftJoinAndSelect('session.mockups', 'mockup')
      .leftJoinAndSelect('design.seo', 'seo')
      .leftJoinAndSelect('design.renders', 'render', 'render.status = :done', {
        done: 'done',
      })
      .where('seo.slug = :slug', { slug })
      .andWhere('design.status = :ready', { ready: 'ready' });

    if (this.hideCopyrighted()) {
      qb.andWhere('design.has_copyright = false');
    }
    if (scope) {
      // Lista vacía => ningún diseño visible en esta tienda.
      qb.andWhere('design.id IN (:...scope)', {
        scope: scope.length ? scope : ['00000000-0000-0000-0000-000000000000'],
      });
    }
    const design = await qb.getOne();

    if (!design) {
      throw new NotFoundException('Producto no encontrado');
    }
    return this.toStorefrontProduct(design, overrides);
  }

  /**
   * Convierte un diseño en producto de tienda. `overrides` son los ajustes de
   * la tienda: cada dato ajustado reemplaza al del catálogo.
   */
  private toStorefrontProduct(
    design: Design,
    overrides: ProductOverrides = {},
  ): StorefrontProduct {
    const product = design.product ?? null;
    const ov = (product && overrides[product.id]) || {};
    const renders = (design.renders ?? [])
      .filter((r) => r.status === 'done' && r.imageUrl)
      .sort((a, b) => a.position - b.position);

    // Agrupar renders por color, preservando el orden de aparición.
    // Cada color conserva TODAS sus imágenes (varios renders por color).
    const byColor = new Map<string, StorefrontColor>();
    for (const r of renders) {
      const key = r.colorId ?? `__nocolor__${r.colorHex ?? r.colorName ?? ''}`;
      let color = byColor.get(key);
      if (!color) {
        color = {
          id: r.colorId,
          name: r.colorName,
          hex: r.colorHex,
          images: [],
        };
        byColor.set(key, color);
      }
      color.images.push(r.imageUrl as string);
    }

    const colors = [...byColor.values()];
    const cover = colors[0]?.images[0] ?? null;

    const customization = this.buildCustomization(design, renders);

    // Tallas (solo vienen cargadas en el detalle via getBySlug).
    // La tienda puede ocultar tallas y cambiar su nombre o precio.
    const sizes: StorefrontSize[] = (product?.sizes ?? [])
      .slice()
      .sort((a, b) => a.position - b.position)
      .filter((s) => !ov.sizes?.[s.id]?.hidden)
      .map((s) => {
        const so = ov.sizes?.[s.id];
        return {
          name: s.name,
          label: so?.label ?? s.labelName,
          priceCents: so?.priceCents ?? s.priceCents ?? null,
          measurements: s.measurements ?? {},
        };
      });

    return {
      id: design.id,
      code: design.code ?? null,
      name: design.seo?.title ?? design.name,
      slug: design.seo?.slug ?? null,
      description:
        design.seo?.metaDescription ?? design.seo?.description ?? null,
      fit: product?.fit ?? null,
      category: product?.category ?? null,
      priceCents: ov.priceCents ?? product?.basePriceCents ?? null,
      currency: product?.currency ?? null,
      cover,
      colors,
      sizes,
      sizeChartColumns: product?.sizeChartColumns ?? [],
      sizeChartUnit: product?.sizeChartUnit ?? null,
      brand: ov.brand ?? product?.brand ?? null,
      productDescription: ov.description ?? product?.description ?? null,
      composition: ov.composition ?? product?.composition ?? null,
      careInstructions: ov.careInstructions ?? product?.careInstructions ?? null,
      createdAt:
        design.createdAt instanceof Date
          ? design.createdAt.toISOString()
          : String(design.createdAt),
      customization,
    };
  }

  /**
   * Construye los datos de personalización: la sesión que generó los renders
   * de este diseño y el smart object "dise" (uuid + tamaño) de su primer
   * mockup, para que el front dibuje el lienzo y dispare el render. Devuelve
   * null si falta cualquier pieza.
   */
  private buildCustomization(
    design: Design,
    doneRenders: DesignRender[],
  ): StorefrontCustomization | null {
    const product = design.product;
    if (!product) return null;

    // Sesión usada por los renders (la primera que aparezca).
    const sessionId = doneRenders[0]?.sessionId;
    if (!sessionId) return null;
    const session = (product.photoSessions ?? []).find(
      (s) => s.id === sessionId,
    );
    if (!session) return null;

    // Primer mockup de esa sesión (por posición) y su smart object "dise".
    const mockup = [...(session.mockups ?? [])].sort(
      (a, b) => a.position - b.position,
    )[0];
    if (!mockup) return null;

    const smartObjects = (mockup.smartObjects ?? []) as SmartObject[];
    const dise = smartObjects.find((so) =>
      (so.name ?? '').toLowerCase().startsWith('dise'),
    );
    if (!dise) return null;

    return {
      productId: product.id,
      sessionId: session.id,
      designSmartObjectUuid: dise.uuid,
      areaWidthPx: dise.size?.width ?? 0,
      areaHeightPx: dise.size?.height ?? 0,
    };
  }
}
