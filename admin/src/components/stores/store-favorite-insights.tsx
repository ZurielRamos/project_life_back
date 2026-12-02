import { useEffect, useState } from "react"
import { Link } from "react-router-dom"
import { Heart, Loader2, Palette } from "lucide-react"

import { ApiError } from "@/lib/api"
import { getStoreFavoriteInsights } from "@/lib/stores-api"
import type { FavoriteInsights } from "@/types/api"

/**
 * Diseños más guardados en favoritos de la tienda (visitantes y clientes).
 * Cuenta las personas que lo tienen guardado ahora (sube al guardar y baja
 * al quitar).
 */
export function StoreFavoriteInsights({ storeId }: { storeId: string }) {
  const [data, setData] = useState<FavoriteInsights | null>(null)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    getStoreFavoriteInsights(storeId)
      .then((d) => active && setData(d))
      .catch(
        (err) =>
          active &&
          setError(err instanceof ApiError ? err.message : "No se pudieron cargar los favoritos.")
      )
    return () => {
      active = false
    }
  }, [storeId])

  if (error) return <p className="text-destructive text-sm">{error}</p>
  if (!data) {
    return (
      <div className="flex justify-center py-10">
        <Loader2 className="size-6 animate-spin text-neutral-400" />
      </div>
    )
  }
  return (
    <div className="flex flex-col gap-4">
      <div className="w-fit rounded-xl border bg-white px-4 py-3">
        <p className="text-xs text-neutral-500">Diseños guardados en favoritos</p>
        <p className="text-2xl font-semibold text-neutral-900">
          {data.totalSaves.toLocaleString("es")}
        </p>
      </div>
      {data.designs.length === 0 ? (
        <p className="text-sm text-neutral-500">
          Aún nadie ha guardado diseños de esta tienda.
        </p>
      ) : (
        <ol className="divide-y rounded-xl border bg-white">
          {data.designs.map((d, i) => (
            <li key={d.id} className="flex items-center gap-3 px-3 py-2">
              <span className="w-5 text-xs font-semibold text-neutral-400">{i + 1}</span>
              {d.coverImageUrl ? (
                <img src={d.coverImageUrl} alt="" loading="lazy" className="size-11 rounded-md border object-cover" />
              ) : (
                <div className="flex size-11 items-center justify-center rounded-md bg-neutral-100">
                  <Palette className="size-4 text-neutral-300" />
                </div>
              )}
              <Link
                to={`/designs/${d.id}`}
                className="min-w-0 flex-1 truncate text-sm font-medium text-neutral-900 hover:underline"
              >
                {d.name}
                {d.code && <span className="font-normal text-neutral-500"> · #{d.code}</span>}
              </Link>
              <span className="flex items-center gap-1 text-sm tabular-nums text-neutral-700">
                <Heart className="size-3.5 fill-rose-500 text-rose-500" />
                {d.saves.toLocaleString("es")}
              </span>
            </li>
          ))}
        </ol>
      )}
    </div>
  )
}
