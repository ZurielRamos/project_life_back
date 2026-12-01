import { InjectQueue } from '@nestjs/bullmq';
import {
  BadRequestException,
  ConflictException,
  Injectable,
  Logger,
  NotFoundException,
  OnModuleInit,
} from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { Queue } from 'bullmq';
import { createHash } from 'node:crypto';
import {
  mkdir,
  open,
  readFile,
  readdir,
  rename,
  rm,
  stat,
  writeFile,
} from 'node:fs/promises';
import { join } from 'node:path';
import { In, LessThan, Repository } from 'typeorm';
import type * as yauzl from 'yauzl';
import { CloudinaryService } from '../../cloudinary/cloudinary.service';
import { Product } from '../../products/entities/product.entity';
import { ColorRankingService } from '../colors/color-ranking.service';
import { effectiveColorIds } from '../colors/effective-colors';
import { DesignsService } from '../designs.service';
import type { GenerateDesignDto } from '../dto/generate-design.dto';
import { DESIGN_IMPORT_QUEUE, type DesignImportJob } from './design-imports.queue';
import {
  CreateDesignImportDto,
  RankImportColorsDto,
  StartDesignImportDto,
  UpdateImportItemsDto,
} from './dto/design-import.dto';
import { DesignImportItem } from './entities/design-import-item.entity';
import {
  DesignImport,
  DesignImportSettings,
} from './entities/design-import.entity';
import {
  BULK_CHUNK_BYTES,
  formatMb,
  getUploadLimits,
} from './upload-limits';
import {
  classifyEntry,
  extensionOf,
  filenameHint,
  listEntries,
  openZip,
  readEntry,
} from './zip-reader';

/** Imágenes que se descomprimen y suben a la vez. */
const UPLOAD_CONCURRENCY = 3;
/** Imágenes cuyos colores se ordenan a la vez (llamadas a la IA). */
const RANK_CONCURRENCY = 4;
/** Cargas a medio subir más antiguas que esto se limpian al arrancar. */
const STALE_UPLOAD_MS = 48 * 60 * 60 * 1000;

export interface DesignImportCounts {
  total: number;
  pending: number;
  ready: number;
  error: number;
  duplicates: number;
  included: number;
  queued: number;
  done: number;
  failed: number;
  /** Imágenes listas a las que aún les falta ordenar colores. */
  rankPending: number;
}

export interface DesignImportView {
  id: string;
  status: DesignImport['status'];
  fileName: string;
  fileSize: number;
  totalChunks: number;
  chunkSize: number;
  /** Partes ya recibidas (solo mientras se sube; para reanudar). */
  receivedChunks: number[];
  ignoredFiles: string[];
  settings: DesignImportSettings | null;
  rankingProductIds: string[];
  ranking: boolean;
  errorMessage: string | null;
  createdAt: Date;
  updatedAt: Date;
  counts: DesignImportCounts;
  items?: DesignImportItem[];
}

/**
 * Carga masiva de diseños desde un zip, procesada en el servidor:
 *  1. El navegador sube el zip por partes (create -> chunks -> complete).
 *  2. Un job descomprime el zip y sube cada imagen a Cloudinary, marcando
 *     repetidos (dentro del zip y contra diseños existentes).
 *  3. El usuario revisa y confirma los ajustes (start).
 *  4. Un job crea un diseño por imagen (y sus compatibles) con la
 *     colocación plantilla. Todo sigue aunque se cierre la pestaña.
 */
@Injectable()
export class DesignImportsService implements OnModuleInit {
  private readonly logger = new Logger(DesignImportsService.name);

  constructor(
    @InjectRepository(DesignImport)
    private readonly importsRepository: Repository<DesignImport>,
    @InjectRepository(DesignImportItem)
    private readonly itemsRepository: Repository<DesignImportItem>,
    @InjectQueue(DESIGN_IMPORT_QUEUE)
    private readonly queue: Queue<DesignImportJob>,
    private readonly designsService: DesignsService,
    private readonly cloudinaryService: CloudinaryService,
    private readonly colorRanking: ColorRankingService,
    @InjectRepository(Product)
    private readonly productsRepository: Repository<Product>,
  ) {}

  /** Cargas cuyo ranking de colores se está calculando en este proceso. */
  private readonly rankingNow = new Set<string>();

