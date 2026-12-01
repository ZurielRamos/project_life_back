import { PNG } from 'pngjs';

/**
 * Análisis de color de un diseño para elegir el color de prenda.
 *
 * 1. Paleta: colores dominantes de los píxeles visibles (se ignoran los
 *    transparentes y, si la imagen tiene un fondo sólido en los bordes,
 *    también ese fondo, que no forma parte del estampado).
 * 2. Contraste por color de prenda: cada color de la paleta "se distingue"
 *    si su contraste de luminancia (WCAG) o su diferencia de color (ΔE en
 *    Lab) con la prenda es suficiente. La puntuación pondera por la
 *    cantidad de píxeles de cada color.
 */

export interface PaletteColor {
  hex: string;
  /** Fracción de los píxeles visibles (0..1). */
  weight: number;
}

export interface ColorContrast {
  /** 0..100: cuánto se distingue el diseño sobre la prenda. */
  score: number;
  /** Fracción (0..1) de píxeles del diseño que se distinguen bien. */
  visibleShare: number;
  /** true si el contraste es demasiado bajo (no se genera el render). */
  lowContrast: boolean;
}

/** Por debajo de esta fracción de diseño visible, el color se excluye. */
export const MIN_VISIBLE_SHARE = 0.35;
/** Un color de la paleta "se distingue" con s_i >= este valor. */
const VISIBLE_THRESHOLD = 0.3;

type Rgb = [number, number, number];
type Lab = [number, number, number];

export function hexToRgb(hex: string): Rgb | null {
  // Acepta #RGB, #RGBA, #RRGGBB y #RRGGBBAA (la transparencia se ignora).
  const m = /^#?([0-9a-f]{3,4}|[0-9a-f]{6}|[0-9a-f]{8})$/i.exec(hex.trim());
  if (!m) return null;
  let h = m[1];
  if (h.length <= 4) h = h.split('').map((c) => c + c).join('');
  return [
    parseInt(h.slice(0, 2), 16),
    parseInt(h.slice(2, 4), 16),
    parseInt(h.slice(4, 6), 16),
  ];
}

function rgbToHex([r, g, b]: Rgb): string {
  return (
    '#' +
    [r, g, b]
      .map((v) => Math.round(v).toString(16).padStart(2, '0'))
      .join('')
  );
}

function srgbToLinear(v: number): number {
  const c = v / 255;
  return c <= 0.04045 ? c / 12.92 : ((c + 0.055) / 1.055) ** 2.4;
}

function luminance([r, g, b]: Rgb): number {
  return (
    0.2126 * srgbToLinear(r) +
    0.7152 * srgbToLinear(g) +
    0.0722 * srgbToLinear(b)
  );
}

/** Contraste WCAG (1..21). */
export function contrastRatio(a: Rgb, b: Rgb): number {
  const la = luminance(a);
  const lb = luminance(b);
  return (Math.max(la, lb) + 0.05) / (Math.min(la, lb) + 0.05);
}

function rgbToLab([r, g, b]: Rgb): Lab {
  const R = srgbToLinear(r);
  const G = srgbToLinear(g);
  const B = srgbToLinear(b);
  const x = (R * 0.4124 + G * 0.3576 + B * 0.1805) / 0.95047;
  const y = R * 0.2126 + G * 0.7152 + B * 0.0722;
  const z = (R * 0.0193 + G * 0.1192 + B * 0.9505) / 1.08883;
  const f = (t: number) => (t > 0.008856 ? Math.cbrt(t) : 7.787 * t + 16 / 116);
  const fx = f(x);
  const fy = f(y);
  const fz = f(z);
  return [116 * fy - 16, 500 * (fx - fy), 200 * (fy - fz)];
}

/** Diferencia de color perceptual (CIE76). */
export function deltaE(a: Rgb, b: Rgb): number {
  const [l1, a1, b1] = rgbToLab(a);
  const [l2, a2, b2] = rgbToLab(b);
  return Math.sqrt((l1 - l2) ** 2 + (a1 - a2) ** 2 + (b1 - b2) ** 2);
}

/**
 * Paleta dominante de una imagen PNG (RGBA). Devuelve [] si no hay
 * suficientes píxeles visibles para analizar.
 */
