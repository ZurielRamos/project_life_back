import { useCallback, useEffect, useState } from "react"
import { Check, Loader2, Pencil, Sparkles, Trash2, X } from "lucide-react"

import { ApiError } from "@/lib/api"
import {
  autoAssignCollections,
  deleteCollection,
  listCollections,
  renameCollection,
} from "@/lib/collections-api"
import type { Collection } from "@/types/api"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"

/**
 * Gestión de colecciones: renombrar (o fusionar, si el nombre ya existe),
 * eliminar y pedir a la IA que asigne colección a los diseños sin ninguna.
 */
export function CollectionsDialog({
  open,
  onOpenChange,
  onChanged,
}: {
  open: boolean
  onOpenChange: (open: boolean) => void
  /** Se llama tras cualquier cambio (para refrescar filtros y listado). */
  onChanged: () => void
}) {
  const [items, setItems] = useState<Collection[]>([])
  const [without, setWithout] = useState(0)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<string | null>(null)
  const [editing, setEditing] = useState<{ id: string; name: string } | null>(null)
  const [busy, setBusy] = useState<string | null>(null)
  const [queued, setQueued] = useState(false)

  const load = useCallback(async () => {
    setLoading(true)
    try {
      const data = await listCollections()
      setItems(data.items)
      setWithout(data.withoutCollection)
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudieron cargar.")
    } finally {
      setLoading(false)
    }
  }, [])

  useEffect(() => {
    if (open) {
      setQueued(false)
      void load()
    }
  }, [open, load])

  async function run(key: string, fn: () => Promise<unknown>) {
    setBusy(key)
    setError(null)
    try {
      await fn()
      await load()
      onChanged()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo completar.")
    } finally {
      setBusy(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[85vh] overflow-y-auto sm:max-w-lg">
        <DialogHeader>
          <DialogTitle>Colecciones</DialogTitle>
          <DialogDescription>
            La IA asigna colecciones a cada diseño al generarlo. Renombra una
            con el nombre de otra para fusionarlas.
          </DialogDescription>
        </DialogHeader>

        {error && <p className="text-destructive text-sm">{error}</p>}

        {without > 0 && (
          <div className="flex items-center justify-between gap-3 rounded-lg bg-neutral-50 px-3 py-2 text-sm">
            <span>
              {without} {without === 1 ? "diseño no tiene" : "diseños no tienen"} colección.
            </span>
            <Button
              size="sm"
              variant="outline"
              disabled={queued || busy === "auto"}
              onClick={() =>
                void run("auto", async () => {
                  await autoAssignCollections()
                  setQueued(true)
                })
              }
            >
              <Sparkles className="size-4" />
              {queued ? "Asignando en segundo plano…" : "Asignar con IA"}
            </Button>
          </div>
        )}

        {loading && items.length === 0 ? (
          <div className="flex justify-center py-6">
            <Loader2 className="size-5 animate-spin text-neutral-400" />
          </div>
        ) : items.length === 0 ? (
          <p className="py-4 text-center text-sm text-neutral-500">
            Aún no hay colecciones.
          </p>
        ) : (
          <ul className="divide-y rounded-xl border">
            {items.map((c) => (
              <li key={c.id} className="flex items-center gap-2 px-3 py-2">
                {editing?.id === c.id ? (
                  <form
                    className="flex flex-1 items-center gap-2"
                    onSubmit={(e) => {
                      e.preventDefault()
                      const name = editing.name.trim()
                      if (!name) return
                      void run(`rename:${c.id}`, () => renameCollection(c.id, name)).then(
                        () => setEditing(null)
                      )
                    }}
                  >
                    <Input
                      autoFocus
                      value={editing.name}
                      onChange={(e) => setEditing({ id: c.id, name: e.target.value })}
                      maxLength={80}
                      className="h-8"
                      aria-label={`Nuevo nombre de ${c.name}`}
                    />
                    <Button type="submit" size="icon" variant="ghost" aria-label="Guardar">
                      {busy === `rename:${c.id}` ? (
                        <Loader2 className="size-4 animate-spin" />
                      ) : (
                        <Check className="size-4" />
                      )}
                    </Button>
                    <Button
                      type="button"
                      size="icon"
                      variant="ghost"
                      aria-label="Cancelar"
                      onClick={() => setEditing(null)}
                    >
                      <X className="size-4" />
                    </Button>
                  </form>
                ) : (
                  <>
                    <span className="min-w-0 flex-1 truncate text-sm">{c.name}</span>
                    <span className="text-xs text-neutral-500">
                      {c.designCount} {c.designCount === 1 ? "diseño" : "diseños"}
                    </span>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Renombrar ${c.name}`}
                      onClick={() => setEditing({ id: c.id, name: c.name })}
                    >
                      <Pencil className="size-4" />
                    </Button>
                    <Button
                      size="icon"
                      variant="ghost"
                      aria-label={`Eliminar ${c.name}`}
                      disabled={busy === `delete:${c.id}`}
                      onClick={() => {
                        if (
                          window.confirm(
                            `¿Eliminar la colección "${c.name}"? Los diseños no se borran.`
                          )
                        ) {
                          void run(`delete:${c.id}`, () => deleteCollection(c.id))
                        }
                      }}
                    >
                      <Trash2 className="size-4" />
                    </Button>
                  </>
                )}
              </li>
            ))}
          </ul>
        )}
      </DialogContent>
    </Dialog>
  )
}
