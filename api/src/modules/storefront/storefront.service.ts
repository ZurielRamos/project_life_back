import { Injectable, Logger, NotFoundException } from '@nestjs/common';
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
import { SearchInsightsService } from '../search/search-insights.service';
import { SearchService } from '../search/search.service';
import { ServerTiming } from '../search/server-timing';
import { hexToFamily, type ColorFamily } from '../search/color-families';
import { foldText } from '../search/search-text';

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
  /** Talla predefinida del producto (la que se muestra seleccionada). */
  isDefault: boolean;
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
  /** Producto (prenda) del catálogo: para los intereses del visitante. */
  productId: string | null;
  /** Colecciones temáticas del diseño. */
  collections: { id: string; name: string }[];
  /** Solo en búsquedas: color pedido que se muestra primero. */
  highlightColorId?: string | null;
  /** Composición de la tela (solo en el detalle). */
  composition: string | null;
  /** Tiempo de fabricación sobre pedido, en días (null = no informado). */
  leadTimeMinDays: number | null;
  leadTimeMaxDays: number | null;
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
  /** Solo en búsquedas (primera página): para registrar el clic. */
  searchId?: string | null;
}

@Injectable()
export class StorefrontService {
  constructor(
    @InjectRepository(Design)
    private readonly designsRepository: Repository<Design>,
    private readonly dataSource: DataSource,
    private readonly aiService: AiService,
    private readonly storesService: StoresService,
    private readonly searchService: SearchService,
    private readonly searchInsights: SearchInsightsService,
  ) {}

  private readonly logger = new Logger(StorefrontService.name);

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
    storeId: string | null;
  }> {
    if (!slug) return { scope: null, overrides: {}, storeId: null };
    const store = await this.storesService.findActiveBySlug(slug);
    if (!store) {
      throw new NotFoundException('Tienda no encontrada');
    }
    return {
      scope: await this.storesService.getVisibleDesignIds(store.id),
      overrides: store.productOverrides ?? {},
      storeId: store.id,
    };
  }

  /**
   * Búsqueda pública de diseños: motor híbrido (vectores + texto completo,
   * ver SearchService). Pagina sobre un ranking estable en caché, para el
   * scroll infinito. Registra la primera página (consulta, tienda y nº de
   * resultados; nada del cliente) y devuelve `searchId` para medir clics.
   */
  async search(
    query: SearchStorefrontDesignsDto,
    timing = new ServerTiming(),
  ): Promise<StorefrontListResult> {
    const limit = query.limit ?? 24;
    const offset = query.offset ?? 0;
    const q = (query.q ?? '').trim();
    if (!q) {
      return { items: [], total: 0, limit, offset };
    }
    const { scope, overrides, storeId } = await timing.time(
      'store',
      this.resolveStoreContext(query.store),
    );
    if (scope && scope.length === 0) {
      return { items: [], total: 0, limit, offset };
    }

    let ids: string[];
    try {
      ids = await this.searchService.rank({
        q,
        scope,
        hideCopyrighted: this.hideCopyrighted(),
        preferences: { collections: query.pc ?? [], products: query.pp ?? [] },
        context: storeId ?? 'all',
        timing,
      });
    } catch (err) {
      // Último recurso: búsqueda simple por texto.
      this.logger.error('Búsqueda híbrida fallida', err as Error);
      return this.listDesigns({ q, limit, offset, store: query.store });
    }

    const pageIds = ids.slice(offset, offset + limit);
    const designs = pageIds.length
      ? await timing.time(
          'page',
          this.designsRepository.find({
            where: { id: In(pageIds) },
            relations: { product: true, seo: true, renders: true, collections: true },
          }),
        )
      : [];
    const byId = new Map(designs.map((d) => [d.id, d]));
    // Color pedido ("camiseta roja"): cada diseño que lo tenga se muestra
    // en ese color (portada y primer punto) y la ficha se abre en él.
    const intent = await this.searchService.colorIntent(q);
    const items = pageIds
      .map((id) => byId.get(id))
      .filter((d): d is Design => !!d)
      .map((d) => this.highlightColor(this.toStorefrontProduct(d, overrides), intent));

    const searchId =
      offset === 0
        ? await timing.time('log', this.searchInsights.log(storeId, q, ids.length))
        : null;
    return { items, total: ids.length, limit, offset, searchId };
  }

  /**
   * Pone primero el color pedido (por nombre exacto o, si no, por familia
   * calculada del hex). Sin coincidencia, el producto queda igual.
   */
  private highlightColor(
    product: StorefrontProduct,
    intent: { names: string[]; families: ColorFamily[] },
  ): StorefrontProduct {
    if (!intent.names.length && !intent.families.length) return product;
    const colors = product.colors;
    let index = -1;
    for (const name of intent.names) {
      index = colors.findIndex((c) => c.images.length && foldText(c.name ?? '') === name);
      if (index >= 0) break;
    }
    if (index < 0) {
      for (const family of intent.families) {
        index = colors.findIndex((c) => c.images.length && hexToFamily(c.hex) === family);
        if (index >= 0) break;
      }
    }
    if (index < 0) return product;
    const chosen = colors[index];
    return {
      ...product,
      colors: [chosen, ...colors.filter((_, i) => i !== index)],
      cover: chosen.images[0] ?? product.cover,
      highlightColorId: chosen.id ?? null,
    };
  }

  /** Clic en un resultado de búsqueda. */
  recordSearchClick(searchId: string, designId: string, position: number) {
    return this.searchInsights.click(searchId, designId, position);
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
      .leftJoinAndSelect('design.collections', 'collection')
      .leftJoinAndSelect('design.renders', 'render', 'render.status = :done', {
        done: 'done',
      })
      .where('design.status = :ready', { ready: 'ready' })
      // Nunca un diseño sin SEO (título y slug): sería "Generando…" y sin ficha.
      .andWhere("seo.slug IS NOT NULL AND seo.slug <> ''");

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
      .leftJoinAndSelect('design.collections', 'collection')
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
          isDefault: s.isDefault === true,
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
      productId: product?.id ?? null,
      collections: (design.collections ?? []).map((c) => ({
        id: c.id,
        name: c.name,
      })),
      composition: ov.composition ?? product?.composition ?? null,
      leadTimeMinDays: product?.leadTimeMinDays ?? null,
      leadTimeMaxDays: product?.leadTimeMaxDays ?? null,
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
