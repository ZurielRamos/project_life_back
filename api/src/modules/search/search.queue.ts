/** Cola de indexación de la búsqueda (vectores + texto completo). */
export const SEARCH_QUEUE = 'search-index';

export type SearchJob =
  | { type: 'index'; designIds: string[] }
  | { type: 'reindex-stale' };