  async onModuleInit(): Promise<void> {
    // Limpia subidas abandonadas (nunca completadas).
    try {
      const stale = await this.importsRepository.find({
        where: {
          status: 'uploading',
          updatedAt: LessThan(new Date(Date.now() - STALE_UPLOAD_MS)),
        },
        select: { id: true },
      });
      for (const imp of stale) {
        await this.removeTempDir(imp.id);
        await this.importsRepository.delete(imp.id);
      }
    } catch (err) {
      this.logger.warn(
        `No se pudieron limpiar cargas abandonadas: ${(err as Error).message}`,
      );
    }
  }

  /** Límites vigentes (para validar en el navegador antes de subir). */
  getConfig() {
    const limits = getUploadLimits();
    return {
      maxFileBytes: limits.maxFileBytes,
      maxZipBytes: limits.maxZipBytes,
      maxImages: limits.maxImages,
      chunkSize: BULK_CHUNK_BYTES,
    };
  }

  // ---------------------------------------------------------------------
  // Subida del zip por partes
  // ---------------------------------------------------------------------

  async create(dto: CreateDesignImportDto): Promise<DesignImportView> {
    const limits = getUploadLimits();
    if (dto.fileSize > limits.maxZipBytes) {
      throw new BadRequestException(
        `El zip pesa ${formatMb(dto.fileSize)}; el máximo es ${formatMb(
          limits.maxZipBytes,
        )}`,
      );
    }
    const saved = await this.importsRepository.save(
      this.importsRepository.create({
        status: 'uploading',
        fileName: dto.fileName,
        fileSize: dto.fileSize,
        totalChunks: Math.ceil(dto.fileSize / BULK_CHUNK_BYTES),
        ignoredFiles: [],
      }),
    );
    await mkdir(this.dirOf(saved.id), { recursive: true });
    return this.findOne(saved.id);
  }

  async uploadChunk(
    id: string,
    index: number,
    body: unknown,
  ): Promise<{ index: number }> {
    const imp = await this.getImport(id);
    if (imp.status !== 'uploading') {
      throw new ConflictException('Esta carga ya no admite partes');
    }
    if (!Number.isInteger(index) || index < 0 || index >= imp.totalChunks) {
      throw new BadRequestException('Número de parte inválido');
    }
    const expected =
      index < imp.totalChunks - 1
        ? BULK_CHUNK_BYTES
        : imp.fileSize - BULK_CHUNK_BYTES * (imp.totalChunks - 1);
    if (!Buffer.isBuffer(body) || body.length !== expected) {
      throw new BadRequestException(
        `La parte ${index + 1} debe pesar ${expected} bytes`,
      );
    }
    const dir = this.dirOf(id);
    await mkdir(dir, { recursive: true });
    // Escritura atómica: una parte a medias nunca cuenta como recibida.
    const tmp = join(dir, `chunk-${index}.part`);
    await writeFile(tmp, body);
    await rename(tmp, join(dir, `chunk-${index}`));
    return { index };
  }

  /** Une las partes, comprueba el peso y encola la descompresión. */
  async complete(id: string): Promise<DesignImportView> {
    const imp = await this.getImport(id);
    if (imp.status !== 'uploading') {
      throw new ConflictException('Esta carga ya se completó');
    }
    const received = new Set(await this.receivedChunks(id));
    const missing: number[] = [];
    for (let i = 0; i < imp.totalChunks; i++) {
      if (!received.has(i)) missing.push(i + 1);
    }
    if (missing.length > 0) {
      throw new BadRequestException(
        `Faltan ${missing.length} parte(s) del zip: ${missing
          .slice(0, 10)
          .join(', ')}`,
      );
    }

    const dir = this.dirOf(id);
    const zipPath = this.zipPathOf(id);
    const handle = await open(zipPath, 'w');
    try {
      for (let i = 0; i < imp.totalChunks; i++) {
        await handle.write(await readFile(join(dir, `chunk-${i}`)));
      }
    } finally {
      await handle.close();
    }
    const { size } = await stat(zipPath);
    if (size !== imp.fileSize) {
      await rm(zipPath, { force: true });
      throw new BadRequestException(
        'El zip recibido no coincide con el original; vuelve a subirlo',
      );
    }
    for (let i = 0; i < imp.totalChunks; i++) {
      await rm(join(dir, `chunk-${i}`), { force: true });
    }

    await this.importsRepository.update(id, {
      status: 'extracting',
      errorMessage: null,
    });
    await this.queue.add('extract', { type: 'extract', importId: id });
    return this.findOne(id);
  }

