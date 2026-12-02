import { stem, stems } from './search-text';

/**
 * Familias de prenda. Cada tienda nombra sus productos a su manera
 * ("Blusón", "Crop Top", "Camiseta Oversize"); la familia se calcula del
 * nombre y la categoría del producto, y la consulta se traduce con
 * sinónimos: "blusa" encuentra Blusa y Blusón, "playera" la Camiseta.
 */
export type GarmentFamily =
  | 'camiseta'
  | 'blusa'
  | 'sudadera'
  | 'bebe'
  | 'gorra'
  | 'hogar'
  | 'accesorio';

/** Palabras con que la gente pide cada prenda (español de varios países + inglés común). */
const SYNONYMS: Record<GarmentFamily, string[]> = {
  camiseta: ['camiseta', 'playera', 'remera', 'polera', 'franela', 'tshirt', 'shirt', 'oversize', 'camibuso'],
  blusa: ['blusa', 'bluson', 'top', 'crop', 'croptop', 'esqueleto', 'tank'],
  sudadera: ['sudadera', 'buzo', 'hoodie', 'hoody', 'capota', 'chompa', 'sueter', 'sweater', 'saco', 'jersey'],
  bebe: ['mameluco', 'body', 'panalero', 'pijama', 'bebe', 'enterizo'],
  gorra: ['gorra', 'cachucha', 'cap', 'sombrero'],
  hogar: ['cojin', 'almohada', 'taza', 'mug', 'cuadro', 'poster'],
  accesorio: ['bolso', 'tote', 'mochila', 'bolsa', 'llavero', 'sticker'],
};

const STEM_TO_FAMILY = new Map<string, GarmentFamily>();
for (const [family, words] of Object.entries(SYNONYMS) as [GarmentFamily, string[]][]) {
  for (const w of words) STEM_TO_FAMILY.set(stem(w), family);
}

/** true si la raíz es una palabra de prenda ("playera", "buzo"...). */
export const isGarmentStem = (s: string): boolean => STEM_TO_FAMILY.has(s);

/** Familias pedidas en la consulta (por sus raíces), en orden de aparición. */
export function garmentFamiliesInQuery(queryStems: string[]): GarmentFamily[] {
  const out: GarmentFamily[] = [];
  for (const s of queryStems) {
    const f = STEM_TO_FAMILY.get(s);
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

/** Familia de un producto por su nombre y, si no, por su categoría. */
export function productFamily(name: string, category?: string | null): GarmentFamily | null {
  for (const text of [name, category ?? '']) {
    for (const s of stems(text)) {
      const f = STEM_TO_FAMILY.get(s);
      if (f) return f;
    }
  }
  return null;
}
