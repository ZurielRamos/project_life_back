import {
  BadRequestException,
  Injectable,
  Logger,
  NotFoundException,
} from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, In, Repository } from 'typeorm';
import { AiService } from '../../ai/ai.service';
import { SearchIndexService } from '../../search/search-index.service';
import { Design } from '../entities/design.entity';
import {
  Collection,
  cleanCollectionName,
  collectionSlug,
} from './collection.entity';

export interface CollectionView {
  id: string;
  name: string;
  slug: string;
  designCount: number;
}

/** Colecciones que se pasan a la IA como "existentes" (las más usadas). */
const MAX_EXISTING_FOR_AI = 300;

@Injectable()
export class CollectionsService {
  private readonly logger = new Logger(CollectionsService.name);
  private backfilling = false;

  constructor(
    @InjectRepository(Collection)
    private readonly collectionsRepository: Repository<Collection>,
    @InjectRepository(Design)
    private readonly designsRepository: Repository<Design>,
    private readonly dataSource: DataSource,
    private readonly aiService: AiService,
    private readonly configService: ConfigService,
    private readonly searchIndex: SearchIndexService,
  ) {}

  /** Reindexa (búsqueda) los diseños de una colección. */
  private async reindexCollection(collectionId: string): Promise<void> {
    const rows: { design_id: string }[] = await this.dataSource.query(
      `SELECT design_id FROM design_collections WHERE collection_id = $1`,
      [collectionId],
    );
    await this.searchIndex
      .enqueue(rows.map((r) => r.design_id))
      .catch(() => undefined);
  }

  /** Todas las colecciones con su nº de diseños (más usadas primero). */
  async findAll(): Promise<CollectionView[]> {
    const rows: { id: string; name: string; slug: string; n: string }[] =
      await this.dataSource.query(
        `SELECT c.id, c.name, c.slug, count(dc.design_id) AS n
           FROM collections c
           LEFT JOIN design_collections dc ON dc.collection_id = c.id
          GROUP BY c.id
          ORDER BY count(dc.design_id) DESC, c.name ASC`,
      );
    return rows.map((r) => ({
      id: r.id,
      name: r.name,
      slug: r.slug,
      designCount: Number(r.n),
    }));
  }

  /**
   * Renombra una colección. Si ya existe otra con ese nombre, las fusiona:
   * sus diseños pasan a la existente y esta se elimina.
   */
  async rename(id: string, name: string): Promise<CollectionView> {
    const collection = await this.collectionsRepository.findOne({
      where: { id },
    });
    if (!collection) throw new NotFoundException('Colección no encontrada');
    const clean = cleanCollectionName(name);
    const slug = collectionSlug(clean);
    if (!slug) throw new BadRequestException('Nombre de colección inválido');

    const other = await this.collectionsRepository.findOne({
      where: { slug },
    });
    if (other && other.id !== id) {
      const moved: { design_id: string }[] = await this.dataSource.query(
        `SELECT design_id FROM design_collections WHERE collection_id = $1`,
        [id],
      );
      await this.dataSource.transaction(async (manager) => {
        await manager.query(
          `INSERT INTO design_collections (design_id, collection_id)
           SELECT design_id, $2 FROM design_collections WHERE collection_id = $1
           ON CONFLICT DO NOTHING`,
          [id, other.id],
        );
        await manager.delete(Collection, id);
      });
      await this.searchIndex
        .enqueue(moved.map((r) => r.design_id))
        .catch(() => undefined);
      return this.viewOf(other.id);
    }
    await this.collectionsRepository.update(id, { name: clean, slug });
    await this.reindexCollection(id);
    return this.viewOf(id);
  }

  async remove(id: string): Promise<void> {
    const affected: { design_id: string }[] = await this.dataSource.query(
      `SELECT design_id FROM design_collections WHERE collection_id = $1`,
      [id],
    );
    const result = await this.collectionsRepository.delete(id);
    if (!result.affected) throw new NotFoundException('Colección no encontrada');
    await this.searchIndex
      .enqueue(affected.map((r) => r.design_id))
      .catch(() => undefined);
  }

  /** Reemplaza a mano las colecciones de un diseño (por nombre). */
  async setForDesign(designId: string, names: string[]): Promise<Collection[]> {
    const exists = await this.designsRepository.exists({
      where: { id: designId },
    });
    if (!exists) throw new NotFoundException('Diseño no encontrado');
    const collections = await this.resolveNames(names);
    await this.replaceLinks(designId, collections.map((c) => c.id));
    await this.searchIndex.enqueue([designId]).catch(() => undefined);
    return collections;
  }