  // ---------------------------------------------------------------------
  // Descompresión (job)
  // ---------------------------------------------------------------------

  async runExtract(id: string): Promise<void> {
    const imp = await this.importsRepository.findOne({ where: { id } });
    if (!imp || imp.status !== 'extracting') return;
    const limits = getUploadLimits();

    const zipPath = this.zipPathOf(id);
    const exists = await stat(zipPath).then(
      () => true,
      () => false,
    );
    if (!exists) {
      await this.failImport(
        id,
        'El archivo temporal ya no existe (¿se reinició el servidor?). Elimina esta carga y vuelve a subir el zip.',
      );
      return;
    }

    let zip: yauzl.ZipFile;
    try {
      zip = await openZip(zipPath);
    } catch {
      await this.failImport(id, 'El archivo no es un zip válido');
      return;
    }

    try {
      const entries = await listEntries(zip);
      const byName = new Map(entries.map((e) => [e.fileName, e]));

      // Primera pasada: crea los ítems (solo la primera vez; en reintentos
      // ya existen y solo se procesan los pendientes).
      let items = await this.itemsRepository.find({
        where: { importId: id },
        order: { position: 'ASC' },
      });
      if (items.length === 0) {
        const images: string[] = [];
        const ignored: string[] = [];
        for (const entry of entries) {
          const kind = classifyEntry(entry.fileName);
          if (kind === 'image') images.push(entry.fileName);
          else if (kind === 'ignored') ignored.push(entry.fileName);
        }
        if (images.length === 0) {
          await this.failImport(id, 'El zip no contiene imágenes');
          return;
        }
        if (images.length > limits.maxImages) {
          await this.failImport(
            id,
            `El zip tiene ${images.length} imágenes; el máximo es ${limits.maxImages}`,
          );
          return;
        }
        images.sort((a, b) =>
          a.localeCompare(b, 'es', { numeric: true, sensitivity: 'base' }),
        );
        items = await this.itemsRepository.save(
          images.map((fileName, position) =>
            this.itemsRepository.create({
              importId: id,
              position,
              fileName,
              hint: filenameHint(fileName),
              status: 'pending',
              included: true,
            }),
          ),
        );
        await this.importsRepository.update(id, { ignoredFiles: ignored });
      }

      // Repetidos dentro del zip: hash -> primer ítem con esa imagen.
      const seen = new Map<string, string>();
      for (const item of items) {
        if (item.hash && !item.duplicateOfItemId) seen.set(item.hash, item.id);
      }

      const pending = items.filter((i) => i.status === 'pending');
      const processed: DesignImportItem[] = [];
      for (let i = 0; i < pending.length; i += UPLOAD_CONCURRENCY) {
        const batch = pending.slice(i, i + UPLOAD_CONCURRENCY);
        const results = await Promise.all(
          batch.map((item) =>
            this.processItem(zip, byName.get(item.fileName), item, seen),
          ),
        );
        processed.push(...results);
      }

      // Repetidos contra diseños existentes.
      const fresh = processed.filter(
        (i) => i.status === 'ready' && i.hash && !i.duplicateOfItemId,
      );
      const existing = await this.designsService.findDesignsByImageHashes(
        fresh.map((i) => i.hash!),
      );
      for (const item of fresh) {
        const match = existing.get(item.hash!);
        if (!match) continue;
        await this.itemsRepository.update(item.id, {
          duplicateOfDesignId: match.designId,
          duplicateOfDesignCode: match.code,
          included: false,
        });
      }

      await this.importsRepository.update(id, { status: 'review' });
    } catch (err) {
      this.logger.error(`Carga ${id}: error al descomprimir`, err as Error);
      await this.failImport(
        id,
        `No se pudo leer el zip: ${(err as Error).message}`,
      );
    } finally {
      zip.close();
    }
  }