export function extractPalette(pngBuffer: Buffer, maxColors = 8): PaletteColor[] {
  const png = PNG.sync.read(pngBuffer);
  const { width, height, data } = png;
  const px = (x: number, y: number) => {
    const i = (y * width + x) * 4;
    return [data[i], data[i + 1], data[i + 2], data[i + 3]] as const;
  };

  // Fondo sólido: casi todo el borde opaco y de un mismo color.
  const border: Rgb[] = [];
  let borderTotal = 0;
  for (let x = 0; x < width; x++) {
    for (const y of [0, height - 1]) {
      borderTotal++;
      const [r, g, b, a] = px(x, y);
      if (a >= 200) border.push([r, g, b]);
    }
  }
  for (let y = 1; y < height - 1; y++) {
    for (const x of [0, width - 1]) {
      borderTotal++;
      const [r, g, b, a] = px(x, y);
      if (a >= 200) border.push([r, g, b]);
    }
  }
  let background: Rgb | null = null;
  if (borderTotal > 0 && border.length / borderTotal >= 0.9) {
    const mean: Rgb = [0, 0, 0];
    for (const c of border) {
      mean[0] += c[0];
      mean[1] += c[1];
      mean[2] += c[2];
    }
    mean[0] /= border.length;
    mean[1] /= border.length;
    mean[2] /= border.length;
    const uniform =
      border.filter((c) => deltaE(c, mean) < 12).length / border.length;
    if (uniform >= 0.9) background = mean;
  }

  // Histograma cuantizado (4 bits por canal) de los píxeles visibles.
  const buckets = new Map<number, { r: number; g: number; b: number; n: number }>();
  let visible = 0;
  for (let i = 0; i < data.length; i += 4) {
    if (data[i + 3] < 128) continue;
    const c: Rgb = [data[i], data[i + 1], data[i + 2]];
    if (background && deltaE(c, background) < 12) continue;
    visible++;
    const key = ((c[0] >> 4) << 8) | ((c[1] >> 4) << 4) | (c[2] >> 4);
    const bucket = buckets.get(key) ?? { r: 0, g: 0, b: 0, n: 0 };
    bucket.r += c[0];
    bucket.g += c[1];
    bucket.b += c[2];
    bucket.n++;
    buckets.set(key, bucket);
  }
  if (visible < width * height * 0.005 || visible === 0) return [];

  // Fusiona cubetas parecidas (ΔE < 15), de la más a la menos frecuente.
  const sorted = [...buckets.values()]
    .map((b) => ({ rgb: [b.r / b.n, b.g / b.n, b.b / b.n] as Rgb, n: b.n }))
    .sort((a, b) => b.n - a.n);
  const merged: { rgb: Rgb; n: number }[] = [];
  for (const bucket of sorted) {
    const near = merged.find((m) => deltaE(m.rgb, bucket.rgb) < 15);
    if (near) {
      const total = near.n + bucket.n;
      near.rgb = [
        (near.rgb[0] * near.n + bucket.rgb[0] * bucket.n) / total,
        (near.rgb[1] * near.n + bucket.rgb[1] * bucket.n) / total,
        (near.rgb[2] * near.n + bucket.rgb[2] * bucket.n) / total,
      ];
      near.n = total;
    } else {
      merged.push({ ...bucket });
    }
  }
  const top = merged.sort((a, b) => b.n - a.n).slice(0, maxColors);
  const topTotal = top.reduce((s, m) => s + m.n, 0);
  return top.map((m) => ({ hex: rgbToHex(m.rgb), weight: m.n / topTotal }));
}

/** Contraste del diseño (su paleta) sobre un color de prenda. */
export function contrastAgainst(
  palette: PaletteColor[],
  garmentHex: string,
): ColorContrast | null {
  const garment = hexToRgb(garmentHex);
  if (!garment || palette.length === 0) return null;
  let score = 0;
  let visibleShare = 0;
  for (const p of palette) {
    const rgb = hexToRgb(p.hex);
    if (!rgb) continue;
    const ratio = contrastRatio(rgb, garment);
    const de = deltaE(rgb, garment);
    // Luminancia (WCAG) o diferencia de color; el tono pesa menos que la luz.
    const s = Math.min(1, Math.max(0, (ratio - 1) / 5, (de - 25) / 90));
    score += p.weight * s;
    if (s >= VISIBLE_THRESHOLD) visibleShare += p.weight;
  }
  return {
    score: Math.round(score * 100),
    visibleShare,
    lowContrast: visibleShare < MIN_VISIBLE_SHARE,
  };
}
