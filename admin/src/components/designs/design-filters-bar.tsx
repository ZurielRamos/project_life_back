import { useEffect, useState } from "react"
import { Search, X } from "lucide-react"

import type { DesignFilters, DesignStatus } from "@/types/api"
import { Button } from "@/components/ui/button"
import { Input } from "@/components/ui/input"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const ALL = "__all"

interface Option {
  id: string
  name: string
}

function FilterSelect({
  label,
  value,
  options,
  onChange,
  allLabel,
}: {
  label: string
  value: string | undefined
  options: { value: string; label: string }[]
  onChange: (value: string | undefined) => void
  allLabel: string
}) {
  return (
    <Select
      value={value ?? ALL}
      onValueChange={(v) => onChange(v === ALL ? undefined : v)}
    >
      <SelectTrigger size="sm" aria-label={label} className="min-w-36">
        <SelectValue />
      </SelectTrigger>
      <SelectContent>
        <SelectItem value={ALL}>{allLabel}</SelectItem>
        {options.map((o) => (
          <SelectItem key={o.value} value={o.value}>
            {o.label}
          </SelectItem>
        ))}
      </SelectContent>
    </Select>
  )
}

/**
 * Filtros de diseños: búsqueda (con espera al teclear), producto,
 * colección, estado del diseño o estado en la tienda, copyright y fechas.
 */
export function DesignFiltersBar({
  value,
  onChange,
  products,
  collections,
  showStatus = false,
  showState = false,
}: {
  value: DesignFilters
  onChange: (next: DesignFilters) => void
  products: Option[]
  collections: (Option & { designCount?: number })[]
  /** Filtro por estado del diseño (listado general). */
  showStatus?: boolean
  /** Filtro publicado/oculto (diseños de una tienda). */
  showState?: boolean
}) {
  const [q, setQ] = useState(value.q ?? "")
  // Sincroniza si el filtro cambia desde fuera (p. ej. "Limpiar").
  useEffect(() => setQ(value.q ?? ""), [value.q])
  useEffect(() => {
    const t = setTimeout(() => {
      const next = q.trim() || undefined
      if (next !== value.q) onChange({ ...value, q: next })
    }, 350)
    return () => clearTimeout(t)
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [q])

  const set = <K extends keyof DesignFilters>(key: K, v: DesignFilters[K]) =>
    onChange({ ...value, [key]: v })
  const active = Object.entries(value).some(
    ([k, v]) => k !== "ids" && v !== undefined && v !== ""
  )

  return (
    <div className="flex flex-col gap-2">
      <div className="relative">
        <Search className="pointer-events-none absolute top-1/2 left-3 size-4 -translate-y-1/2 text-neutral-400" />
        <Input
          type="search"
          value={q}
          onChange={(e) => setQ(e.target.value)}
          placeholder="Buscar por nombre, código, palabra clave o colección…"
          aria-label="Buscar diseños"
          className="pl-9"
        />
      </div>
      <div className="flex flex-wrap items-center gap-2">
        <FilterSelect
          label="Producto"
          allLabel="Todos los productos"
          value={value.productId}
          options={products.map((p) => ({ value: p.id, label: p.name }))}
          onChange={(v) => set("productId", v)}
        />
        <FilterSelect
          label="Colección"
          allLabel="Todas las colecciones"
          value={value.collectionId}
          options={collections.map((c) => ({
            value: c.id,
            label:
              c.designCount !== undefined ? `${c.name} (${c.designCount})` : c.name,
          }))}
          onChange={(v) => set("collectionId", v)}
        />
        {showState && (
          <FilterSelect
            label="Estado en la tienda"
            allLabel="Publicados y ocultos"
            value={value.state}
            options={[
              { value: "published", label: "Publicados" },
              { value: "hidden", label: "Ocultos" },
            ]}
            onChange={(v) => set("state", v as DesignFilters["state"])}
          />
        )}
        {showStatus && (
          <FilterSelect
            label="Estado del diseño"
            allLabel="Todos los estados"
            value={value.status}
            options={[
              { value: "ready", label: "Listos" },
              { value: "generating", label: "Generando" },
              { value: "failed", label: "Con error" },
              { value: "draft", label: "Borradores" },
            ]}
            onChange={(v) => set("status", v as DesignStatus | undefined)}
          />
        )}
        <FilterSelect
          label="Copyright"
          allLabel="Con y sin copyright"
          value={value.copyright}
          options={[
            { value: "no", label: "Sin copyright" },
            { value: "yes", label: "Con copyright" },
          ]}
          onChange={(v) => set("copyright", v as DesignFilters["copyright"])}
        />
        <label className="flex items-center gap-1.5 text-xs text-neutral-600">
          Desde
          <Input
            type="date"
            value={value.from ?? ""}
            max={value.to}
            onChange={(e) => set("from", e.target.value || undefined)}
            className="h-8 w-36"
          />
        </label>
        <label className="flex items-center gap-1.5 text-xs text-neutral-600">
          Hasta
          <Input
            type="date"
            value={value.to ?? ""}
            min={value.from}
            onChange={(e) => set("to", e.target.value || undefined)}
            className="h-8 w-36"
          />
        </label>
        {active && (
          <Button
            type="button"
            variant="ghost"
            size="sm"
            onClick={() => {
              setQ("")
              onChange({})
            }}
          >
            <X className="size-4" />
            Limpiar
          </Button>
        )}
      </div>
    </div>
  )
}

/** Paginación simple: "1–50 de 1.234" + anterior/siguiente. */
export function Pager({
  offset,
  limit,
  total,
  onChange,
}: {
  offset: number
  limit: number
  total: number
  onChange: (offset: number) => void
}) {
  if (total === 0) return null
  const fmt = (n: number) => n.toLocaleString("es")
  return (
    <div className="flex items-center justify-between gap-3 text-sm text-neutral-600">
      <span>
        {fmt(offset + 1)}–{fmt(Math.min(offset + limit, total))} de {fmt(total)}
      </span>
      <div className="flex gap-2">
        <Button
          variant="outline"
          size="sm"
          disabled={offset === 0}
          onClick={() => onChange(Math.max(0, offset - limit))}
        >
          Anterior
        </Button>
        <Button
          variant="outline"
          size="sm"
          disabled={offset + limit >= total}
          onClick={() => onChange(offset + limit)}
        >
          Siguiente
        </Button>
      </div>
    </div>
  )
}
