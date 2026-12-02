import { useEffect, useId, useState } from "react"
import { Loader2, X } from "lucide-react"

import { ApiError } from "@/lib/api"
import { listCollections } from "@/lib/collections-api"
import { setDesignCollections } from "@/lib/designs-api"
import type { CollectionRef } from "@/types/api"
import { Input } from "@/components/ui/input"

/**
 * Colecciones de un diseño como etiquetas: quitar con ×, añadir escribiendo
 * (sugiere las existentes; Enter crea una nueva). Se guarda al instante.
 */
export function DesignCollectionsEditor({
  designId,
  value,
  readOnly,
  onChange,
}: {
  designId: string
  value: CollectionRef[]
  readOnly?: boolean
  onChange: (next: CollectionRef[]) => void
}) {
  const listId = useId()
  const [all, setAll] = useState<string[]>([])
  const [draft, setDraft] = useState("")
  const [saving, setSaving] = useState(false)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    listCollections()
      .then((d) => setAll(d.items.map((c) => c.name)))
      .catch(() => undefined)
  }, [])

  async function save(names: string[]) {
    setSaving(true)
    setError(null)
    try {
      onChange(await setDesignCollections(designId, names))
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo guardar.")
    } finally {
      setSaving(false)
    }
  }

  const names = value.map((c) => c.name)
  const add = () => {
    const name = draft.trim()
    if (!name) return
    setDraft("")
    if (names.some((n) => n.toLowerCase() === name.toLowerCase())) return
    void save([...names, name])
  }

  return (
    <section className="flex flex-col gap-2 rounded-2xl border bg-white p-4">
      <div className="flex items-center gap-2">
        <h2 className="text-sm font-semibold text-neutral-900">Colecciones</h2>
        {saving && <Loader2 className="size-3.5 animate-spin text-neutral-400" />}
      </div>
      <div className="flex flex-wrap items-center gap-1.5">
        {value.length === 0 && (
          <span className="text-xs text-neutral-500">
            Sin colección (la IA la asigna al terminar de generar).
          </span>
        )}
        {value.map((c) => (
          <span
            key={c.id}
            className="inline-flex items-center gap-1 rounded-full bg-neutral-100 px-2.5 py-1 text-xs text-neutral-800"
          >
            {c.name}
            {!readOnly && (
              <button
                type="button"
                aria-label={`Quitar ${c.name}`}
                disabled={saving}
                onClick={() => void save(names.filter((n) => n !== c.name))}
                className="text-neutral-500 hover:text-neutral-900"
              >
                <X className="size-3" />
              </button>
            )}
          </span>
        ))}
      </div>
      {!readOnly && (
        <form
          onSubmit={(e) => {
            e.preventDefault()
            add()
          }}
        >
          <Input
            list={listId}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            placeholder="Añadir colección y pulsar Enter…"
            aria-label="Añadir colección"
            maxLength={80}
            disabled={saving || value.length >= 10}
            className="h-8 max-w-sm"
          />
          <datalist id={listId}>
            {all
              .filter((n) => !names.includes(n))
              .map((n) => (
                <option key={n} value={n} />
              ))}
          </datalist>
        </form>
      )}
      {error && <p className="text-destructive text-xs">{error}</p>}
    </section>
  )
}
