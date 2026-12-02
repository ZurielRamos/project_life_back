import { useEffect, useState } from "react"
import { Loader2, SearchX } from "lucide-react"

import { ApiError } from "@/lib/api"
import { getStoreSearchInsights } from "@/lib/stores-api"
import type { SearchInsights } from "@/types/api"
import { Segmented } from "@/components/stores/site/fields"

const RANGES = [
  { value: "7", label: "7 días" },
  { value: "30", label: "30 días" },
  { value: "90", label: "90 días" },
] as const

function pct(part: number, total: number): string {
  return total > 0 ? `${Math.round((part / total) * 100)} %` : "—"
}

/**
 * Qué buscan los clientes en la tienda: las más buscadas (con resultados y
 * clics) y las que no encuentran nada (diseños que faltan o términos que el
 * buscador no entiende). Solo se guarda el texto buscado, sin datos del
 * cliente.
 */
export function StoreSearchInsights({ storeId }: { storeId: string }) {
  const [days, setDays] = useState<(typeof RANGES)[number]["value"]>("30")
  const [data, setData] = useState<SearchInsights | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  useEffect(() => {
    let active = true
    setLoading(true)
    setError(null)
    getStoreSearchInsights(storeId, Number(days))
      .then((d) => active && setData(d))
      .catch((err) =>
        active &&
        setError(err instanceof ApiError ? err.message : "No se pudieron cargar las métricas.")
      )
      .finally(() => active && setLoading(false))
    return () => {
      active = false
    }
  }, [storeId, days])

  const t = data?.totals
  return (
    <div className="flex flex-col gap-5">
      <div className="max-w-xs">
        <Segmented
          label="Periodo"
          value={days}
          onChange={setDays}
          options={RANGES.map((r) => ({ value: r.value, label: r.label }))}
        />
      </div>

      {error && <p className="text-destructive text-sm">{error}</p>}
      {loading && !data ? (
        <div className="flex justify-center py-10">
          <Loader2 className="size-6 animate-spin text-neutral-400" />
        </div>
      ) : data && t ? (
        <>
          <div className="grid gap-3 sm:grid-cols-3">
            {[
              { label: "Búsquedas", value: t.searches.toLocaleString("es"), hint: `en ${data.days} días` },
              {
                label: "Con clic en un resultado",
                value: pct(t.withClick, t.searches),
                hint: "Encontraron algo que les interesó",
              },
              {
                label: "Sin resultados",
                value: pct(t.zeroResults, t.searches),
                hint: `${t.zeroResults.toLocaleString("es")} búsquedas`,
              },
            ].map((m) => (
              <div key={m.label} className="rounded-xl border bg-white px-4 py-3">
                <p className="text-xs text-neutral-500">{m.label}</p>
                <p className="text-2xl font-semibold text-neutral-900">{m.value}</p>
                <p className="text-xs text-neutral-400">{m.hint}</p>
              </div>
            ))}
          </div>

          <section className="flex flex-col gap-2">
            <h3 className="text-sm font-semibold text-neutral-900">Más buscadas</h3>
            {data.top.length === 0 ? (
              <p className="text-sm text-neutral-500">Aún no hay búsquedas en este periodo.</p>
            ) : (
              <table className="w-full overflow-hidden rounded-xl border bg-white text-sm">
                <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
                  <tr>
                    <th className="px-3 py-2 font-medium">Búsqueda</th>
                    <th className="px-3 py-2 text-right font-medium">Veces</th>
                    <th className="px-3 py-2 text-right font-medium">Resultados</th>
                    <th className="px-3 py-2 text-right font-medium">Con clic</th>
                  </tr>
                </thead>
                <tbody className="divide-y">
                  {data.top.map((row) => (
                    <tr key={row.query}>
                      <td className="px-3 py-2">{row.query}</td>
                      <td className="px-3 py-2 text-right tabular-nums">{row.searches}</td>
                      <td
                        className={
                          "px-3 py-2 text-right tabular-nums " +
                          (row.avgResults === 0 ? "text-amber-700" : "")
                        }
                      >
                        {row.avgResults}
                      </td>
                      <td className="px-3 py-2 text-right tabular-nums">
                        {pct(row.clicks, row.searches)}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            )}
          </section>

          <section className="flex flex-col gap-2">
            <h3 className="flex items-center gap-1.5 text-sm font-semibold text-neutral-900">
              <SearchX className="size-4 text-amber-600" />
              Buscan y no encuentran
            </h3>
            <p className="text-xs text-neutral-500">
              Ideas de diseños que faltan en la tienda, o términos que conviene
              añadir a las colecciones.
            </p>
            {data.zero.length === 0 ? (
              <p className="text-sm text-neutral-500">Ninguna en este periodo.</p>
            ) : (
              <ul className="divide-y rounded-xl border bg-white text-sm">
                {data.zero.map((row) => (
                  <li key={row.query} className="flex items-center justify-between gap-3 px-3 py-2">
                    <span>{row.query}</span>
                    <span className="text-xs text-neutral-500">
                      {row.searches} {row.searches === 1 ? "vez" : "veces"} · última{" "}
                      {new Date(row.lastAt).toLocaleDateString("es")}
                    </span>
                  </li>
                ))}
              </ul>
            )}
          </section>
        </>
      ) : null}
    </div>
  )
}