  /** Descomprime, calcula el hash y sube una imagen. Nunca lanza. */
  private async processItem(
    zip: yauzl.ZipFile,
    entry: yauzl.Entry | undefined,
    item: DesignImportItem,
    seen: Map<string, string>,
  ): Promise<DesignImportItem> {
    const { maxFileBytes } = getUploadLimits();
    const fail = async (message: string) => {
      item.status = 'error';
      item.errorMessage = message;
      item.included = false;
      await this.itemsRepository.save(item);
      return item;
    };

    if (!entry) return fail('No se encontró el archivo dentro del zip');
    if (entry.uncompressedSize > maxFileBytes) {
      return fail(
        `Pesa ${formatMb(entry.uncompressedSize)}; el máximo es ${formatMb(
          maxFileBytes,
        )}`,
      );
    }

    try {
      const buffer = await readEntry(zip, entry, maxFileBytes);
      const hash = createHash('sha256').update(buffer).digest('hex');
      // Sin await entre consulta y registro: el primero en llegar es el original.
      const duplicateOf = seen.get(hash) ?? null;
      if (!duplicateOf) seen.set(hash, item.id);

      let image: { url: string; publicId: string; width: number; height: number };
      let svgUrl: string | null = null;
      if (extensionOf(item.fileName) === 'svg') {
        const result = await this.designsService.renderSvg({
          svg: buffer.toString('utf8'),
          fields: [],
        });
        if (result.missingFonts.length > 0) {
          return fail(
            `Faltan fuentes por registrar: ${result.missingFonts.join(', ')}`,
          );
        }
        image = result.image;
        svgUrl = result.svgUrl;
      } else {
        image = await this.cloudinaryService.uploadImageBuffer(buffer, {
          folder: 'kult/designs',
        });
      }

      item.status = 'ready';
      item.errorMessage = null;
      item.hash = hash;
      item.bytes = buffer.length;
      item.imageUrl = image.url;
      item.imagePublicId = image.publicId;
      item.svgUrl = svgUrl;
      item.width = image.width;
      item.height = image.height;
      item.duplicateOfItemId = duplicateOf;
      item.included = !duplicateOf;
      await this.itemsRepository.save(item);
      return item;
    } catch (err) {
      const message = (err as Error).message ?? 'Error desconocido';
      if (/file size too large/i.test(message)) {
        return fail(
          'Cloudinary rechazó el archivo por peso (límite del plan de Cloudinary)',
        );
      }
      if (/invalid image|unsupported/i.test(message)) {
        return fail('Formato de imagen no soportado o archivo dañado');
      }
      return fail(message);
    }
  }

  // ---------------------------------------------------------------------
  // Revisión y generación
  // ---------------------------------------------------------------------

  async updateItems(
    id: string,
    dto: UpdateImportItemsDto,
  ): Promise<DesignImportView> {
    const imp = await this.getImport(id);
    if (imp.status !== 'review') {
      throw new ConflictException('Solo se puede editar durante la revisión');
    }
    const items = await this.itemsRepository.find({
      where: { importId: id, id: In(dto.items.map((i) => i.id)) },
    });
    const byId = new Map(items.map((i) => [i.id, i]));
    for (const change of dto.items) {
      const item = byId.get(change.id);
      if (!item) continue;
      // Solo las columnas cambiadas: el job de colores escribe en paralelo.
      const patch: Partial<DesignImportItem> = {};
      if (change.included !== undefined) {
        // Una imagen con error no se puede incluir.
        patch.included = item.status === 'ready' ? change.included : false;
      }
      if (change.hasCopyright !== undefined) {
        patch.hasCopyright = change.hasCopyright;
      }
      if (change.colorOverrides !== undefined) {
        patch.colorOverrides = change.colorOverrides;
      }
      if (Object.keys(patch).length > 0) {
        await this.itemsRepository.update(item.id, patch);
      }
    }
    return this.findOne(id);
  }

