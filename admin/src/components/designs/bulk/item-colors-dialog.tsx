import { useEffect, useState } from "react"

import { cloudinaryThumb } from "@/lib/design-imports-api"
import {
  effectiveColorIds,
  rankedOrder,
  rankingNotes,
} from "@/lib/effective-colors"
import type { ColorOverride, DesignImportItem, ProductColor } from "@/types/api"
import { ColorOrderList } from "@/components/designs/color-order-list"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"

/** Producto (base o compatible) con los colores habilitados en la carga. */
export interface ColorPoolProduct {
  id: string
  name: string
  colors: ProductColor[]
  /** Ids habilitados en la carga, en su orden. */
  pool: string[]
}

/**
 * Edita el orden y los colores de UNA imagen, por producto. Parte del
 * ajuste manual previo o, si no hay, de los colores recomendados.
 */
export function ItemColorsDialog({
  item,
  products,
  onClose,
  onSave,
}: {
  item: DesignImportItem | null
  products: ColorPoolProduct[]
  onClose: () => void
  /** null = volver a los colores recomendados. */
  onSave: (overrides: Record<string, ColorOverride> | null) => void
}) {
  const [draft, setDraft] = useState<Record<string, ColorOverride>>({})

  useEffect(() => {
    if (!item) return
    const next: Record<string, ColorOverride> = {}
    for (const p of products) {
      const override = item.colorOverrides?.[p.id]
      const ranking = item.colorRanking?.[p.id]
      next[p.id] = override
        ? {
            order: rankedOrder(p.pool, override.order.map((colorId) => ({ colorId, score: null, lowContrast: false }))),
            active: override.active.filter((id) => p.pool.includes(id)),
          }
        : {
            order: rankedOrder(p.pool, ranking),
            active: effectiveColorIds(p.pool, ranking),
          }
    }
    setDraft(next)
    // Solo al abrir otra imagen o cambiar productos: el sondeo refresca
    // `item` cada pocos segundos y no debe borrar lo que se está editando.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [item?.id, products])

  return (
    <Dialog open={!!item} onOpenChange={(open) => !open && onClose()}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Colores de esta imagen</DialogTitle>
          <DialogDescription>
            Ordenados de mejor a peor según el diseño. Los marcados generan un
            render; los de poco contraste vienen desmarcados.
          </DialogDescription>
        </DialogHeader>
        {item?.imageUrl && (
          <img
            src={cloudinaryThumb(item.imageUrl, 240)}
            alt={item.fileName}
            className="mx-auto max-h-40 rounded-lg bg-[repeating-conic-gradient(#f5f5f5_0_25%,#fff_0_50%)] bg-[length:16px_16px] object-contain p-2"
          />
        )}
        <div className="flex flex-col gap-4">
          {products.map((p) => {
            const state = draft[p.id]
            if (!state) return null
            const colors = p.colors.filter((c) => p.pool.includes(c.id))
            if (colors.length === 0) return null
            return (
              <section key={p.id} className="flex flex-col gap-2">
                <h3 className="text-sm font-semibold text-neutral-900">{p.name}</h3>
                <ColorOrderList
                  colors={colors}
                  order={state.order}
                  isActive={(id) => state.active.includes(id)}
                  onReorder={(order) =>
                    setDraft((prev) => ({ ...prev, [p.id]: { ...prev[p.id], order } }))
                  }
                  onToggle={(id) =>
                    setDraft((prev) => {
                      const cur = prev[p.id]
                      const active = cur.active.includes(id)
                        ? cur.active.filter((c) => c !== id)
                        : [...cur.active, id]
                      return { ...prev, [p.id]: { ...cur, active } }
                    })
                  }
                  notes={rankingNotes(item?.colorRanking?.[p.id])}
                />
              </section>
            )
          })}
        </div>
        <DialogFooter className="gap-2 sm:justify-between">
          <Button
            variant="ghost"
            onClick={() => onSave(null)}
            disabled={!item?.colorOverrides}
          >
            Usar recomendados
          </Button>
          <div className="flex gap-2">
            <Button variant="outline" onClick={onClose}>
              Cancelar
            </Button>
            <Button
              onClick={() => {
                const empty = products.find(
                  (p) => p.pool.length > 0 && (draft[p.id]?.active.length ?? 0) === 0
                )
                if (empty) {
                  window.alert(`Elige al menos un color para ${empty.name}.`)
                  return
                }
                onSave(draft)
              }}
            >
              Guardar
            </Button>
          </div>
        </DialogFooter>
      </DialogContent>
    </Dialog>
  )
}
