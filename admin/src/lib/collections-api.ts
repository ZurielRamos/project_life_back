// Colecciones temáticas de diseños (asignadas por IA o a mano).
import { apiFetch } from "@/lib/api"
import type { Collection } from "@/types/api"

export function listCollections(): Promise<{
  items: Collection[]
  /** Diseños listos que aún no tienen colección. */
  withoutCollection: number
}> {
  return apiFetch("/collections")
}

/** Renombra; si ya existe otra con ese nombre, las fusiona. */
export function renameCollection(id: string, name: string): Promise<Collection> {
  return apiFetch<Collection>(`/collections/${id}`, {
    method: "PATCH",
    body: { name },
  })
}

export function deleteCollection(id: string): Promise<void> {
  return apiFetch<void>(`/collections/${id}`, { method: "DELETE" })
}

/** Asigna colecciones con IA a los diseños sin colección (en segundo plano). */
export function autoAssignCollections(): Promise<{ queued: boolean }> {
  return apiFetch("/collections/auto-assign", { method: "POST" })
}
