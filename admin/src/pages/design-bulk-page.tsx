import { useCallback, useEffect, useMemo, useRef, useState } from "react"
import { Link, useNavigate, useSearchParams } from "react-router-dom"
import {
  ArrowLeft,
  CheckCircle2,
  Eye,
  Loader2,
  RotateCcw,
  Sparkles,
  Trash2,
} from "lucide-react"

import { ApiError } from "@/lib/api"
import {
  completeDesignImport,
  createDesignImport,
  deleteDesignImport,
  getDesignImport,
  getDesignImportConfig,
  listDesignImports,
  rankDesignImportColors,
  retryDesignImport,
  startDesignImport,
  updateDesignImportItems,
  uploadDesignImportZip,
} from "@/lib/design-imports-api"
import { previewDesign } from "@/lib/designs-api"
import { deriveDesignAreas } from "@/lib/design-areas"
import { effectiveColorIds } from "@/lib/effective-colors"
import {
  mergeColorOrder,
  readLastDesignSettings,
  saveLastDesignSettings,
  type LastDesignSettings,
  type TargetColorState,
} from "@/lib/design-settings"
import {
  getProduct,
  getProductCompatibilities,
  listProducts,
} from "@/lib/products-api"
import type {
  ColorOverride,
  CompatibilityLink,
  DesignArea,
  DesignImport,
  DesignImportConfig,
  DesignImportItem,
  Product,
  ProductSummary,
} from "@/types/api"
import { AppHeader } from "@/components/app-header"
import { AreaCanvas, type Placement } from "@/components/designs/area-canvas"
import { ColorOrderList } from "@/components/designs/color-order-list"
import { ImportItemsGrid } from "@/components/designs/bulk/import-items-grid"
import {
  ItemColorsDialog,
  type ColorPoolProduct,
} from "@/components/designs/bulk/item-colors-dialog"
import {
  formatBytes,
  ZipDropzone,
} from "@/components/designs/bulk/zip-dropzone"
import { Button } from "@/components/ui/button"
import { Combobox } from "@/components/ui/combobox"
import { Label } from "@/components/ui/label"
import {
  Select,
  SelectContent,
  SelectItem,
  SelectTrigger,
  SelectValue,
} from "@/components/ui/select"

const STATUS_LABEL: Record<DesignImport["status"], string> = {
  uploading: "Subiendo",
  extracting: "Procesando imágenes",
  review: "Lista para revisar",
  generating: "Generando diseños",
  completed: "Terminada",
  failed: "Con error",
}

/** Nº de mockups de la sesión anclada a un área (o la primera, si legacy). */
function mockupCount(product: Product | undefined, areaId: string | null) {
  if (!product) return 0
  const sessions = [...(product.photoSessions ?? [])]
    .filter((s) => (s.mockups ?? []).length > 0)
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )
  const session = areaId
    ? sessions.find((s) => s.printAreaId === areaId)
    : sessions[0]
  return session?.mockups?.length ?? 0
}

/** Colocación "contain" centrada de una imagen dentro de una caja. */
function fitInBox(
  img: { width: number; height: number },
  box: { x: number; y: number; w: number; h: number }
) {
  const scale = Math.min(box.w / (img.width || 1), box.h / (img.height || 1))
  const w = (img.width || 1) * scale
  const h = (img.height || 1) * scale
  return { xMm: box.x + (box.w - w) / 2, yMm: box.y + (box.h - h) / 2, widthMm: w, heightMm: h }
}

function ProgressBar({ value }: { value: number }) {
  return (
    <div className="h-2 w-full overflow-hidden rounded-full bg-neutral-100">
      <div
        className="h-full rounded-full bg-neutral-900 transition-[width]"
        style={{ width: `${Math.round(Math.min(1, Math.max(0, value)) * 100)}%` }}
      />
    </div>
  )
}

/**
 * Carga masiva: sube un zip con imágenes y crea un diseño por imagen con
 * los mismos ajustes (producto, compatibles, áreas, colores, copyright) y
 * una colocación plantilla. Todo se procesa en el servidor: tras subir el
 * zip se puede cerrar la pestaña y volver después.
 */
