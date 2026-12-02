import { Injectable, NotFoundException } from '@nestjs/common';
import { InjectRepository } from '@nestjs/typeorm';
import { DataSource, Repository } from 'typeorm';
import { Customer } from '../customers/entities/customer.entity';
import { StoresService } from '../stores/stores.service';
import { CustomerFavorite } from './entities/customer-favorite.entity';

/** Máximo de favoritos por cliente. */
export const MAX_FAVORITES = 200;

export interface FavoriteInsights {
  /** Total de diseños guardados (suma de todos). */
  totalSaves: number;
  designs: {
    id: string;
    name: string;
    code: string | null;
    coverImageUrl: string | null;
    saves: number;
  }[];
}

/**
 * Favoritos: los de clientes con sesión se guardan en su cuenta (por
 * tienda); los de visitantes viven en su dispositivo y aquí solo suman al
 * contador de la métrica (store_design_favorites).
 */
@Injectable()
export class FavoritesService {
  constructor(
    @InjectRepository(CustomerFavorite)
    private readonly favoritesRepository: Repository<CustomerFavorite>,
    @InjectRepository(Customer)
    private readonly customersRepository: Repository<Customer>,
    private readonly storesService: StoresService,
    private readonly dataSource: DataSource,
  ) {}

  /** Ids de favoritos del cliente, del más reciente al más antiguo. */
  async list(customerId: string): Promise<string[]> {
    const rows = await this.favoritesRepository.find({
      where: { customerId },
      order: { createdAt: 'DESC' },
      select: { designId: true },
    });
    return rows.map((r) => r.designId);
  }

  async add(customerId: string, designId: string): Promise<string[]> {
    const storeId = await this.storeOf(customerId);
    await this.assertDesign(designId);
    const count = await this.favoritesRepository.count({ where: { customerId } });
    if (count < MAX_FAVORITES) {
      const inserted: unknown[] = await this.dataSource.query(
        `INSERT INTO customer_favorites (customer_id, design_id, created_at)
         VALUES ($1, $2, now()) ON CONFLICT DO NOTHING RETURNING design_id`,
        [customerId, designId],
      );
      if (inserted.length) await this.bump(storeId, designId, 1);
    }
    return this.list(customerId);
  }

  async remove(customerId: string, designId: string): Promise<string[]> {
    const storeId = await this.storeOf(customerId);
    const result = await this.favoritesRepository.delete({ customerId, designId });
    if (result.affected) await this.bump(storeId, designId, -1);
    return this.list(customerId);
  }

  /**
   * Suma a la cuenta los favoritos que tenía en el dispositivo (al iniciar
   * sesión). No cuentan de nuevo en la métrica: ya contaron como visitante.
   */
  async merge(customerId: string, designIds: string[]): Promise<string[]> {
    await this.storeOf(customerId);
    const existing = await this.favoritesRepository.count({ where: { customerId } });
    const room = Math.max(0, MAX_FAVORITES - existing);
    const ids = [...new Set(designIds)].slice(0, room);
    if (ids.length) {
      // Conserva el orden del dispositivo (el primero es el más reciente).
      await this.dataSource.query(
        `INSERT INTO customer_favorites (customer_id, design_id, created_at)
         SELECT $1, x.id, now() - (x.ord || ' seconds')::interval
           FROM unnest($2::uuid[]) WITH ORDINALITY AS x(id, ord)
           JOIN designs d ON d.id = x.id
         ON CONFLICT DO NOTHING`,
        [customerId, ids],
      );
    }
    return this.list(customerId);
  }

  /** Evento de un visitante sin cuenta (solo métrica). */
  async guestEvent(
    storeSlug: string | undefined,
    designId: string,
    action: 'add' | 'remove',
  ): Promise<void> {
    if (!storeSlug) return;
    const store = await this.storesService.findActiveBySlug(storeSlug);
    if (!store) return;
    const [design] = await this.dataSource.query(
      `SELECT 1 FROM designs WHERE id = $1`,
      [designId],
    );
    if (!design) return;
    await this.bump(store.id, designId, action === 'add' ? 1 : -1);
  }

  /** Diseños más guardados en una tienda. */
  async insights(storeId: string): Promise<FavoriteInsights> {
    const rows: {
      id: string;
      name: string;
      code: string | null;
      cover: string | null;
      saves: number;
    }[] = await this.dataSource.query(
      `SELECT d.id, COALESCE(s.title, d.name) AS name, d.code, f.saves,
              (SELECT r.image_url FROM design_renders r
                WHERE r.design_id = d.id AND r.status = 'done' AND r.image_url IS NOT NULL
                ORDER BY r.position LIMIT 1) AS cover
         FROM store_design_favorites f
         JOIN designs d ON d.id = f.design_id
         LEFT JOIN design_seo s ON s.design_id = d.id
        WHERE f.store_id = $1 AND f.saves > 0
        ORDER BY f.saves DESC, d.created_at DESC
        LIMIT 50`,
      [storeId],
    );
    const [total]: { n: string | null }[] = await this.dataSource.query(
      `SELECT sum(saves) AS n FROM store_design_favorites WHERE store_id = $1 AND saves > 0`,
      [storeId],
    );
    return {
      totalSaves: Number(total?.n ?? 0),
      designs: rows.map((r) => ({
        id: r.id,
        name: r.name,
        code: r.code,
        coverImageUrl: r.cover,
        saves: Number(r.saves),
      })),
    };
  }

  /** Sube o baja el contador (nunca por debajo de 0). */
  private async bump(storeId: string, designId: string, delta: 1 | -1): Promise<void> {
    await this.dataSource.query(
      `INSERT INTO store_design_favorites (store_id, design_id, saves, updated_at)
       VALUES ($1, $2, GREATEST($3, 0), now())
       ON CONFLICT (store_id, design_id) DO UPDATE
         SET saves = GREATEST(store_design_favorites.saves + $3, 0), updated_at = now()`,
      [storeId, designId, delta],
    );
  }

  private async storeOf(customerId: string): Promise<string> {
    const customer = await this.customersRepository.findOne({
      where: { id: customerId },
      select: { id: true, storeId: true },
    });
    if (!customer) throw new NotFoundException('Cliente no encontrado');
    return customer.storeId;
  }

  private async assertDesign(designId: string): Promise<void> {
    const [row] = await this.dataSource.query(
      `SELECT 1 FROM designs WHERE id = $1 AND status = 'ready'`,
      [designId],
    );
    if (!row) throw new NotFoundException('Diseño no encontrado');
  }
}