  async start(
    id: string,
    dto: StartDesignImportDto,
  ): Promise<DesignImportView> {
    const imp = await this.getImport(id);
    if (imp.status !== 'review') {
      throw new ConflictException('La carga no está lista para generar');
    }
    if (imp.ranking) {
      throw new ConflictException(
        'Espera a que terminen de ordenarse los colores de las imágenes',
      );
    }
    const items = await this.itemsRepository.find({
      where: { importId: id, status: 'ready', included: true },
      order: { position: 'ASC' },
    });
    if (items.length === 0) {
      throw new BadRequestException(
        'No hay imágenes incluidas listas para generar',
      );
    }

    const settings: DesignImportSettings = {
      productId: dto.productId,
      mainPrintAreaId: dto.mainPrintAreaId ?? null,
      hasCopyright: dto.hasCopyright,
      colorIds: dto.colorIds ?? [],
      compatibleProducts: (dto.compatibleProducts ?? []).map((t) => ({
        productId: t.productId,
        printAreaId: t.printAreaId,
        colorIds: t.colorIds ?? [],
      })),
      template: {
        ...dto.template,
        rotation: dto.template.rotation ?? 0,
      },
    };

    // Valida los ajustes con la primera imagen sin crear nada, para que un
    // error de configuración salga ya y no en cada imagen.
    await this.designsService.generateMany(
      this.buildGenerateDto(settings, items[0]),
      { dryRun: true },
    );

    await this.itemsRepository.update(
      { id: In(items.map((i) => i.id)) },
      { status: 'queued', errorMessage: null },
    );
    await this.importsRepository.update(id, {
      settings,
      status: 'generating',
      errorMessage: null,
    });
    await this.queue.add('generate', { type: 'generate', importId: id });
    return this.findOne(id);
  }

  /** Crea los diseños de las imágenes en cola, una a una (job). */
  async runGenerate(id: string): Promise<void> {
    const imp = await this.importsRepository.findOne({ where: { id } });
    if (!imp || imp.status !== 'generating' || !imp.settings) return;
    const settings = imp.settings;

    const items = await this.itemsRepository.find({
      where: { importId: id, status: 'queued' },
      order: { position: 'ASC' },
    });
    for (const item of items) {
      try {
        const designs = await this.designsService.generateMany(
          this.buildGenerateDto(settings, item),
          {
            seoHints: item.hint
              ? `Nombre del archivo del diseño (úsalo como referencia del tema): "${item.hint}"`
              : null,
            imageHash: item.hash,
          },
        );
        await this.itemsRepository.update(item.id, {
          status: 'done',
          designIds: designs.map((d) => d.id),
          errorMessage: null,
        });
      } catch (err) {
        await this.itemsRepository.update(item.id, {
          status: 'failed',
          errorMessage: (err as Error).message ?? 'Error desconocido',
        });
      }
    }

    await this.importsRepository.update(id, { status: 'completed' });
    // El zip ya no hace falta: las imágenes están en Cloudinary.
    await this.removeTempDir(id);
  }

  /**
   * Pide ordenar los colores de cada imagen para estos productos (base +
   * compatibles). Se calcula en segundo plano; solo lo que falte.
   */
  async requestRanking(
    id: string,
    dto: RankImportColorsDto,
  ): Promise<DesignImportView> {
    const imp = await this.getImport(id);
    if (imp.status !== 'review') {
      throw new ConflictException('Solo se puede durante la revisión');
    }
    await this.importsRepository.update(id, {
      rankingProductIds: dto.productIds,
      ranking: true,
    });
    await this.queue.add('rank', { type: 'rank', importId: id });
    return this.findOne(id);
  }

  /** Job: ordena los colores de las imágenes listas que lo necesiten. */
  async runRank(id: string): Promise<void> {
    // Si ya hay un job de esta carga, ese recogerá los productos nuevos.
    if (this.rankingNow.has(id)) return;
    this.rankingNow.add(id);
    try {
      // Por si un job anterior lo apagó justo antes de esta petición.
      await this.importsRepository.update(id, { ranking: true });
      for (;;) {
        const imp = await this.importsRepository.findOne({ where: { id } });
        if (!imp) return;
        const productIds = imp.rankingProductIds ?? [];
        if (imp.status !== 'review' || productIds.length === 0) break;

        const products = await this.productsRepository.find({
          where: { id: In(productIds) },
          relations: { colors: true },
        });
        const items = await this.itemsRepository.find({
          where: { importId: id, status: 'ready' },
          order: { position: 'ASC' },
        });
        const missing = items.filter((item) =>
          products.some((p) => !(p.id in (item.colorRanking ?? {}))),
        );
        if (missing.length === 0) break;

        for (let i = 0; i < missing.length; i += RANK_CONCURRENCY) {
          await Promise.all(
            missing.slice(i, i + RANK_CONCURRENCY).map(async (item) => {
              const ranking = { ...(item.colorRanking ?? {}) };
              const palette = await this.colorRanking.getPalette(item.imageUrl!);
              for (const product of products) {
                if (product.id in ranking) continue;
                ranking[product.id] = await this.colorRanking.rank(
                  item.imageUrl!,
                  product,
                  palette,
                );
              }
              await this.itemsRepository.update(item.id, {
                colorRanking: ranking,
              });
            }),
          );
        }
      }
    } catch (err) {
      this.logger.error(`Carga ${id}: error al ordenar colores`, err as Error);
    } finally {
      this.rankingNow.delete(id);
      await this.importsRepository.update(id, { ranking: false });
    }
  }

