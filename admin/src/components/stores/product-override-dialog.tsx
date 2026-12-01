import { useEffect, useId, useState } from "react"
import { Info, Loader2, RotateCcw } from "lucide-react"

import { ApiError } from "@/lib/api"
import { getProduct } from "@/lib/products-api"
import type { Product, ProductOverride, SizeOverride } from "@/types/api"
import { Button } from "@/components/ui/button"
import {
  Dialog,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
} from "@/components/ui/dialog"
import { Input } from "@/components/ui/input"
import { Label } from "@/components/ui/label"

interface Props {
  productId: string | null
  productName: string
  storeName: string
  /** Ajustes actuales de este producto en la tienda. */
  value: ProductOverride | undefined
  onOpenChange: (open: boolean) => void
  /** false si el producto está marcado pero la sección aún no se guardó. */
  savedProduct: boolean
  /** Guarda en la API. null = sin ajustes (vuelve a usar el catálogo). */
  onApply: (override: ProductOverride | null) => Promise<void>
}

interface SizeRow {
  id: string
  name: string
  catalogLabel: string
  catalogPrice: number | null
  visible: boolean
  label: string
  price: string
}

const toUnits = (cents: number | undefined | null) =>
  cents != null ? (cents / 100).toString() : ""

/** "12.5" -> 1250; vacío o inválido -> undefined (usar el catálogo). */
function toCents(value: string): number | undefined {
  const s = value.trim().replace(",", ".")
  if (!s) return undefined
  const n = Number(s)
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : undefined
}

const formatUnits = (cents: number | null | undefined) =>
  cents != null
    ? (cents / 100).toLocaleString("es-CO", { maximumFractionDigits: 2 })
    : null

/**
 * Ajusta un producto del catálogo SOLO para esta tienda. Cada campo vacío usa
 * el dato del catálogo, que se muestra como referencia.
 */
