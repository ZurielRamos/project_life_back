import * as yauzl from 'yauzl';

/**
 * Extensiones de imagen aceptadas dentro del zip (las que Cloudinary
 * procesa como imagen). SVG se rasteriza en el servidor antes de subirlo.
 */
export const IMAGE_EXTENSIONS = new Set([
  'png',
  'jpg',
  'jpeg',
  'jfif',
  'webp',
  'gif',
  'avif',
  'bmp',
  'tif',
  'tiff',
  'heic',
  'heif',
  'svg',
  'ico',
  'psd',
]);

/** Archivos de sistema que se ignoran sin avisar. */
const SYSTEM_FILES = new Set(['thumbs.db', 'desktop.ini']);

export type ZipEntryKind = 'image' | 'ignored' | 'skip';

/**
 * Clasifica una entrada del zip:
 *  - skip: carpetas y basura de sistema (__MACOSX, .DS_Store, ._x, Thumbs.db).
 *  - image: imagen a procesar.
 *  - ignored: cualquier otro archivo (se informa como ignorado).
 */
export function classifyEntry(fileName: string): ZipEntryKind {
  if (fileName.endsWith('/')) return 'skip';
  const parts = fileName.split('/').filter(Boolean);
  if (
    parts.some(
      (part) => part === '__MACOSX' || part.startsWith('.'),
    )
  ) {
    return 'skip';
  }
  const base = (parts[parts.length - 1] ?? '').toLowerCase();
  if (SYSTEM_FILES.has(base)) return 'skip';
  return IMAGE_EXTENSIONS.has(extensionOf(base)) ? 'image' : 'ignored';
}

export function extensionOf(fileName: string): string {
  const base = fileName.split('/').pop() ?? '';
  const dot = base.lastIndexOf('.');
  return dot > 0 ? base.slice(dot + 1).toLowerCase() : '';
}

/**
 * Pista para el SEO a partir del nombre del archivo: "colibri-acuarela.png"
 * -> "colibri acuarela". Devuelve null si el nombre no aporta nada (p. ej.
 * "IMG_1234.jpg" o solo números).
 */
export function filenameHint(fileName: string): string | null {
  const base = (fileName.split('/').pop() ?? '').replace(/\.[^.]+$/, '');
  const text = base
    .replace(/([a-záéíóúñü])([A-ZÁÉÍÓÚÑÜ])/g, '$1 $2')
    .replace(/[_\-.+]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  if (!/[a-záéíóúñü]{3,}/i.test(text)) return null;
  const generic =
    /^(img|dsc|dscn|dcim|pxl|image|imagen|photo|foto|screenshot|captura( de pantalla)?|copia|copy|untitled|sin t[ií]tulo|design|dise[ñn]o|file|archivo|nuevo|new)( ?\d+| ?\(\d+\))*$/i;
  if (generic.test(text)) return null;
  return text.slice(0, 200);
}

/** Abre un zip en disco para leerlo entrada a entrada. */
export function openZip(path: string): Promise<yauzl.ZipFile> {
  return new Promise((resolve, reject) => {
    yauzl.open(
      path,
      {
        lazyEntries: true,
        autoClose: false,
        validateEntrySizes: true,
        strictFileNames: false,
        decodeStrings: true,
      },
      (err, zip) => (err || !zip ? reject(err ?? new Error('zip')) : resolve(zip)),
    );
  });
}

/** Lista todas las entradas del zip (solo cabeceras, sin descomprimir). */
export function listEntries(zip: yauzl.ZipFile): Promise<yauzl.Entry[]> {
  return new Promise((resolve, reject) => {
    const entries: yauzl.Entry[] = [];
    zip.on('entry', (entry: yauzl.Entry) => {
      entries.push(entry);
      zip.readEntry();
    });
    zip.once('end', () => resolve(entries));
    zip.once('error', reject);
    zip.readEntry();
  });
}

/**
 * Descomprime una entrada a memoria. Corta (y rechaza) si supera
 * `maxBytes`, aunque la cabecera declare menos (protección zip bomb).
 */
export function readEntry(
  zip: yauzl.ZipFile,
  entry: yauzl.Entry,
  maxBytes: number,
): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    if ((entry.generalPurposeBitFlag & 0x1) !== 0) {
      reject(new Error('El archivo está cifrado (zip con contraseña)'));
      return;
    }
    zip.openReadStream(entry, (err, stream) => {
      if (err || !stream) {
        reject(err ?? new Error('No se pudo leer el archivo'));
        return;
      }
      const chunks: Buffer[] = [];
      let total = 0;
      stream.on('data', (chunk: Buffer) => {
        total += chunk.length;
        if (total > maxBytes) {
          stream.destroy(new Error('El archivo supera el peso máximo'));
          return;
        }
        chunks.push(chunk);
      });
      stream.once('error', reject);
      stream.once('end', () => resolve(Buffer.concat(chunks)));
    });
  });
}
