import { stem } from './search-text';

/**
 * Familias básicas de color. Cada producto nombra sus colores a su manera
 * ("Negro azabache", "Vinotinto", "Arena"); la familia se calcula desde el
 * hex, así "camiseta roja" encuentra el Vinotinto y "beige" la Arena.
 */
export type ColorFamily =
  | 'negro'
  | 'blanco'
  | 'gris'
  | 'beige'
  | 'cafe'
  | 'rojo'
  | 'rosa'
  | 'naranja'
  | 'amarillo'
  | 'verde'
  | 'azul'
  | 'morado';

/** Palabras con que la gente pide cada familia (español + inglés común). */
const SYNONYMS: Record<ColorFamily, string[]> = {
  // "oscuro/oscura" no: modifican otro color ("café oscuro").
  negro: ['negro', 'negra', 'black', 'azabache'],
  blanco: ['blanco', 'blanca', 'white'],
  gris: ['gris', 'gray', 'grey', 'plata', 'plateado', 'plomo', 'ceniza', 'jaspeado'],
  beige: ['beige', 'crema', 'arena', 'hueso', 'nude', 'marfil', 'perla'],
  cafe: ['cafe', 'marron', 'chocolate', 'camel', 'tierra', 'caramelo', 'brown', 'mocca', 'moca'],
  rojo: ['rojo', 'roja', 'red', 'vino', 'vinotinto', 'granate', 'burdeos', 'carmesi', 'tinto'],
  rosa: ['rosa', 'rosado', 'rosada', 'pink', 'fucsia', 'palo rosa'],
  naranja: ['naranja', 'anaranjado', 'anaranjada', 'orange', 'coral', 'salmon', 'durazno'],
  amarillo: ['amarillo', 'amarilla', 'yellow', 'mostaza', 'dorado', 'dorada', 'limon'],
  verde: ['verde', 'green', 'oliva', 'militar', 'menta', 'esmeralda', 'kaki', 'caqui', 'turquesa'],
  azul: ['azul', 'blue', 'celeste', 'navy', 'marino', 'indigo', 'rey'],
  morado: ['morado', 'morada', 'purpura', 'purple', 'lila', 'violeta', 'lavanda', 'uva'],
};

/** raíz -> familia (para reconocer palabras de la consulta). */
const STEM_TO_FAMILY = new Map<string, ColorFamily>();
for (const [family, words] of Object.entries(SYNONYMS) as [ColorFamily, string[]][]) {
  for (const w of words) if (!w.includes(' ')) STEM_TO_FAMILY.set(stem(w), family);
}
// "rey" y "tinto" solo cuentan junto a su color ("azul rey", "vino tinto").
STEM_TO_FAMILY.delete(stem('rey'));
STEM_TO_FAMILY.delete(stem('tinto'));

/** true si la raíz es una palabra de color ("roja", "crema"...). */
export const isColorStem = (s: string): boolean => STEM_TO_FAMILY.has(s);

/** Familias pedidas en la consulta (por sus raíces), en orden de aparición. */
export function familiesInQuery(queryStems: string[]): ColorFamily[] {
  const out: ColorFamily[] = [];
  for (const s of queryStems) {
    const f = STEM_TO_FAMILY.get(s);
    if (f && !out.includes(f)) out.push(f);
  }
  return out;
}

/** Familia de un color a partir de su hex (#RGB, #RRGGBB o #RRGGBBAA). */
export function hexToFamily(hex: string | null | undefined): ColorFamily | null {
  const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec((hex ?? '').trim());
  if (!m) return null;
  let h6 = m[1];
  if (h6.length <= 4) h6 = h6.split('').map((c) => c + c).join('');
  const r = parseInt(h6.slice(0, 2), 16) / 255;
  const g = parseInt(h6.slice(2, 4), 16) / 255;
  const b = parseInt(h6.slice(4, 6), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const l = (max + min) / 2;
  const d = max - min;
  const s = d === 0 ? 0 : d / (1 - Math.abs(2 * l - 1));
  let h = 0;
  if (d !== 0) {
    if (max === r) h = ((g - b) / d) % 6;
    else if (max === g) h = (b - r) / d + 2;
    else h = (r - g) / d + 4;
    h *= 60;
    if (h < 0) h += 360;
  }

  // Muy oscuro: negro, salvo que tenga color claro (p. ej. verde militar).
  if (l < 0.1 || (l < 0.18 && s < 0.3)) return 'negro';
  if (l > 0.92 && s < 0.5) return 'blanco';
  // Poca saturación: escala de grises.
  if (s < 0.12 || (s < 0.2 && l < 0.3)) {
    if (l < 0.22) return 'negro';
    if (l > 0.88) return 'blanco';
    return 'gris';
  }
  // Tonos tierra: beige (claro) y café (oscuro).
  if (h >= 15 && h < 55) {
    if (l >= 0.68 && s < 0.65) return 'beige';
    if (l < 0.42) return 'cafe';
  }
  if (h < 12 || h >= 345) return l >= 0.7 ? 'rosa' : 'rojo';
  if (h < 40) return 'naranja';
  if (h < 70) return l < 0.4 ? 'verde' : 'amarillo'; // oliva oscuro -> verde
  if (h < 175) return 'verde'; // incluye menta/verde agua
  if (h < 255) return 'azul';
  if (h < 300) return 'morado';
  // Lila/lavanda (300-320) es morado salvo muy pálido; fucsia y rosas, rosa.
  if (h < 320) return l > 0.8 ? 'rosa' : 'morado';
  return l < 0.25 ? 'morado' : 'rosa';
}
