import type {
  DesignArea,
  DesignPrintArea,
  PhotoSession,
  Product,
} from "@/types/api"

/**
 * Deriva las áreas de diseño desde los smart objects "dise" del primer
 * mockup de la primera sesión del producto. Cada área = un smart object,
 * con su nombre y su tamaño en px de la plantilla (B1).
 */
export function deriveDesignAreas(product: Product | null): DesignPrintArea[] {
  if (!product) return []
  const sessions = [...(product.photoSessions ?? [])]
    .filter((s) => (s.mockups ?? []).length > 0)
    .sort(
      (a, b) =>
        new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime()
    )

  const objectsOf = (session: PhotoSession): DesignArea[] => {
    const firstMockup = [...(session.mockups ?? [])].sort(
      (a, b) => a.position - b.position
    )[0]
    return (firstMockup?.smartObjects ?? [])
      .filter((so) => (so.name ?? "").toLowerCase().startsWith("dise"))
      .map((so) => ({
        smartObjectUuid: so.uuid,
        // El nombre del smart object suele venir como "diseo"; se muestra
        // como "Diseño" en la UI (reemplazo global, case-insensitive).
        name: (so.name ?? "Diseño").replace(/diseo/gi, "Diseño"),
        widthPx: so.size?.width ?? 100,
        heightPx: so.size?.height ?? 100,
      }))
  }

  // Una entrada por área de impresión: su primera sesión anclada con mockups.
  const areas = [...(product.printAreas ?? [])].sort(
    (a, b) => a.position - b.position
  )
  const groups: DesignPrintArea[] = []
  for (const area of areas) {
    const session = sessions.find((s) => s.printAreaId === area.id)
    if (!session) continue
    const objects = objectsOf(session)
    if (objects.length > 0) {
      groups.push({ id: area.id, name: area.name, objects })
    }
  }
  if (groups.length > 0) return groups

  // Productos antiguos sin sesiones ancladas: una sola área con la primera
  // sesión (igual que el backend).
  if (sessions[0]) {
    const objects = objectsOf(sessions[0])
    if (objects.length > 0) {
      return [{ id: "legacy", name: "Área de diseño", objects }]
    }
  }
  return []
}
