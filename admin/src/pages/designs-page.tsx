import { useCallback, useEffect, useMemo, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import {
  AlertCircle,
  CheckCircle2,
  FileArchive,
  Layers,
  Loader2,
  Palette,
  Pencil,
  Plus,
} from "lucide-react"

import { ApiError } from "@/lib/api"
import { listDesigns } from "@/lib/designs-api"
import { listCollections } from "@/lib/collections-api"
import { listProducts } from "@/lib/products-api"
import type {
  Collection,
  DesignFilters,
  DesignStatus,
  DesignSummary,
  ProductSummary,
} from "@/types/api"
import { AppHeader } from "@/components/app-header"
import { CollectionsDialog } from "@/components/designs/collections-dialog"
import {
  DesignFiltersBar,
  Pager,
} from "@/components/designs/design-filters-bar"
import { Button } from "@/components/ui/button"

const PAGE_SIZE = 48
const FILTER_KEYS = [
  "q",
  "productId",
  "collectionId",
  "status",
  "copyright",
  "from",
  "to",
] as const

const STATUS_LABEL: Record<DesignStatus, string> = {
  draft: "Borrador",
  generating: "Generando",
  ready: "Listo",
  failed: "Error",
}

function StatusBadge({ status }: { status: DesignStatus }) {
  const styles: Record<DesignStatus, string> = {
    draft: "bg-neutral-100 text-neutral-600",
    generating: "bg-amber-100 text-amber-700",
    ready: "bg-emerald-100 text-emerald-700",
    failed: "bg-red-100 text-red-700",
  }
  return (
    <span
      className={
        "inline-flex items-center gap-1 rounded-full px-2 py-0.5 text-[11px] font-medium " +
        styles[status]
      }
    >
      {status === "generating" && <Loader2 className="size-3 animate-spin" />}
      {status === "ready" && <CheckCircle2 className="size-3" />}
      {status === "failed" && <AlertCircle className="size-3" />}
      {STATUS_LABEL[status]}
    </span>
  )
}

export function DesignsPage() {
  const navigate = useNavigate()
  // Filtros y página en la URL: se conservan al volver de un diseño.
  const [searchParams, setSearchParams] = useSearchParams()
  const filters = useMemo<DesignFilters>(() => {
    const out: Record<string, string> = {}
    for (const key of FILTER_KEYS) {
      const v = searchParams.get(key)
      if (v) out[key] = v
    }
    return out as DesignFilters
  }, [searchParams])
  const offset = Number(searchParams.get("offset") ?? 0) || 0
  const filtersKey = JSON.stringify(filters)

  const [designs, setDesigns] = useState<DesignSummary[]>([])
  const [total, setTotal] = useState(0)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)
  const [products, setProducts] = useState<ProductSummary[]>([])
  const [collections, setCollections] = useState<Collection[]>([])
  const [collectionsOpen, setCollectionsOpen] = useState(false)

  const loadCollections = useCallback(() => {
    listCollections()
      .then((data) => setCollections(data.items))
      .catch(() => undefined)
  }, [])

  useEffect(() => {
    listProducts().then(setProducts).catch(() => undefined)
    loadCollections()
  }, [loadCollections])

  // Refresca la página actual. `silent` evita el spinner cuando el refresco
  // viene del polling de diseños en generación.
  const load = useCallback(
    async (silent = false) => {
      if (!silent) setLoading(true)
      setError(null)
      try {
        const page = await listDesigns(JSON.parse(filtersKey) as DesignFilters, {
          limit: PAGE_SIZE,
          offset,
        })
        setDesigns(page.items)
        setTotal(page.total)
      } catch (err) {
        setError(
          err instanceof ApiError
            ? err.message
            : "No se pudieron cargar los diseños."
        )
      } finally {
        if (!silent) setLoading(false)
      }
    },
    [filtersKey, offset]
  )

  useEffect(() => {
    void load()
  }, [load])

  // Mientras haya diseños "generando" en la página, refresca en segundo plano.
  const hasGenerating = designs.some((d) => d.status === "generating")
  useEffect(() => {
    if (!hasGenerating) return
    const interval = setInterval(() => void load(true), 3000)
    return () => clearInterval(interval)
  }, [hasGenerating, load])

  function updateParams(next: DesignFilters, nextOffset = 0) {
    const params = new URLSearchParams()
    for (const key of FILTER_KEYS) {
      const v = next[key]
      if (v) params.set(key, String(v))
    }
    if (nextOffset > 0) params.set("offset", String(nextOffset))
    setSearchParams(params, { replace: true })
  }

  const filtered = Object.keys(filters).length > 0

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-4 p-6">
      <AppHeader
        title="Diseños"
        description="Crea diseños colocando imágenes en las áreas de impresión de un producto."
        actions={
          <>
            <Button variant="outline" onClick={() => setCollectionsOpen(true)}>
              <Layers className="size-4" />
              Colecciones
            </Button>
            <Button
              variant="outline"
              onClick={() => navigate("/designs/bulk")}
            >
              <FileArchive className="size-4" />
              Carga masiva
            </Button>
            <Button onClick={() => navigate("/designs/new")}>
              <Plus className="size-4" />
              Nuevo diseño
            </Button>
          </>
        }
      />

      <DesignFiltersBar
        value={filters}
        onChange={(next) => updateParams(next)}
        products={products}
        collections={collections}
        showStatus
      />

      {loading && designs.length === 0 ? (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="size-6 animate-spin text-neutral-400" />
        </div>
      ) : error ? (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          {error}
        </div>
      ) : designs.length === 0 ? (
        <div className="flex flex-1 flex-col items-center justify-center gap-3 text-center text-neutral-500">
          <Palette className="size-10 text-neutral-300" />
          {filtered ? (
            <p className="text-sm">Ningún diseño coincide con los filtros.</p>
          ) : (
            <>
              <p className="text-sm">Aún no hay diseños.</p>
              <Button variant="outline" onClick={() => navigate("/designs/new")}>
                <Plus className="size-4" />
                Crear el primero
              </Button>
            </>
          )}
        </div>
      ) : (
        <div className="flex min-h-0 flex-1 flex-col gap-3 overflow-y-auto">
          <div
            className={
              "grid grid-cols-2 gap-3 transition-opacity sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6 " +
              (loading ? "opacity-60" : "")
            }
          >
            {designs.map((design) => (
              <Link
                key={design.id}
                to={`/designs/${design.id}`}
                className="flex flex-col overflow-hidden rounded-xl border bg-white transition-colors hover:border-neutral-300"
              >
                {/* Portada: primer render logrado del diseño. */}
                <div className="relative flex aspect-square items-center justify-center bg-neutral-100">
                  {design.coverImageUrl ? (
                    <img
                      src={design.coverImageUrl}
                      alt={design.name}
                      loading="lazy"
                      className="size-full object-cover"
                    />
                  ) : (
                    <Palette className="size-8 text-neutral-300" />
                  )}
                  {design.editable && (
                    <span className="absolute left-1.5 top-1.5 inline-flex items-center gap-1 rounded-full bg-neutral-900/85 px-1.5 py-0.5 text-[10px] font-medium text-white">
                      <Pencil className="size-2.5" />
                      Editable
                    </span>
                  )}
                </div>
                <div className="flex flex-1 flex-col gap-1 p-2.5">
                  <h3 className="line-clamp-2 text-sm font-medium text-neutral-900">
                    {design.name}
                  </h3>
                  <p className="truncate text-xs text-neutral-500">
                    {design.productName ?? "Producto"}
                    {design.code ? ` · #${design.code}` : ""}
                  </p>
                  {design.collections.length > 0 && (
                    <p className="truncate text-[11px] text-neutral-400">
                      {design.collections.map((c) => c.name).join(" · ")}
                    </p>
                  )}
                  <div className="mt-auto flex flex-wrap gap-1 pt-1">
                    <StatusBadge status={design.status} />
                    {design.status === "ready" && design.hasSeo === false && (
                      <span
                        className="inline-flex items-center rounded-full bg-amber-100 px-2 py-0.5 text-[11px] font-medium text-amber-800"
                        title="La IA no generó el SEO. Se reintenta solo; también puedes regenerarlo en el diseño."
                      >
                        Sin SEO · no publicado
                      </span>
                    )}
                  </div>
                </div>
              </Link>
            ))}
          </div>
          <Pager
            offset={offset}
            limit={PAGE_SIZE}
            total={total}
            onChange={(o) => updateParams(filters, o)}
          />
        </div>
      )}

      <CollectionsDialog
        open={collectionsOpen}
        onOpenChange={setCollectionsOpen}
        onChanged={() => {
          loadCollections()
          void load(true)
        }}
      />
    </div>
  )
}
