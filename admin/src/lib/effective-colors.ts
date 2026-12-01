import type { ColorOverride, RankedColor } from "@/types/api"

/**
 * Colores a renderizar (en orden) para una imagen y un producto, dentro de
 * los habilitados (`pool`). Misma regla que el servidor
 * (api/src/modules/designs/colors/effective-colors.ts):
 *  - con ajuste manual: el orden y la selección del usuario;
 *  - con ranking: de mejor a peor, sin los de bajo contraste;
 *  - sin nada: el orden habilitado.
 * Si todo queda excluido se usa el mejor, para no dejar el diseño sin render.
 */
export function effectiveColorIds(
  pool: string[],
  ranking?: RankedColor[] | null,
  override?: ColorOverride | null
): string[] {
  const inPool = new Set(pool)
  if (override) {
    const active = new Set(override.active)
    const chosen = override.order.filter((id) => inPool.has(id) && active.has(id))
    return chosen.length > 0 || pool.length === 0 ? chosen : [pool[0]]
  }
  if (!ranking || ranking.length === 0) return pool
  const ranked = ranking.filter((r) => inPool.has(r.colorId))
  const rankedIds = new Set(ranked.map((r) => r.colorId))
  const ordered = [
    ...ranked,
    ...pool
      .filter((id) => !rankedIds.has(id))
      .map((colorId) => ({ colorId, score: null, lowContrast: false })),
  ]
  const active = ordered.filter((r) => !r.lowContrast).map((r) => r.colorId)
  if (active.length > 0) return active
  return ordered.length > 0 ? [ordered[0].colorId] : []
}

/** Orden completo (pool) según el ranking: mejores primero, nuevos al final. */
export function rankedOrder(pool: string[], ranking?: RankedColor[] | null): string[] {
  if (!ranking) return pool
  const inPool = new Set(pool)
  const ranked = ranking.map((r) => r.colorId).filter((id) => inPool.has(id))
  const set = new Set(ranked)
  return [...ranked, ...pool.filter((id) => !set.has(id))]
}

/** Notas para la lista de colores: recomendado y bajo contraste. */
export function rankingNotes(
  ranking?: RankedColor[] | null
): Record<string, ColorNote> {
  const notes: Record<string, ColorNote> = {}
  if (!ranking) return notes
  const best = ranking.find((r) => !r.lowContrast)
  for (const r of ranking) {
    if (r.lowContrast) notes[r.colorId] = { label: "Poco contraste", tone: "warn" }
  }
  if (best) notes[best.colorId] = { label: "Recomendado", tone: "good" }
  return notes
}

export interface ColorNote {
  label: string
  tone: "good" | "warn"
}
