import { tmpdir } from 'node:os';
import { join } from 'node:path';

/**
 * Límites de subida de diseños, configurables por entorno:
 *  - DESIGN_MAX_FILE_MB: peso máximo de cada archivo de diseño (editor y
 *    cada imagen dentro del zip). Default 50 MB.
 *  - DESIGN_BULK_MAX_ZIP_MB: peso máximo del zip completo. Default 2048 MB.
 *  - DESIGN_BULK_MAX_IMAGES: imágenes máximas por zip. Default 100.
 *  - DESIGN_BULK_TMP_DIR: carpeta temporal para el zip. Default /tmp.
 *
 * Se leen al llamar (no al importar) para que el .env ya esté cargado.
 *
 * Ojo: Cloudinary tiene su propio límite por imagen según el plan
 * (10 MB en el gratuito). Si se supera, ese archivo queda con error.
 */
export interface UploadLimits {
  maxFileBytes: number;
  maxZipBytes: number;
  maxImages: number;
  tmpRoot: string;
  /** Límite del cuerpo JSON (el editor envía la imagen en base64, +33 %). */
  jsonBodyLimit: string;
}

const MB = 1024 * 1024;

/**
 * Tamaño de cada parte en la subida del zip. Partes pequeñas evitan los
 * timeouts del proxy (Traefik en EasyPanel) y permiten reanudar.
 */
export const BULK_CHUNK_BYTES = 8 * MB;

/** Límite del cuerpo de cada parte (con margen sobre BULK_CHUNK_BYTES). */
export const BULK_CHUNK_BODY_LIMIT = `${BULK_CHUNK_BYTES / MB + 2}mb`;

function envNumber(name: string, fallback: number): number {
  const value = Number(process.env[name]);
  return Number.isFinite(value) && value > 0 ? value : fallback;
}

export function getUploadLimits(): UploadLimits {
  const maxFileBytes = envNumber('DESIGN_MAX_FILE_MB', 50) * MB;
  return {
    maxFileBytes,
    maxZipBytes: envNumber('DESIGN_BULK_MAX_ZIP_MB', 2048) * MB,
    maxImages: Math.floor(envNumber('DESIGN_BULK_MAX_IMAGES', 100)),
    tmpRoot: process.env.DESIGN_BULK_TMP_DIR || join(tmpdir(), 'kult-bulk'),
    jsonBodyLimit: `${Math.ceil((maxFileBytes * 4) / 3 / MB) + 2}mb`,
  };
}

export function formatMb(bytes: number): string {
  return `${Math.round(bytes / MB)} MB`;
}
