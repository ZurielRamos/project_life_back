import { stem, stems } from './search-text';

/**
 * Ajuste = para quién es la prenda (Hombre, Mujer, Niños...). Los ajustes
 * se gestionan en el admin (tabla fits: key + nombre); aquí se suman
 * sinónimos por clave conocida para entender cómo lo pide la gente.
 */
const SYNONYMS: Record<string, string[]> = {
  women: ['mujer', 'mujeres', 'dama', 'damas', 'femenino', 'femenina', 'chica', 'chicas', 'ella', 'women', 'woman'],
  men: ['hombre', 'hombres', 'caballero', 'caballeros', 'masculino', 'chico', 'chicos', 'men', 'man'],
  unisex: ['unisex'],
  kids: ['nino', 'nina', 'ninos', 'ninas', 'infantil', 'kids', 'kid', 'hijo', 'hija'],
  family: ['familia', 'familiar', 'familias'],
};

/** Ajustes de adulto que un producto Unisex también cubre. */
export const UNISEX_COVERS = new Set(['women', 'men']);

export interface FitTerm {
  key: string;
  stems: Set<string>;
}

/** Términos de cada ajuste: su clave, su nombre del admin y sinónimos. */
export function buildFitTerms(fits: { key: string; name: string }[]): FitTerm[] {
  return fits.map((f) => ({
    key: f.key,
    stems: new Set([
      ...stems(f.name),
      ...stems(f.key),
      ...(SYNONYMS[f.key] ?? []).map(stem),
    ]),
  }));
}

/** Ajustes pedidos en la consulta, en orden de aparición. */
export function fitsInQuery(terms: FitTerm[], queryStems: string[]): string[] {
  const out: string[] = [];
  for (const s of queryStems) {
    for (const t of terms) if (t.stems.has(s) && !out.includes(t.key)) out.push(t.key);
  }
  return out;
}