  /**
   * Payload de generación de una imagen: la ajusta (sin deformar, centrada)
   * dentro de la caja plantilla del área principal.
   */
  private buildGenerateDto(
    settings: DesignImportSettings,
    item: DesignImportItem,
  ): GenerateDesignDto {
    const t = settings.template;
    const iw = item.width || 1;
    const ih = item.height || 1;
    const scale = Math.min(t.widthPx / iw, t.heightPx / ih);
    const w = iw * scale;
    const h = ih * scale;
    return {
      productId: settings.productId,
      mainPrintAreaId: settings.mainPrintAreaId ?? undefined,
      hasCopyright: item.hasCopyright ?? settings.hasCopyright,
      // Colores de esta imagen: recomendados (sin los de bajo contraste) o
      // los elegidos a mano, siempre dentro de los habilitados en la carga.
      colorIds: effectiveColorIds(
        settings.colorIds,
        item.colorRanking?.[settings.productId],
        item.colorOverrides?.[settings.productId],
      ),
      compatibleProducts: settings.compatibleProducts.map((t) => ({
        ...t,
        colorIds: effectiveColorIds(
          t.colorIds,
          item.colorRanking?.[t.productId],
          item.colorOverrides?.[t.productId],
        ),
      })),
      placements: [
        {
          printAreaId: t.smartObjectUuid,
          imageUrl: item.imageUrl!,
          imagePublicId: item.imagePublicId ?? undefined,
          svgUrl: item.svgUrl ?? undefined,
          xMm: t.xPx + (t.widthPx - w) / 2,
          yMm: t.yPx + (t.heightPx - h) / 2,
          widthMm: w,
          heightMm: h,
          rotation: t.rotation,
          authorAreaWidthPx: t.areaWidthPx,
          authorAreaHeightPx: t.areaHeightPx,
          zIndex: 0,
        },
      ],
    };
  }

  /**
   * Reintenta lo fallido: en revisión, vuelve a subir las imágenes con
   * error; al terminar, vuelve a crear los diseños fallidos.
   */
  async retry(id: string): Promise<DesignImportView> {
    const imp = await this.getImport(id);
    if (imp.status === 'review' || imp.status === 'failed') {
      const zipExists = await stat(this.zipPathOf(id)).then(
        () => true,
        () => false,
      );
      if (!zipExists) {
        throw new BadRequestException(
          'El zip ya no está en el servidor; elimina esta carga y vuelve a subirlo',
        );
      }
      await this.itemsRepository.update(
        { importId: id, status: 'error' },
        { status: 'pending', errorMessage: null, included: true },
      );
      await this.importsRepository.update(id, {
        status: 'extracting',
        errorMessage: null,
      });
      await this.queue.add('extract', { type: 'extract', importId: id });
      return this.findOne(id);
    }
    if (imp.status === 'completed') {
      const result = await this.itemsRepository.update(
        { importId: id, status: 'failed' },
        { status: 'queued', errorMessage: null },
      );
      if (!result.affected) {
        throw new BadRequestException('No hay imágenes fallidas que reintentar');
      }
      await this.importsRepository.update(id, { status: 'generating' });
      await this.queue.add('generate', { type: 'generate', importId: id });
      return this.findOne(id);
    }
    throw new ConflictException('La carga está en proceso; espera a que termine');
  }