  /**
   * Asigna colecciones con IA a partir del SEO del diseño. No hace nada si
   * el diseño no tiene SEO o ya tiene colecciones (salvo `force`).
   * Best-effort: los errores se registran y no se propagan.
   * Devuelve si asignó, si no hacía falta o si falló.
   */
  async autoAssign(
    designId: string,
    force = false,
  ): Promise<'assigned' | 'skipped' | 'failed'> {
    if (!this.configService.get('OPENROUTER_API_KEY')) return 'skipped';
    try {
      const design = await this.designsRepository.findOne({
        where: { id: designId },
        relations: { seo: true, product: true, collections: true },
      });
      if (!design?.seo) return 'skipped';
      if (!force && (design.collections ?? []).length > 0) return 'skipped';

      const existing = await this.findAll();
      const names = await this.aiService.suggestCollections({
        title: design.seo.title,
        description: design.seo.description ?? '',
        keywords: design.seo.keywords ?? [],
        productName: design.product?.name ?? '',
        existing: existing.slice(0, MAX_EXISTING_FOR_AI).map((c) => c.name),
      });
      if (names.length === 0) return 'failed';
      const collections = await this.resolveNames(names);
      await this.replaceLinks(designId, collections.map((c) => c.id));
      await this.searchIndex.enqueue([designId]).catch(() => undefined);
      return 'assigned';
    } catch (err) {
      this.logger.warn(
        `No se pudieron asignar colecciones al diseño ${designId}: ${
          (err as Error).message
        }`,
      );
      return 'failed';
    }
  }

  /**
   * Asigna colecciones a todos los diseños listos que aún no tienen
   * ninguna (uno a uno). Devuelve cuántos se procesaron.
   */
  async backfill(): Promise<number> {
    if (this.backfilling || !this.configService.get('OPENROUTER_API_KEY')) {
      return 0;
    }
    this.backfilling = true;
    try {
      const rows: { id: string }[] = await this.dataSource.query(
        `SELECT d.id FROM designs d
           JOIN design_seo s ON s.design_id = d.id
          WHERE d.status = 'ready'
            AND NOT EXISTS (SELECT 1 FROM design_collections dc WHERE dc.design_id = d.id)
          ORDER BY d.created_at ASC`,
      );
      // Si la IA falla varias veces seguidas (p. ej. modelo retirado o sin
      // saldo), se detiene: reintentar con todos solo llena el log.
      const MAX_CONSECUTIVE_FAILURES = 3;
      let assigned = 0;
      let failedInRow = 0;
      for (const row of rows) {
        const result = await this.autoAssign(row.id);
        if (result === 'assigned') assigned++;
        failedInRow = result === 'failed' ? failedInRow + 1 : 0;
        if (failedInRow >= MAX_CONSECUTIVE_FAILURES) {
          this.logger.error(
            `Asignación de colecciones detenida: ${MAX_CONSECUTIVE_FAILURES} fallos seguidos de la IA. ` +
              'Revisa OPENROUTER_TEXT_MODEL y la clave/saldo de OpenRouter; se reintenta al reiniciar o con "Asignar con IA".',
          );
          break;
        }
      }
      if (rows.length > 0) {
        this.logger.log(
          `Colecciones asignadas a ${assigned} de ${rows.length} diseño(s) sin colección`,
        );
      }
      return assigned;
    } finally {
      this.backfilling = false;
    }
  }

  /** Nº de diseños listos sin colección (para mostrar en el admin). */
  async countWithout(): Promise<number> {
    const [row]: { n: string }[] = await this.dataSource.query(
      `SELECT count(*) AS n FROM designs d
        WHERE d.status = 'ready'
          AND NOT EXISTS (SELECT 1 FROM design_collections dc WHERE dc.design_id = d.id)`,
    );
    return Number(row?.n ?? 0);
  }

  /** Busca o crea las colecciones por nombre (sin duplicados por slug). */
  private async resolveNames(names: string[]): Promise<Collection[]> {
    const bySlug = new Map<string, string>();
    for (const raw of names) {
      const name = cleanCollectionName(raw);
      const slug = collectionSlug(name);
      if (slug && !bySlug.has(slug)) bySlug.set(slug, name);
    }
    if (bySlug.size === 0) return [];
    // Inserción idempotente: si otra petición la creó a la vez, no falla.
    for (const [slug, name] of bySlug) {
      await this.dataSource.query(
        `INSERT INTO collections (id, name, slug, created_at)
         VALUES (uuid_generate_v4(), $1, $2, now())
         ON CONFLICT (slug) DO NOTHING`,
        [name, slug],
      );
    }
    const found = await this.collectionsRepository.find({
      where: { slug: In([...bySlug.keys()]) },
    });
    // Conserva el orden pedido (relevancia).
    const order = [...bySlug.keys()];
    return found.sort((a, b) => order.indexOf(a.slug) - order.indexOf(b.slug));
  }

  private async replaceLinks(designId: string, ids: string[]): Promise<void> {
    await this.dataSource.transaction(async (manager) => {
      await manager.query(
        `DELETE FROM design_collections WHERE design_id = $1`,
        [designId],
      );
      if (ids.length > 0) {
        await manager.query(
          `INSERT INTO design_collections (design_id, collection_id)
           SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
          [designId, ids],
        );
      }
    });
  }

  private async viewOf(id: string): Promise<CollectionView> {
    const view = (await this.findAll()).find((c) => c.id === id);
    if (!view) throw new NotFoundException('Colección no encontrada');
    return view;
  }
}
