/**
 * Ajustes del último diseño generado (todo salvo las imágenes). Se guardan
 * en localStorage al generar (diseño nuevo o carga masiva) y se precargan
 * al abrir cualquiera de las dos pantallas.
 */
const LAST_DESIGN_SETTINGS_KEY = "designs:last-settings"

export type TargetColorState = { order: string[]; active: string[] }

export interface LastDesignSettings {
  productId: string
  hasCopyright: boolean
  colorOrder: string[]
  activeColorIds: string[]
  mainAreaId: string | null
  targets: Record<string, TargetColorState>
  /** Área elegida de cada producto compatible (carga masiva). */
  targetAreas?: Record<string, string>
}

export function readLastDesignSettings(): LastDesignSettings | null {
  try {
    const raw = localStorage.getItem(LAST_DESIGN_SETTINGS_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<LastDesignSettings>
    if (typeof value?.productId !== "string" || !value.productId) return null
    return {
      productId: value.productId,
      hasCopyright: value.hasCopyright === true,
      colorOrder: Array.isArray(value.colorOrder) ? value.colorOrder : [],
      activeColorIds: Array.isArray(value.activeColorIds)
        ? value.activeColorIds
        : [],
      mainAreaId:
        typeof value.mainAreaId === "string" ? value.mainAreaId : null,
      targets:
        value.targets && typeof value.targets === "object"
          ? value.targets
          : {},
      targetAreas:
        value.targetAreas && typeof value.targetAreas === "object"
          ? value.targetAreas
          : {},
    }
  } catch {
    return null
  }
}

export function saveLastDesignSettings(settings: LastDesignSettings) {
  try {
    // Conserva las áreas elegidas si esta pantalla no las maneja.
    const previous = readLastDesignSettings()
    localStorage.setItem(
      LAST_DESIGN_SETTINGS_KEY,
      JSON.stringify({
        ...settings,
        targetAreas: settings.targetAreas ?? previous?.targetAreas ?? {},
      })
    )
  } catch {
    /* best-effort: si no hay almacenamiento, simplemente no se precarga */
  }
}

/**
 * Aplica un orden guardado a los colores actuales: conserva el orden de los
 * que siguen existiendo y añade al final los colores nuevos.
 */
export function mergeColorOrder(saved: string[], current: string[]): string[] {
  const currentSet = new Set(current)
  const kept = saved.filter((id) => currentSet.has(id))
  const keptSet = new Set(kept)
  return [...kept, ...current.filter((id) => !keptSet.has(id))]
}
