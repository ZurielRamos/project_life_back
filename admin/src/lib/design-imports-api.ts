// Llamadas a la carga masiva de diseños (zip procesado en el servidor).
import { ApiError, apiFetch, getToken, notifyUnauthorized } from "@/lib/api"
import type {
  ColorOverride,
  DesignImport,
  DesignImportConfig,
  StartDesignImportPayload,
} from "@/types/api"

const API_URL = import.meta.env.VITE_API_URL ?? "/api"

export function getDesignImportConfig(): Promise<DesignImportConfig> {
  return apiFetch<DesignImportConfig>("/design-imports/config")
}

export function listDesignImports(): Promise<DesignImport[]> {
  return apiFetch<DesignImport[]>("/design-imports")
}

export function getDesignImport(id: string): Promise<DesignImport> {
  return apiFetch<DesignImport>(`/design-imports/${id}`)
}

export function createDesignImport(file: File): Promise<DesignImport> {
  return apiFetch<DesignImport>("/design-imports", {
    method: "POST",
    body: { fileName: file.name, fileSize: file.size },
  })
}

export function completeDesignImport(id: string): Promise<DesignImport> {
  return apiFetch<DesignImport>(`/design-imports/${id}/complete`, {
    method: "POST",
  })
}

export function updateDesignImportItems(
  id: string,
  items: {
    id: string
    included?: boolean
    hasCopyright?: boolean | null
    colorOverrides?: Record<string, ColorOverride> | null
  }[]
): Promise<DesignImport> {
  return apiFetch<DesignImport>(`/design-imports/${id}/items`, {
    method: "PATCH",
    body: { items },
  })
}

/** Ordena (en segundo plano) los colores de cada imagen para estos productos. */
export function rankDesignImportColors(
  id: string,
  productIds: string[]
): Promise<DesignImport> {
  return apiFetch<DesignImport>(`/design-imports/${id}/rank-colors`, {
    method: "POST",
    body: { productIds },
  })
}

export function startDesignImport(
  id: string,
  body: StartDesignImportPayload
): Promise<DesignImport> {
  return apiFetch<DesignImport>(`/design-imports/${id}/start`, {
    method: "POST",
    body,
  })
}

export function retryDesignImport(id: string): Promise<DesignImport> {
  return apiFetch<DesignImport>(`/design-imports/${id}/retry`, {
    method: "POST",
  })
}

export function deleteDesignImport(id: string): Promise<void> {
  return apiFetch<void>(`/design-imports/${id}`, { method: "DELETE" })
}

/** Sube una parte binaria del zip. */
async function putChunk(id: string, index: number, blob: Blob): Promise<void> {
  const token = getToken()
  const res = await fetch(`${API_URL}/design-imports/${id}/chunks/${index}`, {
    method: "PUT",
    headers: {
      "Content-Type": "application/octet-stream",
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: blob,
  })
  if (res.status === 401 && token) notifyUnauthorized()
  if (!res.ok) {
    let message = `Error ${res.status} al subir la parte ${index + 1}`
    try {
      const data = (await res.json()) as { message?: string | string[] }
      if (data.message) {
        message = Array.isArray(data.message)
          ? data.message.join(", ")
          : data.message
      }
    } catch {
      /* respuesta sin JSON */
    }
    throw new ApiError(message, res.status, null)
  }
}

const wait = (ms: number) => new Promise((r) => setTimeout(r, ms))

/**
 * Sube el zip por partes (secuencial, 3 reintentos por parte). Se salta
 * las partes que el servidor ya tiene, así que sirve para reanudar.
 * `onProgress` recibe la fracción subida (0..1).
 */
export async function uploadDesignImportZip(
  imp: DesignImport,
  file: File,
  onProgress: (fraction: number) => void,
  signal?: AbortSignal
): Promise<void> {
  const done = new Set(imp.receivedChunks)
  let uploaded = done.size
  onProgress(uploaded / imp.totalChunks)
  for (let index = 0; index < imp.totalChunks; index++) {
    if (done.has(index)) continue
    if (signal?.aborted) throw new DOMException("Cancelado", "AbortError")
    const start = index * imp.chunkSize
    const blob = file.slice(start, Math.min(start + imp.chunkSize, file.size))
    for (let attempt = 1; ; attempt++) {
      try {
        await putChunk(imp.id, index, blob)
        break
      } catch (err) {
        // Errores de validación (4xx) no se arreglan reintentando.
        const status = err instanceof ApiError ? err.status : 0
        if (attempt >= 3 || (status >= 400 && status < 500)) throw err
        await wait(1000 * attempt)
      }
    }
    uploaded += 1
    onProgress(uploaded / imp.totalChunks)
  }
}

/** Miniatura de Cloudinary (redimensionada en su CDN). */
export function cloudinaryThumb(url: string, width = 320): string {
  return url.includes("/upload/")
    ? url.replace("/upload/", `/upload/w_${width},c_limit,f_auto,q_auto/`)
    : url
}
