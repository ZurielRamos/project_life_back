import { createHash } from 'node:crypto';

/** Minúsculas, sin acentos, espacios simples. */
export function foldText(text: string): string {
  return text
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/\s+/g, ' ')
    .trim();
}

/**
 * Normaliza una consulta para la caché de embeddings: minúsculas, espacios
 * simples y máx. 200 caracteres. Conserva los acentos (el modelo los usa).
 */
export function normalizeQuery(q: string): string {
  return q.normalize('NFC').toLowerCase().replace(/\s+/g, ' ').trim().slice(0, 200);
}

/** Palabras sin valor para reconocer productos/colores. */
const STOPWORDS = new Set([
  'de', 'del', 'la', 'las', 'el', 'los', 'un', 'una', 'unos', 'unas', 'con',
  'sin', 'para', 'por', 'y', 'o', 'en', 'mi', 'mis', 'tu', 'su', 'que', 'algo',
  'color', 'talla', 'diseno', 'disenos', 'estampado', 'estampada',
]);

/**
 * Raíz simple en español para comparar palabras sin género ni plural:
 * "negra"/"negro"/"negras" -> "negr"; "camisetas" -> "camiset".
 */
export function stem(word: string): string {
  let w = foldText(word).replace(/[^a-z0-9]/g, '');
  if (w.length > 4 && w.endsWith('es')) w = w.slice(0, -2);
  else if (w.length > 4 && w.endsWith('s')) w = w.slice(0, -1);
  if (w.length > 4 && /[ao]$/.test(w)) w = w.slice(0, -1);
  return w;
}

/** Raíces significativas de un texto (sin palabras vacías ni muy cortas). */
export function stems(text: string): string[] {
  return foldText(text)
    .split(/[^a-z0-9]+/)
    .filter((w) => w.length >= 3 && !STOPWORDS.has(w))
    .map(stem);
}

/** Datos de un diseño que alimentan su búsqueda. */
export interface DesignSearchSource {
  title: string;
  productName: string;
  category: string | null;
  collections: string[];
  colors: string[];
  /** Hex de los colores renderizados (para su familia: rojo, beige...). */
  colorHexes: string[];
  keywords: string[];
  description: string;
}

/**
 * Texto que se embebe: título, prenda, colecciones, colores, palabras
 * clave y descripción. Así el vector entiende "camiseta negra de Star Wars"
 * (antes solo se embebía la descripción).
 */
export function embeddingText(src: DesignSearchSource): string {
  const lines = [
    src.title,
    `Prenda: ${src.productName}${src.category ? ` (${src.category})` : ''}`,
  ];
  if (src.collections.length) lines.push(`Colecciones: ${src.collections.join(', ')}`);
  if (src.colors.length) lines.push(`Colores disponibles: ${src.colors.join(', ')}`);
  if (src.keywords.length) lines.push(`Palabras clave: ${src.keywords.join(', ')}`);
  if (src.description) lines.push(src.description);
  return lines.join('\n').slice(0, 6000);
}

export function textHash(model: string, text: string): string {
  return createHash('sha256').update(`${model}\n${text}`).digest('hex');
}
