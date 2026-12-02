import { useCallback, useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { EyeOff, Eye, Loader2, Palette } from "lucide-react"

import { ApiError } from "@/lib/api"
import { listCollections } from "@/lib/collections-api"
import {
  bulkStoreDesigns,
  listStoreDesigns,
  updateStore,
} from "@/lib/stores-api"
import type {
  Collection,
  DesignFilters,
  Store,
  StoreDesignItem,
  StoreDesignsPage,
} from "@/types/api"
import {
  DesignFiltersBar,
  Pager,
} from "@/components/designs/design-filters-bar"
import { Button } from "@/components/ui/button"

const PAGE_SIZE = 50

function StateBadge({ item }: { item: StoreDesignItem }) {
  if (item.published) {
    return (
      <span className="rounded-full bg-emerald-50 px-2 py-0.5 text-[11px] font-medium text-emerald-700">
        Publicado
      </span>
    )
  }
  return (
    <span className="rounded-full bg-neutral-100 px-2 py-0.5 text-[11px] font-medium text-neutral-600">
      {item.copyrightBlocked ? "Oculto por copyright" : "Oculto"}
    </span>
  )
}

/**
 * Diseños de una tienda a escala: lista paginada con filtros, selección y
 * acciones en bloque. Los cambios se guardan al instante.
 *
 * Por producto: en modo "todos" los diseños nuevos se publican solos y aquí
 * se ocultan las excepciones; en modo "elegidos" se publican a mano.
 */
export function StoreDesignsManager({
  store,
  products,
  readOnly,
  onStoreChange,
}: {
  store: Store
  /** Productos publicados en la tienda (para el filtro). */
  products: { id: string; name: string }[]
  readOnly: boolean
  onStoreChange: (store: Store) => void
}) {
  const [filters, setFilters] = useState<DesignFilters>({})
  const [offset, setOffset] = useState(0)
  const [page, setPage] = useState<StoreDesignsPage | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [selected, setSelected] = useState<Set<string>>(new Set())
  const [busy, setBusy] = useState<string | null>(null)
  const [notice, setNotice] = useState<string | null>(null)
  const [collections, setCollections] = useState<Collection[]>([])

  useEffect(() => {
    listCollections()
      .then((d) => setCollections(d.items))
      .catch(() => undefined)
  }, [])

  const filtersKey = JSON.stringify(filters)
  const load = useCallback(async () => {
    setLoading(true)
    setError(null)
    try {
      setPage(
        await listStoreDesigns(store.id, JSON.parse(filtersKey) as DesignFilters, {
          limit: PAGE_SIZE,
          offset,
        })
      )
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "No se pudieron cargar los diseños."
      )
    } finally {
      setLoading(false)
    }
  }, [store.id, filtersKey, offset])

  useEffect(() => {
    void load()
  }, [load])

  // Al cambiar de filtro o página, la selección deja de tener sentido.
  useEffect(() => setSelected(new Set()), [filtersKey, offset])

  async function act(
    key: string,
    body: Parameters<typeof bulkStoreDesigns>[1],
    message: (n: number) => string
  ) {
    setBusy(key)
    setError(null)
    setNotice(null)
    try {
      const { affected } = await bulkStoreDesigns(store.id, body)
      setNotice(message(affected))
      setSelected(new Set())
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo guardar.")
    } finally {
      setBusy(null)
    }
  }

  async function toggleCopyright(hide: boolean) {
    setBusy("copyright")
    setError(null)
    try {
      onStoreChange(await updateStore(store.id, { hideCopyrighted: hide }))
      await load()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo guardar.")
    } finally {
      setBusy(null)
    }
  }

  const items = page?.items ?? []
  const total = page?.total ?? 0
  const allOnPage = items.length > 0 && items.every((i) => selected.has(i.id))
  const plural = (n: number) => `${n.toLocaleString("es")} ${n === 1 ? "diseño" : "diseños"}`
  const filtered = Object.keys(filters).length > 0

  return (
    <div className="flex flex-col gap-4">
      <div className="flex flex-wrap items-center justify-between gap-3 rounded-xl bg-neutral-50 px-4 py-3">
        <p className="text-sm text-neutral-700">
          {page ? (
            <>
              <strong>{page.summary.published.toLocaleString("es")}</strong> de{" "}
              {plural(page.summary.designs)} publicados
            </>
          ) : (
            "Cargando…"
          )}
        </p>
        <label className="flex cursor-pointer items-center gap-2 text-sm text-neutral-700">
          <input
            type="checkbox"
            checked={!!store.hideCopyrighted}
            disabled={readOnly || busy === "copyright"}
            onChange={(e) => void toggleCopyright(e.target.checked)}
            className="size-4 accent-neutral-900"
          />
          Ocultar diseños con copyright en esta tienda
        </label>
      </div>
      <p className="text-xs text-neutral-500">
        Los productos en modo «Todos» publican solos sus diseños nuevos; aquí
        ocultas las excepciones. Los de modo «Solo los elegidos» se publican
        a mano. El modo se cambia en Productos.
      </p>

      <DesignFiltersBar
        value={filters}
        onChange={(next) => {
          setFilters(next)
          setOffset(0)
        }}
        products={products}
        collections={collections}
        showState
      />

      {error && <p className="text-destructive text-sm">{error}</p>}
      {notice && <p className="text-sm text-emerald-700">{notice}</p>}

      {!readOnly && total > 0 && (
        <div className="flex flex-wrap items-center gap-2 rounded-xl border px-3 py-2">
          <label className="flex items-center gap-2 text-sm">
            <input
              type="checkbox"
              checked={allOnPage}
              onChange={(e) =>
                setSelected(e.target.checked ? new Set(items.map((i) => i.id)) : new Set())
              }
              className="size-4 accent-neutral-900"
              aria-label="Seleccionar los de esta página"
            />
            {selected.size > 0 ? `${selected.size} seleccionados` : "Esta página"}
          </label>
          {selected.size > 0 && (
            <>
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  void act("sel-publish", { action: "publish", ids: [...selected] }, (n) => `${plural(n)} publicados.`)
                }
              >
                <Eye className="size-4" /> Publicar
              </Button>
              <Button
                size="sm"
                variant="outline"
                disabled={!!busy}
                onClick={() =>
                  void act("sel-hide", { action: "hide", ids: [...selected] }, (n) => `${plural(n)} ocultos.`)
                }
              >
                <EyeOff className="size-4" /> Ocultar
              </Button>
            </>
          )}
          <span className="ml-auto flex flex-wrap gap-2">
            <Button
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                if (
                  total > PAGE_SIZE &&
                  !window.confirm(`¿Publicar los ${plural(total)} ${filtered ? "del filtro" : "de la tienda"}?`)
                ) {
                  return
                }
                void act("all-publish", { action: "publish", filters }, (n) => `${plural(n)} publicados.`)
              }}
            >
              {busy === "all-publish" && <Loader2 className="size-4 animate-spin" />}
              Publicar {filtered ? "los" : "todos los"} {total.toLocaleString("es")} {filtered ? "del filtro" : ""}
            </Button>
            <Button
              size="sm"
              variant="ghost"
              disabled={!!busy}
              onClick={() => {
                if (
                  total > PAGE_SIZE &&
                  !window.confirm(`¿Ocultar los ${plural(total)} ${filtered ? "del filtro" : "de la tienda"}?`)
                ) {
                  return
                }
                void act("all-hide", { action: "hide", filters }, (n) => `${plural(n)} ocultos.`)
              }}
            >
              {busy === "all-hide" && <Loader2 className="size-4 animate-spin" />}
              Ocultar {filtered ? "los" : "todos los"} {total.toLocaleString("es")} {filtered ? "del filtro" : ""}
            </Button>
          </span>
        </div>
      )}

      {loading && !page ? (
        <div className="flex justify-center py-10">
          <Loader2 className="size-6 animate-spin text-neutral-400" />
        </div>
      ) : items.length === 0 ? (
        <p className="py-10 text-center text-sm text-neutral-500">
          {filtered
            ? "Ningún diseño coincide con los filtros."
            : "Los productos de la tienda todavía no tienen diseños terminados."}
        </p>
      ) : (
        <ul
          className={
            "divide-y overflow-hidden rounded-xl border bg-white transition-opacity " +
            (loading ? "opacity-60" : "")
          }
        >
          {items.map((item) => (
            <li key={item.id} className="flex items-center gap-3 px-3 py-2">
              {!readOnly && (
                <input
                  type="checkbox"
                  checked={selected.has(item.id)}
                  onChange={(e) =>
                    setSelected((prev) => {
                      const next = new Set(prev)
                      if (e.target.checked) next.add(item.id)
                      else next.delete(item.id)
                      return next
                    })
                  }
                  className="size-4 shrink-0 accent-neutral-900"
                  aria-label={`Seleccionar ${item.name}`}
                />
              )}
              {item.coverImageUrl ? (
                <img
                  src={item.coverImageUrl}
                  alt=""
                  loading="lazy"
                  className="size-11 shrink-0 rounded-md border object-cover"
                />
              ) : (
                <div className="flex size-11 shrink-0 items-center justify-center rounded-md bg-neutral-100">
                  <Palette className="size-4 text-neutral-300" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <Link
                  to={`/designs/${item.id}`}
                  className="block truncate text-sm font-medium text-neutral-900 hover:underline"
                >
                  {item.name}
                </Link>
                <p className="truncate text-xs text-neutral-500">
                  {item.code ? `#${item.code} · ` : ""}
                  {item.productName}
                  {" · "}
                  {item.mode === "all" ? "Todos" : "Solo los elegidos"}
                  {item.hasCopyright ? " · ©" : ""}
                  {item.collections.length > 0 &&
                    ` · ${item.collections.map((c) => c.name).join(", ")}`}
                </p>
              </div>
              <span className="hidden shrink-0 text-xs text-neutral-400 md:block">
                {new Date(item.createdAt).toLocaleDateString("es")}
              </span>
              <StateBadge item={item} />
              {!readOnly && (
                <Button
                  size="sm"
                  variant="outline"
                  className="w-24 shrink-0"
                  disabled={!!busy || item.copyrightBlocked}
                  title={item.copyrightBlocked ? "La tienda oculta los diseños con copyright" : undefined}
                  onClick={() =>
                    void act(
                      `row:${item.id}`,
                      { action: item.published ? "hide" : "publish", ids: [item.id] },
                      () => (item.published ? "Diseño oculto." : "Diseño publicado.")
                    )
                  }
                >
                  {busy === `row:${item.id}` ? (
                    <Loader2 className="size-4 animate-spin" />
                  ) : item.published ? (
                    "Ocultar"
                  ) : (
                    "Publicar"
                  )}
                </Button>
              )}
            </li>
          ))}
        </ul>
      )}

      <Pager offset={offset} limit={PAGE_SIZE} total={total} onChange={setOffset} />
    </div>
  )
}
