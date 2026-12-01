import type { ProductColor } from "@/types/api"
import type { ColorNote } from "@/lib/effective-colors"
import { SortableList } from "@/components/ui/sortable"

/**
 * Lista de colores reordenable arrastrando (asa ⋮⋮, o ↑ ↓ con el teclado).
 * Clic en la fila activa/desactiva el color.
 */
export function ColorOrderList({
  colors,
  order,
  isActive,
  onReorder,
  onToggle,
  notes,
}: {
  colors: ProductColor[]
  order: string[]
  isActive: (colorId: string) => boolean
  onReorder: (order: string[]) => void
  onToggle: (colorId: string) => void
  /** Etiquetas por color (p. ej. "Recomendado", "Poco contraste"). */
  notes?: Record<string, ColorNote>
}) {
  const byId = new Map(colors.map((c) => [c.id, c]))
  const items = order.filter((id) => byId.has(id))
  return (
    <SortableList
      items={items}
      onReorder={onReorder}
      itemLabel="color"
      getItemName={(id) => byId.get(id)?.name ?? "color"}
      className="flex flex-col gap-1.5"
      renderItem={(colorId, { handle }) => {
        const color = byId.get(colorId)!
        const active = isActive(colorId)
        return (
          <div
            data-keep-selection
            className={
              "flex items-center gap-1 rounded-lg border py-1 pr-2 pl-1 transition-colors " +
              (active
                ? "border-neutral-900 bg-neutral-50"
                : "border-neutral-200 opacity-60")
            }
          >
            {handle}
            <button
              type="button"
              aria-pressed={active}
              onClick={() => onToggle(colorId)}
              className="flex min-w-0 flex-1 items-center gap-2 text-left text-sm"
            >
              <span
                className="size-4 shrink-0 rounded-full border border-black/10"
                style={{ backgroundColor: color.hex }}
              />
              <span className="min-w-0 flex-1 truncate text-neutral-700">
                {color.name}
              </span>
              {notes?.[colorId] && (
                <span
                  className={
                    "shrink-0 rounded px-1.5 py-0.5 text-[10px] font-medium " +
                    (notes[colorId].tone === "good"
                      ? "bg-emerald-50 text-emerald-700"
                      : "bg-amber-50 text-amber-700")
                  }
                >
                  {notes[colorId].label}
                </span>
              )}
              <span
                className={
                  "size-3.5 shrink-0 rounded-full border " +
                  (active
                    ? "border-neutral-900 bg-neutral-900"
                    : "border-neutral-300")
                }
              />
            </button>
          </div>
        )
      }}
    />
  )
}
