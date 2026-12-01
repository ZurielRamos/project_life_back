/** Un color de prenda en el orden recomendado para un diseño. */
export interface RankedColor {
  colorId: string;
  /** 0..100 (null si no se pudo analizar la imagen). */
  score: number | null;
  /** Contraste demasiado bajo: no se genera su render. */
  lowContrast: boolean;
}

/** Orden y colores activos elegidos a mano para un producto. */
export interface ColorOverride {
  order: string[];
  active: string[];
}

/**
 * Colores a renderizar (en orden) para una imagen y un producto, dentro de
 * los colores habilitados en la carga (`pool`):
 *  - con ajuste manual: el orden y la selección del usuario;
 *  - con ranking: de mejor a peor, sin los de bajo contraste;
 *  - sin nada: el orden de la carga.
 * Si todo queda excluido se usa el mejor, para no dejar el diseño sin render.
 * (La misma lógica existe en el admin para mostrar la revisión.)
 */
export function effectiveColorIds(
  pool: string[],
  ranking?: RankedColor[] | null,
  override?: ColorOverride | null,
): string[] {
  const inPool = new Set(pool);
  if (override) {
    const active = new Set(override.active);
    const chosen = override.order.filter((id) => inPool.has(id) && active.has(id));
    return chosen.length > 0 || pool.length === 0 ? chosen : [pool[0]];
  }
  if (!ranking || ranking.length === 0) return pool;
  const ranked = ranking.filter((r) => inPool.has(r.colorId));
  const rankedIds = new Set(ranked.map((r) => r.colorId));
  const ordered = [
    ...ranked,
    ...pool
      .filter((id) => !rankedIds.has(id))
      .map((colorId) => ({ colorId, score: null, lowContrast: false })),
  ];
  const active = ordered.filter((r) => !r.lowContrast).map((r) => r.colorId);
  if (active.length > 0) return active;
  return ordered.length > 0 ? [ordered[0].colorId] : [];
}