  // ---------------------------------------------------------------------
  // Consulta y borrado
  // ---------------------------------------------------------------------

  async findAll(): Promise<DesignImportView[]> {
    const imports = await this.importsRepository.find({
      relations: { items: true },
      order: { createdAt: 'DESC' },
      take: 20,
    });
    return Promise.all(imports.map((imp) => this.toView(imp, false)));
  }

  async findOne(id: string): Promise<DesignImportView> {
    const imp = await this.importsRepository.findOne({
      where: { id },
      relations: { items: true },
    });
    if (!imp) throw new NotFoundException('Carga no encontrada');
    return this.toView(imp, true);
  }

  /**
   * Elimina la carga, su zip temporal y las imágenes subidas que no llegaron
   * a usarse en ningún diseño. Los diseños ya creados no se tocan.
   */
  async remove(id: string): Promise<void> {
    const imp = await this.importsRepository.findOne({
      where: { id },
      relations: { items: true },
    });
    if (!imp) throw new NotFoundException('Carga no encontrada');
    if (imp.status === 'extracting' || imp.status === 'generating') {
      throw new ConflictException('La carga está en proceso; espera a que termine');
    }
    for (const item of imp.items ?? []) {
      if (item.imagePublicId && item.designIds.length === 0) {
        await this.cloudinaryService
          .deleteByPublicId(item.imagePublicId)
          .catch(() => undefined);
      }
    }
    await this.removeTempDir(id);
    await this.importsRepository.delete(id);
  }

  private async toView(
    imp: DesignImport,
    withItems: boolean,
  ): Promise<DesignImportView> {
    const items = [...(imp.items ?? [])].sort((a, b) => a.position - b.position);
    const count = (fn: (i: DesignImportItem) => boolean) =>
      items.filter(fn).length;
    return {
      id: imp.id,
      status: imp.status,
      fileName: imp.fileName,
      fileSize: imp.fileSize,
      totalChunks: imp.totalChunks,
      chunkSize: BULK_CHUNK_BYTES,
      receivedChunks:
        imp.status === 'uploading' ? await this.receivedChunks(imp.id) : [],
      ignoredFiles: imp.ignoredFiles ?? [],
      settings: imp.settings,
      rankingProductIds: imp.rankingProductIds ?? [],
      ranking: imp.ranking,
      errorMessage: imp.errorMessage,
      createdAt: imp.createdAt,
      updatedAt: imp.updatedAt,
      counts: {
        total: items.length,
        pending: count((i) => i.status === 'pending'),
        ready: count((i) => i.status === 'ready'),
        error: count((i) => i.status === 'error'),
        duplicates: count(
          (i) => !!i.duplicateOfItemId || !!i.duplicateOfDesignId,
        ),
        included: count((i) => i.included && i.status !== 'error'),
        queued: count((i) => i.status === 'queued'),
        done: count((i) => i.status === 'done'),
        failed: count((i) => i.status === 'failed'),
        rankPending: count(
          (i) =>
            i.status === 'ready' &&
            (imp.rankingProductIds ?? []).some(
              (pid) => !(pid in (i.colorRanking ?? {})),
            ),
        ),
      },
      items: withItems ? items : undefined,
    };
  }

  private async getImport(id: string): Promise<DesignImport> {
    const imp = await this.importsRepository.findOne({ where: { id } });
    if (!imp) throw new NotFoundException('Carga no encontrada');
    return imp;
  }

  private async failImport(id: string, message: string): Promise<void> {
    await this.importsRepository.update(id, {
      status: 'failed',
      errorMessage: message,
    });
  }

  private async receivedChunks(id: string): Promise<number[]> {
    const names = await readdir(this.dirOf(id)).catch(() => [] as string[]);
    return names
      .map((name) => /^chunk-(\d+)$/.exec(name)?.[1])
      .filter((n): n is string => n !== undefined)
      .map(Number)
      .sort((a, b) => a - b);
  }

  private dirOf(id: string): string {
    return join(getUploadLimits().tmpRoot, id);
  }

  private zipPathOf(id: string): string {
    return join(this.dirOf(id), 'upload.zip');
  }

  private async removeTempDir(id: string): Promise<void> {
    await rm(this.dirOf(id), { recursive: true, force: true }).catch(
      () => undefined,
    );
  }
}