export function ProductOverrideDialog({
  productId,
  productName,
  storeName,
  value,
  savedProduct,
  onOpenChange,
  onApply,
}: Props) {
  const open = productId !== null
  const [product, setProduct] = useState<Product | null>(null)
  const [error, setError] = useState<string | null>(null)
  const [saving, setSaving] = useState(false)
  const [price, setPrice] = useState("")
  const [brand, setBrand] = useState("")
  const [description, setDescription] = useState("")
  const [composition, setComposition] = useState("")
  const [care, setCare] = useState("")
  const [sizes, setSizes] = useState<SizeRow[]>([])

  // Carga el producto (con sus tallas) y rellena el formulario al abrir.
  useEffect(() => {
    if (!productId) return
    let cancelled = false
    setProduct(null)
    setError(null)
    getProduct(productId)
      .then((p) => {
        if (cancelled) return
        const ov = value ?? {}
        setProduct(p)
        setPrice(toUnits(ov.priceCents))
        setBrand(ov.brand ?? "")
        setDescription(ov.description ?? "")
        setComposition(ov.composition ?? "")
        setCare(ov.careInstructions ?? "")
        setSizes(
          [...p.sizes]
            .sort((a, b) => a.position - b.position)
            .map((s) => {
              const so = ov.sizes?.[s.id]
              return {
                id: s.id,
                name: s.name,
                catalogLabel: s.labelName ?? s.name,
                catalogPrice: s.priceCents,
                visible: !so?.hidden,
                label: so?.label ?? "",
                price: toUnits(so?.priceCents),
              }
            })
        )
      })
      .catch((err) => {
        if (!cancelled) {
          setError(
            err instanceof ApiError ? err.message : "No se pudo cargar el producto."
          )
        }
      })
    return () => {
      cancelled = true
    }
    // Solo al abrir otro producto: `value` se lee como valor inicial.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [productId])

  function updateSize(id: string, patch: Partial<SizeRow>) {
    setSizes((prev) => prev.map((s) => (s.id === id ? { ...s, ...patch } : s)))
  }

  function handleApply() {
    const sizeOverrides: Record<string, SizeOverride> = {}
    for (const s of sizes) {
      const so: SizeOverride = {}
      if (!s.visible) so.hidden = true
      if (s.label.trim()) so.label = s.label.trim()
      const cents = toCents(s.price)
      if (cents !== undefined) so.priceCents = cents
      if (Object.keys(so).length) sizeOverrides[s.id] = so
    }
    const next: ProductOverride = {}
    const cents = toCents(price)
    if (cents !== undefined) next.priceCents = cents
    if (brand.trim()) next.brand = brand.trim()
    if (description.trim()) next.description = description.trim()
    if (composition.trim()) next.composition = composition.trim()
    if (care.trim()) next.careInstructions = care.trim()
    if (Object.keys(sizeOverrides).length) next.sizes = sizeOverrides
    void save(Object.keys(next).length ? next : null)
  }

  function handleReset() {
    void save(null)
  }

  async function save(override: ProductOverride | null) {
    setSaving(true)
    setError(null)
    try {
      await onApply(override)
      onOpenChange(false)
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "No se pudieron guardar los cambios."
      )
    } finally {
      setSaving(false)
    }
  }

  const visibleCount = sizes.filter((s) => s.visible).length

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-h-[90svh] overflow-y-auto sm:max-w-2xl">
        <DialogHeader>
          <DialogTitle>Personalizar «{productName}»</DialogTitle>
          <DialogDescription>
            Cambia cómo se vende este producto solo en {storeName}. El producto
            del catálogo y las demás tiendas no cambian.
          </DialogDescription>
        </DialogHeader>

        <div className="flex gap-2 rounded-lg bg-sky-50 px-3 py-2 text-xs text-sky-900">
          <Info className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
          <p>
            Deja un campo vacío para usar el dato del catálogo (lo ves en gris
            como referencia). Solo se guarda lo que cambies.
          </p>
        </div>

        {error && (
          <p role="alert" className="text-destructive text-sm">
            {error}
          </p>
        )}

        {!product && !error ? (
          <div className="flex items-center gap-2 py-8 text-sm text-neutral-500">
            <Loader2 className="size-4 animate-spin" aria-hidden="true" />
            Cargando producto…
          </div>
        ) : product ? (
          <div className="flex flex-col gap-5">
            <div className="grid gap-4 sm:grid-cols-2">
              <OverrideInput
                label="Precio base"
                value={price}
                onChange={setPrice}
                inputMode="decimal"
                catalog={formatUnits(product.basePriceCents)}
                hint="El precio de todas las tallas que no tengan uno propio."
              />
              <OverrideInput
                label="Marca"
                value={brand}
                onChange={setBrand}
                maxLength={80}
                catalog={product.brand}
              />
            </div>
            <OverrideText
              label="Descripción de la prenda"
              value={description}
              onChange={setDescription}
              maxLength={2000}
              catalog={product.description}
              hint="Se muestra en la ficha de cada diseño de este producto, bajo «Sobre la prenda»."
            />
            <div className="grid gap-4 sm:grid-cols-2">
              <OverrideText
                label="Composición"
                value={composition}
                onChange={setComposition}
                maxLength={500}
                catalog={product.composition}
              />
              <OverrideText
                label="Cuidados"
                value={care}
                onChange={setCare}
                maxLength={1000}
                catalog={product.careInstructions}
              />
            </div>

            <fieldset className="grid gap-2">
              <legend className="text-sm font-medium text-neutral-900">
                Tallas
              </legend>
              <p className="text-xs text-neutral-500">
                Desmarca las tallas que esta tienda no vende. Puedes cambiar el
                nombre que ve el cliente y su precio. {visibleCount} de{" "}
                {sizes.length} visibles.
              </p>
              {sizes.length === 0 ? (
                <p className="rounded-lg border border-dashed p-3 text-xs text-neutral-500">
                  El producto no tiene tallas en el catálogo.
                </p>
              ) : (
                <div className="overflow-x-auto rounded-lg border">
                  <table className="w-full text-sm">
                    <thead className="bg-neutral-50 text-left text-xs text-neutral-500">
                      <tr>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Vender
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Talla
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Nombre visible
                        </th>
                        <th scope="col" className="px-3 py-2 font-medium">
                          Precio
                        </th>
                      </tr>
                    </thead>
                    <tbody>
                      {sizes.map((s) => (
                        <tr
                          key={s.id}
                          className={s.visible ? "border-t" : "border-t opacity-50"}
                        >
                          <td className="px-3 py-2">
                            <input
                              type="checkbox"
                              checked={s.visible}
                              onChange={(e) =>
                                updateSize(s.id, { visible: e.target.checked })
                              }
                              aria-label={`Vender la talla ${s.name}`}
                              className="size-4 accent-neutral-900"
                            />
                          </td>
                          <td className="px-3 py-2 font-medium">{s.name}</td>
                          <td className="px-3 py-2">
                            <Input
                              value={s.label}
                              onChange={(e) =>
                                updateSize(s.id, { label: e.target.value })
                              }
                              maxLength={40}
                              placeholder={s.catalogLabel}
                              aria-label={`Nombre visible de la talla ${s.name}`}
                              disabled={!s.visible}
                              className="h-8"
                            />
                          </td>
                          <td className="px-3 py-2">
                            <Input
                              value={s.price}
                              onChange={(e) =>
                                updateSize(s.id, { price: e.target.value })
                              }
                              inputMode="decimal"
                              placeholder={
                                formatUnits(s.catalogPrice) ??
                                (price.trim() || formatUnits(product.basePriceCents) || "Base")
                              }
                              aria-label={`Precio de la talla ${s.name}`}
                              disabled={!s.visible}
                              className="h-8 w-28"
                            />
                          </td>
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              )}
            </fieldset>
          </div>
        ) : null}

        <DialogFooter className="sm:justify-between">
          <Button
            type="button"
            variant="ghost"
            onClick={handleReset}
            disabled={!value || saving}
          >
            <RotateCcw className="size-4" aria-hidden="true" />
            Volver al catálogo
          </Button>
          <div className="flex gap-2">
            <Button
              type="button"
              variant="outline"
              onClick={() => onOpenChange(false)}
            >
              Cancelar
            </Button>
            <Button
              type="button"
              onClick={handleApply}
              disabled={!product || saving || !savedProduct}
            >
              {saving && <Loader2 className="size-4 animate-spin" aria-hidden="true" />}
              Guardar cambios
            </Button>
          </div>
        </DialogFooter>
        <p className="text-xs text-neutral-500">
          {savedProduct
            ? "Se guarda y publica al instante en la tienda."
            : "Este producto aún no está guardado en la tienda: pulsa «Guardar sección» primero y luego personalízalo."}
        </p>
      </DialogContent>
    </Dialog>
  )
}

/** Texto del catálogo como referencia bajo el campo. */
function CatalogHint({ catalog, hint }: { catalog: string | null; hint?: string }) {
  return (
    <p className="text-xs text-neutral-500">
      {catalog ? (
        <>
          Catálogo: <span className="text-neutral-700">{catalog}</span>
        </>
      ) : (
        "Sin dato en el catálogo."
      )}
      {hint && <> · {hint}</>}
    </p>
  )
}

function OverrideInput({
  label,
  value,
  onChange,
  catalog,
  hint,
  maxLength,
  inputMode,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  catalog: string | null
  hint?: string
  maxLength?: number
  inputMode?: "decimal"
}) {
  const id = useId()
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <Input
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={maxLength}
        inputMode={inputMode}
        placeholder={catalog ?? ""}
      />
      <CatalogHint catalog={catalog} hint={hint} />
    </div>
  )
}

function OverrideText({
  label,
  value,
  onChange,
  catalog,
  hint,
  maxLength,
}: {
  label: string
  value: string
  onChange: (value: string) => void
  catalog: string | null
  hint?: string
  maxLength: number
}) {
  const id = useId()
  return (
    <div className="grid content-start gap-1.5">
      <Label htmlFor={id}>{label}</Label>
      <textarea
        id={id}
        value={value}
        onChange={(e) => onChange(e.target.value)}
        maxLength={maxLength}
        rows={3}
        placeholder={catalog ?? ""}
        className="border-input placeholder:text-muted-foreground focus-visible:ring-ring/50 rounded-md border bg-transparent px-3 py-2 text-sm shadow-xs outline-none focus-visible:ring-[3px]"
      />
      <CatalogHint catalog={catalog} hint={hint} />
    </div>
  )
}
