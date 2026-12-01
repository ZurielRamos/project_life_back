import { useRef, useState } from "react"
import { FileArchive } from "lucide-react"

import type { DesignImportConfig } from "@/types/api"

export function formatBytes(bytes: number): string {
  if (bytes >= 1024 * 1024 * 1024) {
    return `${(bytes / 1024 / 1024 / 1024).toFixed(1)} GB`
  }
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / 1024 / 1024)} MB`
  return `${Math.max(1, Math.round(bytes / 1024))} KB`
}

/**
 * Zona para soltar o elegir el zip. Valida extensión y peso antes de
 * devolverlo (el servidor vuelve a validar).
 */
export function ZipDropzone({
  config,
  disabled,
  title = "Arrastra aquí el zip con las imágenes",
  onFile,
  onError,
}: {
  config: DesignImportConfig | null
  disabled?: boolean
  title?: string
  onFile: (file: File) => void
  onError: (message: string) => void
}) {
  const inputRef = useRef<HTMLInputElement>(null)
  const [dragging, setDragging] = useState(false)

  function accept(file: File | undefined) {
    if (!file) return
    if (!/\.zip$/i.test(file.name)) {
      onError("El archivo debe ser un .zip")
      return
    }
    if (config && file.size > config.maxZipBytes) {
      onError(
        `El zip pesa ${formatBytes(file.size)}; el máximo es ${formatBytes(
          config.maxZipBytes
        )}.`
      )
      return
    }
    onFile(file)
  }

  return (
    <div
      role="button"
      tabIndex={disabled ? -1 : 0}
      aria-disabled={disabled}
      onClick={() => !disabled && inputRef.current?.click()}
      onKeyDown={(e) => {
        if (!disabled && (e.key === "Enter" || e.key === " ")) {
          e.preventDefault()
          inputRef.current?.click()
        }
      }}
      onDragOver={(e) => {
        e.preventDefault()
        if (!disabled) setDragging(true)
      }}
      onDragLeave={() => setDragging(false)}
      onDrop={(e) => {
        e.preventDefault()
        setDragging(false)
        if (!disabled) accept(e.dataTransfer.files?.[0])
      }}
      className={
        "flex cursor-pointer flex-col items-center justify-center gap-2 rounded-2xl border border-dashed p-8 text-center transition-colors " +
        (disabled
          ? "cursor-not-allowed opacity-60"
          : dragging
            ? "border-neutral-900 bg-neutral-50"
            : "hover:border-neutral-400 hover:bg-neutral-50")
      }
    >
      <input
        ref={inputRef}
        type="file"
        accept=".zip,application/zip"
        className="hidden"
        onChange={(e) => {
          accept(e.target.files?.[0])
          e.target.value = ""
        }}
      />
      <FileArchive className="size-8 text-neutral-400" />
      <p className="text-sm font-medium text-neutral-800">{title}</p>
      <p className="text-xs text-neutral-500">
        o haz clic para elegirlo
        {config && (
          <>
            {" "}
            · hasta {config.maxImages} imágenes ·{" "}
            {formatBytes(config.maxFileBytes)} por imagen ·{" "}
            {formatBytes(config.maxZipBytes)} el zip
          </>
        )}
      </p>
    </div>
  )
}
