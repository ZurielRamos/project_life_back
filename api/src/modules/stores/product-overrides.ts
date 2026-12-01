/**
 * Ajustes por tienda de los productos del catálogo. Cada tienda puede cambiar
 * los datos que muestra de un producto (precio, descripción, marca, tallas…)
 * sin tocar el producto original. Un campo ausente = se usa el del catálogo.
 */

/** Ajuste de una talla (clave = id de la talla del producto). */
export interface SizeOverride {
  /** true = la talla no se ofrece en esta tienda. */
  hidden?: boolean;
  /** Nombre visible de la talla. */
  label?: string;
  /** Precio de la talla en centavos. */
  priceCents?: number;
}

export interface ProductOverride {
  /** Precio base en centavos. */
  priceCents?: number;
  /** Descripción de la prenda. */
  description?: string;
  brand?: string;
  composition?: string;
  careInstructions?: string;
  sizes?: Record<string, SizeOverride>;
}

/** productId -> ajustes. */
export type ProductOverrides = Record<string, ProductOverride>;

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
/** Tope de precio: 100 millones en centavos (evita valores absurdos). */
const MAX_PRICE = 10_000_000_000;

const isObj = (v: unknown): v is Record<string, unknown> =>
  typeof v === 'object' && v !== null && !Array.isArray(v);

/** Texto recortado; vacío = sin ajuste (undefined). */
const text = (v: unknown, max: number): string | undefined => {
  if (typeof v !== 'string') return undefined;
  const s = v.trim().slice(0, max);
  return s || undefined;
};

/** Precio entero en centavos; inválido o ausente = sin ajuste. */
const price = (v: unknown): number | undefined => {
  if (v === null || v === undefined || v === '') return undefined;
  const n = typeof v === 'number' ? v : Number(v);
  if (!Number.isFinite(n) || n < 0) return undefined;
  return Math.min(MAX_PRICE, Math.round(n));
};

/** Quita las claves sin valor para guardar solo lo que cambia. */
function compact<T extends object>(o: T): T | null {
  const entries = Object.entries(o).filter(([, v]) => v !== undefined);
  return entries.length ? (Object.fromEntries(entries) as T) : null;
}

function normSize(v: unknown): SizeOverride | null {
  if (!isObj(v)) return null;
  return compact<SizeOverride>({
    hidden: v.hidden === true ? true : undefined,
    label: text(v.label, 40),
    priceCents: price(v.priceCents),
  });
}

function normOverride(v: unknown): ProductOverride | null {
  if (!isObj(v)) return null;
  let sizes: Record<string, SizeOverride> | undefined;
  if (isObj(v.sizes)) {
    const out: Record<string, SizeOverride> = {};
    for (const [id, s] of Object.entries(v.sizes).slice(0, 60)) {
      if (!UUID.test(id)) continue;
      const size = normSize(s);
      if (size) out[id.toLowerCase()] = size;
    }
    sizes = Object.keys(out).length ? out : undefined;
  }
  return compact<ProductOverride>({
    priceCents: price(v.priceCents),
    description: text(v.description, 2000),
    brand: text(v.brand, 80),
    composition: text(v.composition, 500),
    careInstructions: text(v.careInstructions, 1000),
    sizes,
  });
}

/**
 * Valida los ajustes recibidos y deja solo los de productos publicados en la
 * tienda (`productIds`).
 */
export function normalizeProductOverrides(
  v: unknown,
  productIds: string[],
): ProductOverrides {
  if (!isObj(v)) return {};
  const allowed = new Set(productIds.map((id) => id.toLowerCase()));
  const out: ProductOverrides = {};
  for (const [id, raw] of Object.entries(v)) {
    const key = id.toLowerCase();
    if (!allowed.has(key)) continue;
    const o = normOverride(raw);
    if (o) out[key] = o;
  }
  return out;
}
