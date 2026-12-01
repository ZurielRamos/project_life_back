import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { In, Repository } from 'typeorm';
import { AiService } from '../../ai/ai.service';
import { Product } from '../../products/entities/product.entity';
import {
  contrastAgainst,
  extractPalette,
  type PaletteColor,
} from './color-analysis';
import type { RankedColor } from './effective-colors';

const CACHE_LIMIT = 500;

/** Map con tope de tamaño (descarta lo más antiguo). */
function remember<V>(cache: Map<string, V>, key: string, value: V): V {
  if (cache.size >= CACHE_LIMIT) {
    const first = cache.keys().next().value;
    if (first !== undefined) cache.delete(first);
  }
  cache.set(key, value);
  return value;
}

/**
 * Ordena los colores de un producto de mejor a peor para una imagen de
 * diseño (método combinado):
 *  1. Contraste calculado sobre la paleta del diseño (siempre).
 *  2. La IA de visión ordena todos los colores usando ese contraste como
 *     apoyo. Si falla o responde algo inválido, se ordena por contraste.
 *  3. Los colores de muy bajo contraste van al final y se marcan para no
 *     renderizarse, diga lo que diga la IA.
 */
@Injectable()
export class ColorRankingService {
  private readonly logger = new Logger(ColorRankingService.name);
  private readonly paletteCache = new Map<string, PaletteColor[]>();
  private readonly rankingCache = new Map<string, RankedColor[]>();

  constructor(
    @InjectRepository(Product)
    private readonly productsRepository: Repository<Product>,
    private readonly aiService: AiService,
    private readonly configService: ConfigService,
  ) {}

  /** Ranking de varios productos para una misma imagen. */
  async rankForProducts(
    imageUrl: string,
    productIds: string[],
  ): Promise<Record<string, RankedColor[]>> {
    this.assertCloudinaryUrl(imageUrl);
    const products = await this.productsRepository.find({
      where: { id: In(productIds) },
      relations: { colors: true },
    });
    const palette = await this.getPalette(imageUrl);
    const entries = await Promise.all(
      products.map(
        async (p) => [p.id, await this.rank(imageUrl, p, palette)] as const,
      ),
    );
    return Object.fromEntries(entries);
  }

  /** Ranking de un producto (con caché por imagen + colores). */
  async rank(
    imageUrl: string,
    product: Pick<Product, 'id' | 'name' | 'colors'>,
    palette?: PaletteColor[],
  ): Promise<RankedColor[]> {
    const colors = [...(product.colors ?? [])].sort(
      (a, b) => (a.position ?? 0) - (b.position ?? 0),
    );
    if (colors.length === 0) return [];
    const key = `${imageUrl}|${colors.map((c) => `${c.id}:${c.hex}`).join(',')}`;
    const cached = this.rankingCache.get(key);
    if (cached) return cached;

    const pal = palette ?? (await this.getPalette(imageUrl));
    const analyzed = colors.map((c) => ({
      color: c,
      contrast: contrastAgainst(pal, c.hex),
    }));
    const byScore = [...analyzed].sort(
      (a, b) => (b.contrast?.score ?? -1) - (a.contrast?.score ?? -1),
    );

    // Orden de la IA (validado); si falla, por contraste.
    let order = byScore.map((a) => a.color.id);
    if (colors.length > 1 && this.configService.get('OPENROUTER_API_KEY')) {
      try {
        const aiOrder = await this.aiService.rankGarmentColors({
          imageUrl: this.thumbUrl(imageUrl, 512),
          productName: product.name,
          colors: analyzed.map((a) => ({
            id: a.color.id,
            name: a.color.name,
            hex: a.color.hex,
            contrast: a.contrast?.score ?? 50,
          })),
        });
        const known = new Set(colors.map((c) => c.id));
        const valid = [...new Set(aiOrder.filter((id) => known.has(id)))];
        if (valid.length > 0) {
          order = [...valid, ...order.filter((id) => !valid.includes(id))];
        }
      } catch (err) {
        this.logger.warn(
          `IA de colores no disponible, se ordena por contraste: ${
            (err as Error).message
          }`,
        );
      }
    }

    const info = new Map(analyzed.map((a) => [a.color.id, a.contrast]));
    const ranked = order.map((colorId) => ({
      colorId,
      score: info.get(colorId)?.score ?? null,
      lowContrast: info.get(colorId)?.lowContrast ?? false,
    }));
    const result = [
      ...ranked.filter((r) => !r.lowContrast),
      ...ranked.filter((r) => r.lowContrast),
    ];
    return remember(this.rankingCache, key, result);
  }

  /** Paleta del diseño (vacía si no se puede analizar). */
  async getPalette(imageUrl: string): Promise<PaletteColor[]> {
    const cached = this.paletteCache.get(imageUrl);
    if (cached) return cached;
    try {
      const res = await fetch(this.thumbUrl(imageUrl, 160), {
        signal: AbortSignal.timeout(20000),
      });
      if (!res.ok) throw new Error(`HTTP ${res.status}`);
      const palette = extractPalette(Buffer.from(await res.arrayBuffer()));
      return remember(this.paletteCache, imageUrl, palette);
    } catch (err) {
      this.logger.warn(
        `No se pudo analizar el color de ${imageUrl}: ${(err as Error).message}`,
      );
      return [];
    }
  }

  /** Versión PNG reducida de una imagen de Cloudinary. */
  private thumbUrl(url: string, size: number): string {
    return url.replace(
      '/image/upload/',
      `/image/upload/w_${size},h_${size},c_limit,f_png/`,
    );
  }

  /** Solo imágenes de Cloudinary: evita que el servidor pida URLs ajenas. */
  private assertCloudinaryUrl(url: string): void {
    let host = '';
    try {
      const parsed = new URL(url);
      host = parsed.protocol === 'https:' ? parsed.hostname : '';
    } catch {
      /* host vacío */
    }
    if (host !== 'res.cloudinary.com' || !url.includes('/image/upload/')) {
      throw new BadRequestException('La imagen debe estar en Cloudinary');
    }
  }
}