export function DesignBulkPage() {
  const navigate = useNavigate()
  const [searchParams, setSearchParams] = useSearchParams()
  const importId = searchParams.get("id")

  const [config, setConfig] = useState<DesignImportConfig | null>(null)
  const [recent, setRecent] = useState<DesignImport[]>([])
  const [imp, setImp] = useState<DesignImport | null>(null)
  const [loadingImport, setLoadingImport] = useState(false)
  const [error, setError] = useState<string | null>(null)

  // Subida del zip en esta pestaña.
  const [uploadProgress, setUploadProgress] = useState<number | null>(null)
  const uploadAbortRef = useRef<AbortController | null>(null)

  // --- Ajustes (los mismos que en "Nuevo diseño") ---
  const [products, setProducts] = useState<ProductSummary[]>([])
  const [loadingProducts, setLoadingProducts] = useState(true)
  const [productId, setProductId] = useState("")
  const [product, setProduct] = useState<Product | null>(null)
  const [loadingProduct, setLoadingProduct] = useState(false)
  const [compatLinks, setCompatLinks] = useState<CompatibilityLink[]>([])
  const [hasCopyright, setHasCopyright] = useState<boolean | null>(null)
  const [mainAreaId, setMainAreaId] = useState<string | null>(null)
  const [colorOrder, setColorOrder] = useState<string[]>([])
  const [activeColorIds, setActiveColorIds] = useState<Set<string>>(new Set())
  const [targetState, setTargetState] = useState<
    Record<string, TargetColorState>
  >({})
  const [targetProducts, setTargetProducts] = useState<Record<string, Product>>(
    {}
  )
  const [targetAreas, setTargetAreas] = useState<Record<string, string>>({})
  const [loadingTarget, setLoadingTarget] = useState<string | null>(null)

  // --- Colocación plantilla ---
  const [objectUuid, setObjectUuid] = useState<string | null>(null)
  const [template, setTemplate] = useState<Placement | null>(null)
  const [selectedKey, setSelectedKey] = useState<string | null>(null)
  const [previewUrl, setPreviewUrl] = useState<string | null>(null)
  const [previewing, setPreviewing] = useState(false)
  const [starting, setStarting] = useState(false)
  const [busyAction, setBusyAction] = useState<string | null>(null)
  const [editingColorsId, setEditingColorsId] = useState<string | null>(null)
  const rankRequestRef = useRef<string | null>(null)

  // ---------------------------------------------------------------------
  // Carga inicial
  // ---------------------------------------------------------------------

  const loadRecent = useCallback(() => {
    listDesignImports()
      .then(setRecent)
      .catch(() => {
        /* la lista de recientes es secundaria */
      })
  }, [])

  useEffect(() => {
    getDesignImportConfig()
      .then(setConfig)
      .catch(() => {
        /* el servidor valida igualmente */
      })
    loadRecent()
    listProducts()
      .then(setProducts)
      .catch(() => setError("No se pudieron cargar los productos."))
      .finally(() => setLoadingProducts(false))
  }, [loadRecent])

  const loadSeqRef = useRef(0)

  /** Carga el producto y sus compatibles; con `preset` restaura ajustes. */
  const loadProduct = useCallback(
    async (pid: string, preset?: LastDesignSettings) => {
      const seq = ++loadSeqRef.current
      setLoadingProduct(true)
      setError(null)
      try {
        const [data, links] = await Promise.all([
          getProduct(pid),
          getProductCompatibilities(pid).catch(
            () => [] as CompatibilityLink[]
          ),
        ])
        const colorIds = (data.colors ?? []).map((c) => c.id)
        let order = colorIds
        let active = new Set(colorIds)
        let mainId: string | null = null
        const restored: Record<string, TargetColorState> = {}
        const restoredProducts: Record<string, Product> = {}
        const restoredAreas: Record<string, string> = {}

        if (preset) {
          order = mergeColorOrder(preset.colorOrder, colorIds)
          active = new Set(
            preset.activeColorIds.filter((id) => colorIds.includes(id))
          )
          const areaIds = new Set((data.printAreas ?? []).map((a) => a.id))
          if (preset.mainAreaId && areaIds.has(preset.mainAreaId)) {
            mainId = preset.mainAreaId
          }
          const compatibleIds = new Set(links.map((l) => l.compatibleProductId))
          const ids = Object.keys(preset.targets).filter((id) =>
            compatibleIds.has(id)
          )
          const loaded = await Promise.all(
            ids.map((id) => getProduct(id).catch(() => null))
          )
          for (const target of loaded) {
            if (!target) continue
            const saved = preset.targets[target.id]
            const tColorIds = target.colors.map((c) => c.id)
            restoredProducts[target.id] = target
            restored[target.id] = {
              order: mergeColorOrder(saved?.order ?? [], tColorIds),
              active: (saved?.active ?? []).filter((id) =>
                tColorIds.includes(id)
              ),
            }
            const area = preset.targetAreas?.[target.id]
            if (
              area &&
              links.some(
                (l) =>
                  l.compatibleProductId === target.id &&
                  l.compatiblePrintAreaId === area
              )
            ) {
              restoredAreas[target.id] = area
            }
          }
        }

        if (seq !== loadSeqRef.current) return
        setProduct(data)
        setCompatLinks(links)
        setColorOrder(order)
        setActiveColorIds(active)
        setMainAreaId(mainId)
        setTargetState(restored)
        setTargetProducts(restoredProducts)
        setTargetAreas(restoredAreas)
        setTemplate(null)
        setObjectUuid(null)
        setPreviewUrl(null)
      } catch (err) {
        if (seq !== loadSeqRef.current) return
        if (preset) {
          setProductId("")
          setProduct(null)
          return
        }
        setError(
          err instanceof ApiError ? err.message : "No se pudo cargar el producto."
        )
      } finally {
        if (seq === loadSeqRef.current) setLoadingProduct(false)
      }
    },
    []
  )

  // Precarga los ajustes del último diseño generado.
  useEffect(() => {
    const last = readLastDesignSettings()
    if (!last) return
    setHasCopyright(last.hasCopyright)
    setProductId(last.productId)
    void loadProduct(last.productId, last)
  }, [loadProduct])

  // ---------------------------------------------------------------------
  // Carga actual (polling mientras el servidor trabaja)
  // ---------------------------------------------------------------------

  useEffect(() => {
    if (!importId) {
      setImp(null)
      return
    }
    let active = true
    setLoadingImport(true)
    getDesignImport(importId)
      .then((data) => active && setImp(data))
      .catch((err) => {
        if (!active) return
        setError(
          err instanceof ApiError ? err.message : "No se pudo cargar la carga."
        )
        setSearchParams({}, { replace: true })
      })
      .finally(() => active && setLoadingImport(false))
    return () => {
      active = false
    }
  }, [importId, setSearchParams])

  const working =
    imp?.status === "extracting" ||
    imp?.status === "generating" ||
    !!imp?.ranking
  useEffect(() => {
    if (!imp || !working) return
    const timer = setInterval(() => {
      getDesignImport(imp.id)
        .then(setImp)
        .catch(() => {
          /* reintenta en el siguiente ciclo */
        })
    }, 2000)
    return () => clearInterval(timer)
  }, [imp, working])

  // Aviso al cerrar la pestaña SOLO mientras se sube el zip.
  useEffect(() => {
    if (uploadProgress === null) return
    const handler = (e: BeforeUnloadEvent) => {
      e.preventDefault()
    }
    window.addEventListener("beforeunload", handler)
    return () => window.removeEventListener("beforeunload", handler)
  }, [uploadProgress])

  // ---------------------------------------------------------------------
  // Subida
  // ---------------------------------------------------------------------

  async function handleFile(file: File) {
    setError(null)
    let target = imp
    try {
      // Reanuda si es la misma carga a medio subir; si no, crea una nueva.
      if (
        !target ||
        target.status !== "uploading" ||
        target.fileName !== file.name ||
        target.fileSize !== file.size
      ) {
        target = await createDesignImport(file)
        setImp(target)
        setSearchParams({ id: target.id })
      }
      const controller = new AbortController()
      uploadAbortRef.current = controller
      setUploadProgress(0)
      await uploadDesignImportZip(
        target,
        file,
        setUploadProgress,
        controller.signal
      )
      const completed = await completeDesignImport(target.id)
      setImp(completed)
      loadRecent()
    } catch (err) {
      if ((err as Error).name === "AbortError") return
      setError(
        err instanceof ApiError
          ? err.message
          : "No se pudo subir el zip. Vuelve a elegirlo para reanudar."
      )
      if (target?.id) {
        getDesignImport(target.id).then(setImp).catch(() => undefined)
      }
    } finally {
      setUploadProgress(null)
      uploadAbortRef.current = null
    }
  }

  // ---------------------------------------------------------------------
  // Ajustes derivados
  // ---------------------------------------------------------------------

  const printAreas = useMemo(() => deriveDesignAreas(product), [product])
  const anchoredAreas = printAreas.filter((pa) => pa.id !== "legacy")
  const effectiveMainAreaId =
    printAreas.length === 1 ? printAreas[0].id : mainAreaId
  const mainGroup = printAreas.find((pa) => pa.id === effectiveMainAreaId)
  const mainObjects: DesignArea[] = mainGroup?.objects ?? []
  const mainObject =
    mainObjects.find((o) => o.smartObjectUuid === objectUuid) ??
    mainObjects[0] ??
    null

  // Productos compatibles con el área principal, con sus áreas posibles.
  const compatibleTargets = useMemo(() => {
    if (!effectiveMainAreaId || effectiveMainAreaId === "legacy") return []
    const map = new Map<
      string,
      { id: string; name: string; areas: { id: string; name: string }[] }
    >()
    for (const l of compatLinks) {
      if (l.printAreaId !== effectiveMainAreaId) continue
      const entry = map.get(l.compatibleProductId) ?? {
        id: l.compatibleProductId,
        name: l.compatibleProductName,
        areas: [],
      }
      if (!entry.areas.some((a) => a.id === l.compatiblePrintAreaId)) {
        entry.areas.push({
          id: l.compatiblePrintAreaId,
          name: l.compatibleAreaName,
        })
      }
      map.set(l.compatibleProductId, entry)
    }
    return [...map.values()]
  }, [compatLinks, effectiveMainAreaId])

  const chosenTargets = compatibleTargets.filter(
    (t) => t.id in targetState && targetProducts[t.id]
  )
  const areaOf = (t: (typeof compatibleTargets)[number]) =>
    t.areas.some((a) => a.id === targetAreas[t.id])
      ? targetAreas[t.id]
      : t.areas[0]?.id

  const colors = product?.colors ?? []
  const activeColorIdsOrdered = colorOrder.filter((id) =>
    activeColorIds.has(id)
  )

  const items = imp?.items ?? []
  const readyItems = items.filter((i) => i.status === "ready")
  const includedItems = readyItems.filter((i) => i.included)
  // Imagen de muestra para la plantilla: la primera incluida.
  const sample = includedItems[0] ?? readyItems[0] ?? null

  // Coloca (o reajusta) la muestra en la plantilla. Si ya había una caja, la
  // nueva muestra se ajusta dentro de ella; si no, ocupa el área completa.
  useEffect(() => {
    if (!sample?.imageUrl || !mainObject) return
    setTemplate((prev) => {
      if (
        prev &&
        prev.printAreaId === mainObject.smartObjectUuid &&
        prev.key === sample.id
      ) {
        return prev
      }
      const box =
        prev && prev.printAreaId === mainObject.smartObjectUuid
          ? { x: prev.xMm, y: prev.yMm, w: prev.widthMm, h: prev.heightMm }
          : { x: 0, y: 0, w: mainObject.widthPx || 100, h: mainObject.heightPx || 100 }
      return {
        key: sample.id,
        printAreaId: mainObject.smartObjectUuid,
        imageUrl: sample.imageUrl!,
        imagePublicId: sample.imagePublicId ?? undefined,
        rotation: prev?.rotation ?? 0,
        ...fitInBox(
          { width: sample.width ?? 1, height: sample.height ?? 1 },
          box
        ),
      }
    })
  }, [sample?.id, sample?.imageUrl, sample?.width, sample?.height, sample?.imagePublicId, mainObject])

  // Deselecciona la imagen al hacer clic fuera del lienzo.
  useEffect(() => {
    function onPointerDown(event: MouseEvent) {
      const target = event.target as HTMLElement | null
      if (target?.closest("[data-keep-selection]")) return
      setSelectedKey(null)
    }
    document.addEventListener("mousedown", onPointerDown)
    return () => document.removeEventListener("mousedown", onPointerDown)
  }, [])

  // Renders estimados: por imagen, mockups × colores de cada producto.
  const perImageRenders =
    mockupCount(
      product ?? undefined,
      effectiveMainAreaId === "legacy" ? null : effectiveMainAreaId
    ) *
      Math.max(1, activeColorIdsOrdered.length) +
    chosenTargets.reduce(
      (sum, t) =>
        sum +
        mockupCount(targetProducts[t.id], areaOf(t) ?? null) *
          Math.max(1, targetState[t.id].active.length),
      0
    )
  const designsPerImage = 1 + chosenTargets.length

  // Productos con sus colores habilitados (para los colores por imagen).
  const poolProducts: ColorPoolProduct[] = useMemo(() => {
    if (!product) return []
    return [
      {
        id: product.id,
        name: product.name,
        colors: product.colors ?? [],
        pool: activeColorIdsOrdered,
      },
      ...chosenTargets.map((t) => ({
        id: t.id,
        name: t.name,
        colors: targetProducts[t.id]?.colors ?? [],
        pool: targetState[t.id].order.filter((c) =>
          targetState[t.id].active.includes(c)
        ),
      })),
    ]
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [product, activeColorIds, colorOrder, targetState, targetProducts, compatibleTargets])

  // Pide ordenar los colores de cada imagen cuando cambian los productos
  // (base + compatibles). El servidor solo calcula lo que falte.
  const rankIdsKey = product
    ? [product.id, ...chosenTargets.map((t) => t.id)].sort().join(",")
    : ""
  useEffect(() => {
    if (!imp || imp.status !== "review" || !rankIdsKey) return
    if (readyItems.length === 0 || imp.ranking) return
    const current = [...imp.rankingProductIds].sort().join(",")
    const needed = current !== rankIdsKey || imp.counts.rankPending > 0
    // Un intento por combinación (evita bucles si algo falla en el servidor).
    const attempt = `${imp.id}|${rankIdsKey}|${readyItems.length}`
    if (!needed || rankRequestRef.current === attempt) return
    const timer = setTimeout(() => {
      rankRequestRef.current = attempt
      rankDesignImportColors(imp.id, rankIdsKey.split(","))
        .then(setImp)
        .catch(() => {
          /* sin ranking se usan los colores habilitados */
        })
    }, 600)
    return () => clearTimeout(timer)
  }, [imp, rankIdsKey, readyItems.length])

  /** Colores (en orden) que se generarán para una imagen y un producto. */
  function itemColors(item: DesignImportItem, p: ColorPoolProduct) {
    return effectiveColorIds(
      p.pool,
      item.colorRanking?.[p.id],
      item.colorOverrides?.[p.id]
    )
  }

  // ---------------------------------------------------------------------
  // Acciones de ajustes
  // ---------------------------------------------------------------------

  function handleProductChange(pid: string) {
    setProductId(pid)
    void loadProduct(pid)
  }

  async function toggleTarget(targetId: string) {
    if (targetId in targetState) {
      setTargetState((prev) => {
        const next = { ...prev }
        delete next[targetId]
        return next
      })
      return
    }
    setLoadingTarget(targetId)
    setError(null)
    try {
      const target = targetProducts[targetId] ?? (await getProduct(targetId))
      setTargetProducts((prev) => ({ ...prev, [targetId]: target }))
      setTargetState((prev) => ({
        ...prev,
        [targetId]: { order: target.colors.map((c) => c.id), active: [] },
      }))
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "No se pudo cargar el producto compatible."
      )
    } finally {
      setLoadingTarget(null)
    }
  }

  function toggleColor(colorId: string) {
    setActiveColorIds((prev) => {
      const next = new Set(prev)
      if (next.has(colorId)) next.delete(colorId)
      else next.add(colorId)
      return next
    })
  }

  function toggleTargetColor(targetId: string, colorId: string) {
    setTargetState((prev) => {
      const cur = prev[targetId]
      if (!cur) return prev
      const active = cur.active.includes(colorId)
        ? cur.active.filter((c) => c !== colorId)
        : [...cur.active, colorId]
      return { ...prev, [targetId]: { ...cur, active } }
    })
  }

  /** Marca o desmarca TODOS los colores de TODOS los productos. */
  function setAllColors(on: boolean) {
    setActiveColorIds(new Set(on ? colors.map((c) => c.id) : []))
    setTargetState((prev) => {
      const next: Record<string, TargetColorState> = {}
      for (const [id, state] of Object.entries(prev)) {
        next[id] = {
          ...state,
          active: on ? (targetProducts[id]?.colors ?? []).map((c) => c.id) : [],
        }
      }
      return next
    })
  }

  // ---------------------------------------------------------------------
  // Revisión de imágenes
  // ---------------------------------------------------------------------

  async function patchItems(
    changes: {
      id: string
      included?: boolean
      hasCopyright?: boolean | null
      colorOverrides?: Record<string, ColorOverride> | null
    }[]
  ) {
    if (!imp || changes.length === 0) return
    // Optimista: refleja el cambio ya y luego confirma con el servidor.
    const byId = new Map(changes.map((c) => [c.id, c]))
    setImp({
      ...imp,
      items: imp.items?.map((i) => {
        const c = byId.get(i.id)
        return c ? { ...i, ...c } : i
      }),
    })
    try {
      setImp(await updateDesignImportItems(imp.id, changes))
    } catch (err) {
      setError(
        err instanceof ApiError ? err.message : "No se pudo guardar el cambio."
      )
      getDesignImport(imp.id).then(setImp).catch(() => undefined)
    }
  }

  function setAllIncluded(included: boolean) {
    void patchItems(
      readyItems
        .filter((i) => i.included !== included)
        .map((i) => ({ id: i.id, included }))
    )
  }

  // ---------------------------------------------------------------------
  // Vista previa y generación
  // ---------------------------------------------------------------------

  async function handlePreview() {
    if (!productId || !template || !mainObject) return
    setPreviewing(true)
    setError(null)
    try {
      const result = await previewDesign({
        productId,
        printAreaId: template.printAreaId,
        placements: [
          {
            printAreaId: template.printAreaId,
            imageUrl: template.imageUrl,
            imagePublicId: template.imagePublicId,
            xMm: template.xMm,
            yMm: template.yMm,
            widthMm: template.widthMm,
            heightMm: template.heightMm,
            rotation: template.rotation,
            authorAreaWidthPx: mainObject.widthPx,
            authorAreaHeightPx: mainObject.heightPx,
            zIndex: 0,
          },
        ],
        colorId: activeColorIdsOrdered[0],
      })
      setPreviewUrl(result.imageUrl)
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "No se pudo generar la vista previa."
      )
    } finally {
      setPreviewing(false)
    }
  }

  async function handleStart() {
    if (!imp) return
    if (!productId || !product) return setError("Selecciona un producto.")
    if (hasCopyright === null) {
      return setError("Indica si los diseños tienen copyright.")
    }
    if (anchoredAreas.length > 0 && !mainGroup) {
      return setError("Selecciona el área de impresión principal.")
    }
    if (!template || !mainObject) {
      return setError("Coloca la imagen de muestra en el área principal.")
    }
    if (colors.length > 0 && activeColorIdsOrdered.length === 0) {
      return setError(`Elige al menos un color para ${product.name}.`)
    }
    for (const t of chosenTargets) {
      const hasColors = (targetProducts[t.id]?.colors ?? []).length > 0
      if (hasColors && targetState[t.id].active.length === 0) {
        return setError(`Elige al menos un color para ${t.name}.`)
      }
    }
    if (includedItems.length === 0) {
      return setError("Incluye al menos una imagen.")
    }
    if (imp.ranking) {
      return setError("Espera a que terminen de ordenarse los colores.")
    }

    setStarting(true)
    setError(null)
    try {
      const updated = await startDesignImport(imp.id, {
        productId,
        mainPrintAreaId:
          anchoredAreas.length > 0 ? (mainGroup?.id ?? undefined) : undefined,
        hasCopyright,
        colorIds: activeColorIdsOrdered,
        compatibleProducts: chosenTargets.map((t) => ({
          productId: t.id,
          printAreaId: areaOf(t),
          colorIds: targetState[t.id].order.filter((c) =>
            targetState[t.id].active.includes(c)
          ),
        })),
        template: {
          smartObjectUuid: mainObject.smartObjectUuid,
          xPx: template.xMm,
          yPx: template.yMm,
          widthPx: template.widthMm,
          heightPx: template.heightMm,
          rotation: template.rotation,
          areaWidthPx: mainObject.widthPx || 100,
          areaHeightPx: mainObject.heightPx || 100,
        },
      })
      saveLastDesignSettings({
        productId,
        hasCopyright,
        colorOrder,
        activeColorIds: activeColorIdsOrdered,
        mainAreaId: anchoredAreas.length > 0 ? (mainGroup?.id ?? null) : null,
        targets: Object.fromEntries(
          chosenTargets.map((t) => [t.id, targetState[t.id]])
        ),
        targetAreas: Object.fromEntries(
          chosenTargets
            .map((t) => [t.id, areaOf(t)] as const)
            .filter((e): e is readonly [string, string] => !!e[1])
        ),
      })
      setImp(updated)
      loadRecent()
    } catch (err) {
      setError(
        err instanceof ApiError
          ? err.message
          : "No se pudo iniciar la generación."
      )
    } finally {
      setStarting(false)
    }
  }

  async function runAction(name: string, fn: () => Promise<void>) {
    setBusyAction(name)
    setError(null)
    try {
      await fn()
    } catch (err) {
      setError(err instanceof ApiError ? err.message : "No se pudo completar.")
    } finally {
      setBusyAction(null)
    }
  }

  const handleRetry = () =>
    runAction("retry", async () => {
      if (!imp) return
      setImp(await retryDesignImport(imp.id))
    })

  const handleDelete = (target: DesignImport) =>
    runAction(`delete:${target.id}`, async () => {
      if (
        !window.confirm(
          `¿Eliminar la carga "${target.fileName}"? Los diseños ya creados no se borran.`
        )
      ) {
        return
      }
      await deleteDesignImport(target.id)
      if (imp?.id === target.id) setSearchParams({})
      loadRecent()
    })

  // ---------------------------------------------------------------------
  // Render
  // ---------------------------------------------------------------------

  const editable = imp?.status === "review"
  const showSettings =
    !!imp && (imp.status === "extracting" || imp.status === "review")
  const counts = imp?.counts

  return (
    <div className="flex min-h-0 flex-1 flex-col gap-6 overflow-y-auto p-6">
      <AppHeader
        title="Carga masiva"
        description="Sube un zip con imágenes y crea un diseño por cada una con los mismos ajustes."
        leading={
          <Link
            to="/designs"
            aria-label="Volver a diseños"
            className="flex size-10 items-center justify-center rounded-full border bg-white text-neutral-600 hover:text-neutral-900"
          >
            <ArrowLeft className="size-4" />
          </Link>
        }
        actions={
          editable ? (
            <Button
              onClick={handleStart}
              disabled={starting || includedItems.length === 0 || !!imp?.ranking}
            >
              {starting || imp?.ranking ? (
                <Loader2 className="size-4 animate-spin" />
              ) : (
                <Sparkles className="size-4" />
              )}
              {imp?.ranking
                ? "Ordenando colores…"
                : `Generar ${includedItems.length} ${
                    includedItems.length === 1 ? "imagen" : "imágenes"
                  }`}
            </Button>
          ) : undefined
        }
      />

      {error && (
        <div
          role="alert"
          className="border-destructive/50 bg-destructive/10 text-destructive rounded-md border px-4 py-3 text-sm"
        >
          {error}
        </div>
      )}

      {/* Sin carga abierta: subir un zip + cargas recientes */}
      {!importId && (
        <>
          <ZipDropzone
            config={config}
            onFile={(file) => void handleFile(file)}
            onError={setError}
          />
          {recent.length > 0 && (
            <section className="flex flex-col gap-2">
              <h2 className="text-sm font-semibold text-neutral-900">
                Cargas recientes
              </h2>
              <div className="divide-y rounded-2xl border bg-white">
                {recent.map((r) => (
                  <div
                    key={r.id}
                    className="flex items-center justify-between gap-3 px-4 py-3"
                  >
                    <button
                      type="button"
                      className="min-w-0 flex-1 text-left"
                      onClick={() => setSearchParams({ id: r.id })}
                    >
                      <p className="truncate text-sm font-medium text-neutral-900">
                        {r.fileName}
                      </p>
                      <p className="text-xs text-neutral-500">
                        {STATUS_LABEL[r.status]} ·{" "}
                        {new Date(r.createdAt).toLocaleString()} ·{" "}
                        {r.counts.total} imágenes
                        {r.counts.done > 0 && ` · ${r.counts.done} creadas`}
                        {r.counts.failed > 0 && ` · ${r.counts.failed} fallidas`}
                      </p>
                    </button>
                    {r.status !== "extracting" && r.status !== "generating" && (
                      <Button
                        variant="ghost"
                        size="icon"
                        aria-label={`Eliminar carga ${r.fileName}`}
                        disabled={busyAction === `delete:${r.id}`}
                        onClick={() => void handleDelete(r)}
                      >
                        <Trash2 className="size-4" />
                      </Button>
                    )}
                  </div>
                ))}
              </div>
            </section>
          )}
        </>
      )}

      {importId && loadingImport && !imp && (
        <div className="flex flex-1 items-center justify-center">
          <Loader2 className="size-6 animate-spin text-neutral-400" />
        </div>
      )}

      {imp && (
        <section className="flex flex-col gap-3 rounded-2xl border bg-white p-4">
          <div className="flex flex-wrap items-center justify-between gap-3">
            <div className="min-w-0">
              <p className="truncate text-sm font-semibold text-neutral-900">
                {imp.fileName}
              </p>
              <p className="text-xs text-neutral-500">
                {formatBytes(imp.fileSize)} · {STATUS_LABEL[imp.status]}
                {counts && counts.total > 0 && ` · ${counts.total} imágenes`}
                {counts && counts.duplicates > 0 &&
                  ` · ${counts.duplicates} repetidas`}
                {counts && counts.error > 0 && ` · ${counts.error} con error`}
                {imp.ignoredFiles.length > 0 &&
                  ` · ${imp.ignoredFiles.length} archivos ignorados (no son imágenes)`}
              </p>
            </div>
            <div className="flex items-center gap-2">
              {((imp.status === "review" && (counts?.error ?? 0) > 0) ||
                (imp.status === "completed" && (counts?.failed ?? 0) > 0) ||
                imp.status === "failed") && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyAction === "retry"}
                  onClick={() => void handleRetry()}
                >
                  <RotateCcw className="size-4" />
                  Reintentar fallidas
                </Button>
              )}
              {imp.status !== "extracting" && imp.status !== "generating" && (
                <Button
                  variant="outline"
                  size="sm"
                  disabled={busyAction === `delete:${imp.id}`}
                  onClick={() => void handleDelete(imp)}
                >
                  <Trash2 className="size-4" />
                  Eliminar carga
                </Button>
              )}
              <Button
                variant="ghost"
                size="sm"
                onClick={() => setSearchParams({})}
              >
                Otra carga
              </Button>
            </div>
          </div>

          {imp.status === "uploading" && uploadProgress !== null && (
            <div className="flex flex-col gap-1.5">
              <ProgressBar value={uploadProgress} />
              <p className="text-xs text-neutral-500">
                Subiendo el zip… {Math.round(uploadProgress * 100)} %. No
                cierres la pestaña hasta que termine la subida.
              </p>
            </div>
          )}
          {imp.status === "uploading" && uploadProgress === null && (
            <ZipDropzone
              config={config}
              title={`La subida quedó a medias (${imp.receivedChunks.length} de ${imp.totalChunks} partes). Elige de nuevo "${imp.fileName}" para reanudarla`}
              onFile={(file) => void handleFile(file)}
              onError={setError}
            />
          )}
          {imp.status === "extracting" && counts && (
            <div className="flex flex-col gap-1.5">
              <ProgressBar
                value={
                  counts.total ? (counts.total - counts.pending) / counts.total : 0
                }
              />
              <p className="text-xs text-neutral-500">
                Procesando imágenes en el servidor
                {counts.total > 0 &&
                  ` (${counts.total - counts.pending} de ${counts.total})`}
                . Puedes cerrar la pestaña y volver desde Carga masiva.
              </p>
            </div>
          )}
          {imp.status === "generating" && counts && (
            <div className="flex flex-col gap-1.5">
              <ProgressBar
                value={
                  counts.done + counts.failed + counts.queued > 0
                    ? (counts.done + counts.failed) /
                      (counts.done + counts.failed + counts.queued)
                    : 0
                }
              />
              <p className="text-xs text-neutral-500">
                Creando diseños: {counts.done} de{" "}
                {counts.done + counts.failed + counts.queued}
                {counts.failed > 0 && ` · ${counts.failed} fallidos`}. Puedes
                cerrar la pestaña; los renders siguen en segundo plano.
              </p>
            </div>
          )}
          {imp.status === "completed" && counts && (
            <div className="flex flex-wrap items-center justify-between gap-3">
              <p className="flex items-center gap-1.5 text-sm text-neutral-700">
                <CheckCircle2 className="size-4 text-emerald-600" />
                {counts.done} {counts.done === 1 ? "imagen" : "imágenes"} con
                diseño creado
                {counts.failed > 0 && ` · ${counts.failed} fallidas`}. Los
                renders se terminan de generar en segundo plano.
              </p>
              <Button size="sm" onClick={() => navigate("/designs")}>
                Ver diseños
              </Button>
            </div>
          )}
          {imp.status === "failed" && imp.errorMessage && (
            <p className="text-destructive text-sm">{imp.errorMessage}</p>
          )}
          {imp.ignoredFiles.length > 0 && (
            <details className="text-xs text-neutral-500">
              <summary className="cursor-pointer">Ver archivos ignorados</summary>
              <ul className="mt-1 list-inside list-disc">
                {imp.ignoredFiles.slice(0, 50).map((f) => (
                  <li key={f}>{f}</li>
                ))}
              </ul>
            </details>
          )}
        </section>
      )}

      {/* Ajustes: producto, copyright, área principal, compatibles, colores */}
      {showSettings && (
        <div className="flex flex-col gap-6 lg:flex-row">
          <aside className="flex w-full shrink-0 flex-col gap-4 lg:w-[340px]">
            <section className="flex flex-col gap-4 rounded-2xl border bg-white p-4">
              <div className="grid gap-2">
                <Label htmlFor="bulk-product">Producto</Label>
                <Combobox
                  id="bulk-product"
                  options={products.map((p) => ({ value: p.id, label: p.name }))}
                  value={productId}
                  onChange={handleProductChange}
                  disabled={loadingProducts}
                  placeholder={
                    loadingProducts ? "Cargando…" : "Busca y selecciona un producto"
                  }
                  emptyText="No se encontraron productos."
                />
              </div>

              <div className="grid gap-2">
                <Label id="bulk-copyright-label">¿Los diseños tienen copyright?</Label>
                <div
                  role="radiogroup"
                  aria-labelledby="bulk-copyright-label"
                  className="flex gap-2"
                >
                  {[
                    { value: false, label: "No tiene copyright" },
                    { value: true, label: "Sí tiene copyright" },
                  ].map((option) => (
                    <Button
                      key={String(option.value)}
                      type="button"
                      role="radio"
                      aria-checked={hasCopyright === option.value}
                      variant={hasCopyright === option.value ? "default" : "outline"}
                      size="sm"
                      onClick={() => setHasCopyright(option.value)}
                    >
                      {option.label}
                    </Button>
                  ))}
                </div>
                <p className="text-xs text-neutral-500">
                  Se aplica a todas; puedes cambiarlo por imagen en la revisión.
                </p>
              </div>

              {product && anchoredAreas.length > 1 && (
                <div className="grid gap-2">
                  <Label htmlFor="bulk-main-area">Área principal</Label>
                  <Select
                    value={mainAreaId ?? undefined}
                    onValueChange={(v) => {
                      setMainAreaId(v)
                      setObjectUuid(null)
                    }}
                  >
                    <SelectTrigger id="bulk-main-area" className="w-full">
                      <SelectValue placeholder="Elige el área donde va la imagen" />
                    </SelectTrigger>
                    <SelectContent>
                      {anchoredAreas.map((pa) => (
                        <SelectItem key={pa.id} value={pa.id}>
                          {pa.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {product && mainObjects.length > 1 && (
                <div className="grid gap-2">
                  <Label htmlFor="bulk-object">Objeto de diseño</Label>
                  <Select
                    value={mainObject?.smartObjectUuid}
                    onValueChange={(v) => setObjectUuid(v)}
                  >
                    <SelectTrigger id="bulk-object" className="w-full">
                      <SelectValue />
                    </SelectTrigger>
                    <SelectContent>
                      {mainObjects.map((o) => (
                        <SelectItem key={o.smartObjectUuid} value={o.smartObjectUuid}>
                          {o.name}
                        </SelectItem>
                      ))}
                    </SelectContent>
                  </Select>
                </div>
              )}

              {product && compatibleTargets.length > 0 && (
                <div className="grid gap-2">
                  <Label id="bulk-compat-label">Crear también para</Label>
                  <div
                    role="group"
                    aria-labelledby="bulk-compat-label"
                    className="flex flex-wrap gap-2"
                  >
                    {compatibleTargets.map((t) => {
                      const on = t.id in targetState
                      return (
                        <Button
                          key={t.id}
                          type="button"
                          size="sm"
                          variant={on ? "default" : "outline"}
                          aria-pressed={on}
                          disabled={loadingTarget === t.id}
                          onClick={() => void toggleTarget(t.id)}
                        >
                          {loadingTarget === t.id && (
                            <Loader2 className="size-4 animate-spin" />
                          )}
                          {t.name}
                        </Button>
                      )
                    })}
                  </div>
                </div>
              )}
            </section>

            {loadingProduct && (
              <div className="flex justify-center py-6">
                <Loader2 className="size-5 animate-spin text-neutral-400" />
              </div>
            )}

            {product && !loadingProduct && (
              <>
                <div className="flex gap-2">
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => setAllColors(true)}
                  >
                    Todos los colores
                  </Button>
                  <Button
                    variant="outline"
                    size="sm"
                    className="flex-1"
                    onClick={() => setAllColors(false)}
                  >
                    Ningún color
                  </Button>
                </div>

                <section className="rounded-2xl border bg-white p-4">
                  <h2 className="mb-1 text-sm font-semibold text-neutral-900">
                    Colores · {product.name}
                  </h2>
                  {colors.length === 0 ? (
                    <p className="text-xs text-neutral-500">
                      Este producto no tiene colores; se generará un render sin color.
                    </p>
                  ) : (
                    <>
                      <p className="mb-3 text-xs text-neutral-500">
                        Actívalos y arrástralos para ordenarlos.
                      </p>
                      <ColorOrderList
                        colors={colors}
                        order={colorOrder}
                        isActive={(id) => activeColorIds.has(id)}
                        onReorder={setColorOrder}
                        onToggle={toggleColor}
                      />
                    </>
                  )}
                </section>

                {chosenTargets.map((t) => {
                  const tProduct = targetProducts[t.id]
                  const state = targetState[t.id]
                  return (
                    <section key={t.id} className="flex flex-col gap-3 rounded-2xl border bg-white p-4">
                      <h2 className="text-sm font-semibold text-neutral-900">
                        {t.name}
                      </h2>
                      <div className="grid gap-1.5">
                        <Label htmlFor={`bulk-area-${t.id}`} className="text-xs">
                          Área donde va la imagen
                        </Label>
                        <Select
                          value={areaOf(t)}
                          onValueChange={(v) =>
                            setTargetAreas((prev) => ({ ...prev, [t.id]: v }))
                          }
                          disabled={t.areas.length <= 1}
                        >
                          <SelectTrigger id={`bulk-area-${t.id}`} className="w-full" size="sm">
                            <SelectValue />
                          </SelectTrigger>
                          <SelectContent>
                            {t.areas.map((a) => (
                              <SelectItem key={a.id} value={a.id}>
                                {a.name}
                              </SelectItem>
                            ))}
                          </SelectContent>
                        </Select>
                      </div>
                      {tProduct.colors.length === 0 ? (
                        <p className="text-xs text-neutral-500">
                          Sin colores; se generará un render sin color.
                        </p>
                      ) : (
                        <ColorOrderList
                          colors={tProduct.colors}
                          order={state.order}
                          isActive={(id) => state.active.includes(id)}
                          onReorder={(order) =>
                            setTargetState((prev) =>
                              prev[t.id]
                                ? { ...prev, [t.id]: { ...prev[t.id], order } }
                                : prev
                            )
                          }
                          onToggle={(id) => toggleTargetColor(t.id, id)}
                        />
                      )}
                    </section>
                  )
                })}
              </>
            )}
          </aside>

          {/* Plantilla de colocación */}
          <div className="flex min-w-0 flex-1 flex-col gap-4">
            <section className="flex flex-col gap-3 rounded-2xl border bg-neutral-50 p-4">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div>
                  <h2 className="text-base font-semibold text-neutral-900">
                    Colocación
                    {mainGroup && (
                      <span className="font-normal text-neutral-500"> · {mainGroup.name}</span>
                    )}
                  </h2>
                  <p className="text-xs text-neutral-500">
                    Ajusta la imagen de muestra. Cada imagen del zip se colocará
                    dentro de este mismo recuadro, centrada y sin deformarse.
                  </p>
                </div>
                {template && (
                  <Button
                    data-keep-selection
                    variant="outline"
                    size="sm"
                    disabled={previewing}
                    onClick={() => void handlePreview()}
                  >
                    {previewing ? (
                      <Loader2 className="size-4 animate-spin" />
                    ) : (
                      <Eye className="size-4" />
                    )}
                    Vista previa
                  </Button>
                )}
              </div>
              {!product ? (
                <p className="py-10 text-center text-sm text-neutral-400">
                  Selecciona un producto.
                </p>
              ) : printAreas.length === 0 ? (
                <p className="py-10 text-center text-sm text-neutral-500">
                  El producto no tiene sesiones con mockups de diseño ("dise").
                </p>
              ) : !mainObject ? (
                <p className="py-10 text-center text-sm text-neutral-500">
                  Elige el área principal.
                </p>
              ) : !template ? (
                <p className="py-10 text-center text-sm text-neutral-400">
                  {imp?.status === "extracting"
                    ? "Esperando la primera imagen del zip…"
                    : "No hay imágenes listas para colocar."}
                </p>
              ) : (
                <div className="flex flex-wrap items-start gap-6" data-keep-selection>
                  <AreaCanvas
                    area={mainObject}
                    placements={[template]}
                    selectedKey={selectedKey}
                    onSelect={setSelectedKey}
                    onChange={(_, patch) =>
                      setTemplate((prev) => (prev ? { ...prev, ...patch } : prev))
                    }
                    onReplaceAreaPlacements={(next) =>
                      setTemplate(next[0] ?? null)
                    }
                  />
                  {previewUrl && (
                    <img
                      src={previewUrl}
                      alt="Vista previa del render"
                      className="w-64 rounded-xl border bg-white"
                    />
                  )}
                </div>
              )}
              {product && editable && includedItems.length > 0 && (
                <p className="text-xs text-neutral-600">
                  Se crearán {includedItems.length * designsPerImage} diseños (
                  {designsPerImage} por imagen) y hasta{" "}
                  {includedItems.length * perImageRenders} renders. Cada
                  imagen usa sus colores recomendados: los de poco contraste
                  no se renderizan.
                </p>
              )}
            </section>
          </div>
        </div>
      )}

      {/* Imágenes del zip */}
      {imp && items.length > 0 && (
        <section className="flex flex-col gap-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-semibold text-neutral-900">
              Imágenes
              {editable && (
                <span className="font-normal text-neutral-500">
                  {" "}
                  · {includedItems.length} de {readyItems.length} incluidas
                </span>
              )}
            </h2>
            {editable && (
              <div className="flex gap-2">
                <Button variant="outline" size="sm" onClick={() => setAllIncluded(true)}>
                  Incluir todas
                </Button>
                <Button variant="outline" size="sm" onClick={() => setAllIncluded(false)}>
                  Excluir todas
                </Button>
              </div>
            )}
          </div>
          <ImportItemsGrid
            items={items}
            editable={editable}
            defaultCopyright={editable ? hasCopyright : (imp.settings?.hasCopyright ?? null)}
            onToggleIncluded={(item: DesignImportItem, included) =>
              void patchItems([{ id: item.id, included }])
            }
            onCopyrightChange={(item: DesignImportItem, value) =>
              void patchItems([{ id: item.id, hasCopyright: value }])
            }
            extra={
              editable && poolProducts.length > 0
                ? (item) =>
                    item.status === "ready" && item.included ? (
                      <div className="flex flex-col gap-1">
                        {poolProducts.map((p) => {
                          const ids = itemColors(item, p)
                          const byId = new Map(p.colors.map((c) => [c.id, c]))
                          const ranked = !!item.colorRanking?.[p.id]
                          return (
                            <div key={p.id} className="flex items-center gap-1" title={p.name}>
                              {poolProducts.length > 1 && (
                                <span className="w-12 shrink-0 truncate text-[10px] text-neutral-400">
                                  {p.name}
                                </span>
                              )}
                              <div className="flex min-w-0 flex-wrap gap-0.5">
                                {ids.slice(0, 8).map((id, index) => (
                                  <span
                                    key={id}
                                    title={`${index + 1}. ${byId.get(id)?.name ?? ""}`}
                                    className={
                                      "rounded-full border border-black/10 " +
                                      (index === 0 ? "size-4 ring-1 ring-neutral-900 ring-offset-1" : "size-3")
                                    }
                                    style={{ backgroundColor: byId.get(id)?.hex }}
                                  />
                                ))}
                                {ids.length > 8 && (
                                  <span className="text-[10px] text-neutral-500">+{ids.length - 8}</span>
                                )}
                                {!ranked && imp?.ranking && (
                                  <Loader2 className="size-3 animate-spin text-neutral-400" />
                                )}
                              </div>
                            </div>
                          )
                        })}
                        <button
                          type="button"
                          className="self-start text-[11px] text-neutral-600 underline"
                          onClick={() => setEditingColorsId(item.id)}
                        >
                          {item.colorOverrides ? "Colores (editados)" : "Editar colores"}
                        </button>
                      </div>
                    ) : null
                : undefined
            }
          />
        </section>
      )}

      <ItemColorsDialog
        item={items.find((i) => i.id === editingColorsId) ?? null}
        products={poolProducts}
        onClose={() => setEditingColorsId(null)}
        onSave={(overrides) => {
          if (editingColorsId) {
            void patchItems([{ id: editingColorsId, colorOverrides: overrides }])
          }
          setEditingColorsId(null)
        }}
      />
    </div>
  )
}
