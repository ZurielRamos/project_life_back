import type { ReactNode } from "react"
import { Link } from "react-router-dom"
import { AlertCircle, CheckCircle2, Copy, Loader2 } from "lucide-react"

import { cloudinaryThumb } from "@/lib/design-imports-api"
import type { DesignImportItem } from "@/types/api"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"
import { formatBytes } from "./zip-dropzone"

const COPYRIGHT_INHERIT = "inherit"

function StatusLine({ item }: { item: DesignImportItem }) {
  if (item.status === "pending") {
    return (
      <span className="flex items-center gap-1 text-xs text-neutral-500">
        <Loader2 className="size-3 animate-spin" /> Procesando…
      </span>
    )
  }
  if (item.status === "error" || item.status === "failed") {
    return (
      <span className="text-destructive flex items-start gap-1 text-xs">
        <AlertCircle className="mt-0.5 size-3 shrink-0" />
        <span className="line-clamp-3">{item.errorMessage ?? "Error"}</span>
      </span>
    )
  }
  if (item.status === "queued") {
    return (
      <span className="flex items-center gap-1 text-xs text-neutral-500">
        <Loader2 className="size-3 animate-spin" /> En cola
      </span>
    )
  }
  if (item.status === "done") {
    return (
      <span className="flex items-center gap-1 text-xs text-emerald-700">
        <CheckCircle2 className="size-3" />
        {item.designIds.length > 1
          ? `${item.designIds.length} diseños creados`
          : "Diseño creado"}
      </span>
    )
  }
  return null
}

/**
 * Cuadrícula de imágenes de la carga. En modo editable permite incluir o
 * excluir cada imagen y fijar su copyright (o heredar el de la carga).
 */
export function ImportItemsGrid({
  items,
  editable,
  defaultCopyright,
  onToggleIncluded,
  onCopyrightChange,
  extra,
}: {
  items: DesignImportItem[]
  editable: boolean
  defaultCopyright: boolean | null
  onToggleIncluded: (item: DesignImportItem, included: boolean) => void
  onCopyrightChange: (item: DesignImportItem, value: boolean | null) => void
  /** Contenido adicional por tarjeta (p. ej. los colores de la imagen). */
  extra?: (item: DesignImportItem) => ReactNode
}) {
  const byId = new Map(items.map((i) => [i.id, i]))
  const inheritLabel =
    defaultCopyright === null
      ? "Como la carga"
      : `Como la carga (${defaultCopyright ? "sí" : "no"})`

  return (
    <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 md:grid-cols-4 lg:grid-cols-5 xl:grid-cols-6">
      {items.map((item) => {
        const usable = item.status !== "error" && item.status !== "pending"
        const dimmed = editable && (!item.included || !usable)
        const duplicateOf = item.duplicateOfItemId
          ? byId.get(item.duplicateOfItemId)
          : undefined
        return (
          <div
            key={item.id}
            className={
              "flex flex-col overflow-hidden rounded-xl border bg-white transition-opacity " +
              (dimmed ? "opacity-60" : "")
            }
          >
            <div className="relative flex aspect-square items-center justify-center bg-[repeating-conic-gradient(#f5f5f5_0_25%,#fff_0_50%)] bg-[length:16px_16px]">
              {item.imageUrl ? (
                <img
                  src={cloudinaryThumb(item.imageUrl)}
                  alt={item.fileName}
                  loading="lazy"
                  className="max-h-full max-w-full object-contain p-2"
                />
              ) : item.status === "pending" ? (
                <Loader2 className="size-5 animate-spin text-neutral-300" />
              ) : (
                <AlertCircle className="size-5 text-neutral-300" />
              )}
              {editable && usable && (
                <label className="absolute top-2 left-2 flex items-center gap-1.5 rounded-md bg-white/90 px-1.5 py-1 text-xs shadow-sm">
                  <input
                    type="checkbox"
                    checked={item.included}
                    onChange={(e) => onToggleIncluded(item, e.target.checked)}
                    className="size-3.5 accent-neutral-900"
                  />
                  Incluir
                </label>
              )}
            </div>
            <div className="flex flex-1 flex-col gap-1.5 p-2.5">
              <p
                className="truncate text-xs font-medium text-neutral-800"
                title={item.fileName}
              >
                {item.fileName.split("/").pop()}
              </p>
              {item.hint && (
                <p
                  className="truncate text-[11px] text-neutral-500"
                  title={`Referencia para el SEO: ${item.hint}`}
                >
                  SEO: {item.hint}
                </p>
              )}
              {(item.duplicateOfDesignId || item.duplicateOfItemId) && (
                <p className="flex items-center gap-1 text-[11px] text-amber-700">
                  <Copy className="size-3 shrink-0" />
                  {item.duplicateOfDesignId ? (
                    <Link
                      to={`/designs/${item.duplicateOfDesignId}`}
                      className="truncate underline"
                    >
                      Repetido: ya existe el diseño
                      {item.duplicateOfDesignCode
                        ? ` #${item.duplicateOfDesignCode}`
                        : ""}
                    </Link>
                  ) : (
                    <span className="truncate">
                      Repetido en el zip
                      {duplicateOf
                        ? ` (${duplicateOf.fileName.split("/").pop()})`
                        : ""}
                    </span>
                  )}
                </p>
              )}
              <StatusLine item={item} />
              {extra?.(item)}
              {item.status === "done" && item.designIds[0] && (
                <Link
                  to={`/designs/${item.designIds[0]}`}
                  className="text-xs text-neutral-600 underline"
                >
                  Ver diseño
                </Link>
              )}
              {editable && usable && item.included && (
                <Select
                  value={
                    item.hasCopyright === null
                      ? COPYRIGHT_INHERIT
                      : String(item.hasCopyright)
                  }
                  onValueChange={(v) =>
                    onCopyrightChange(
                      item,
                      v === COPYRIGHT_INHERIT ? null : v === "true"
                    )
                  }
                >
                  <SelectTrigger
                    size="sm"
                    className="mt-auto h-7 w-full text-xs"
                    aria-label="Copyright de esta imagen"
                  >
                    <SelectValue />
                  </SelectTrigger>
                  <SelectContent>
                    <SelectItem value={COPYRIGHT_INHERIT}>
                      {inheritLabel}
                    </SelectItem>
                    <SelectItem value="false">Sin copyright</SelectItem>
                    <SelectItem value="true">Con copyright</SelectItem>
                  </SelectContent>
                </Select>
              )}
              {item.bytes !== null && (
                <p className="text-[11px] text-neutral-400">
                  {item.width}×{item.height} px · {formatBytes(item.bytes)}
                </p>
              )}
            </div>
          </div>
        )
      })}
    </div>
  )
}
