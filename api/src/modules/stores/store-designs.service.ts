import {
  BadRequestException,
  Injectable,
  NotFoundException,
} from '@nestjs/common';
import { DataSource } from 'typeorm';
import {
  DESIGN_LIST_COLUMNS,
  designFilterSql,
  type DesignListRow,
} from '../designs/design-filters';
import {
  toDesignSummary,
  type DesignSummary,
} from '../designs/designs.service';
import {
  BulkStoreDesignsDto,
  ListStoreDesignsDto,
  StoreDesignFiltersDto,
} from './dto/store-designs.dto';
import {
  STORE_ALL_MODE_SQL,
  STORE_COPYRIGHT_BLOCKED_SQL,
  STORE_PUBLISHED_SQL,
  STORE_SELECTED_SQL,
} from './store-publication';

/** Un diseño en el listado de una tienda, con su estado de publicación. */
export interface StoreDesignItem extends DesignSummary {
  /** Visible en la tienda. */
  published: boolean;
  /** Modo del producto: "all" (todos con excepciones) o "picked". */
  mode: 'all' | 'picked';
  /** Elegido, pero oculto porque la tienda oculta el copyright. */
  copyrightBlocked: boolean;
}

/** Diseños listos de los productos publicados en la tienda. */
const BASE_FROM = `
  FROM stores st
  JOIN store_products sp ON sp.store_id = st.id
  JOIN designs d ON d.product_id = sp.product_id
  JOIN products p ON p.id = d.product_id
  LEFT JOIN design_seo s ON s.design_id = d.id`;

/**
 * Diseños de una tienda a escala: listado paginado con filtros y acciones
 * en bloque (publicar/ocultar) sobre una selección o un filtro completo.
 */
@Injectable()
export class StoreDesignsService {
  constructor(private readonly dataSource: DataSource) {}

  async list(
    storeId: string,
    query: ListStoreDesignsDto,
  ): Promise<{
    items: StoreDesignItem[];
    total: number;
    summary: { designs: number; published: number };
  }> {
    await this.assertStore(storeId);
    const params: unknown[] = [storeId];
    const where = this.whereFor(query, params);
    const limit = query.limit ?? 50;
    const offset = query.offset ?? 0;
    params.push(limit, offset);

    const rows: (DesignListRow & {
      all_mode: boolean;
      selected: boolean;
      copyright_blocked: boolean;
    })[] = await this.dataSource.query(
      `SELECT ${DESIGN_LIST_COLUMNS},
              ${STORE_ALL_MODE_SQL} AS all_mode,
              ${STORE_SELECTED_SQL} AS selected,
              ${STORE_COPYRIGHT_BLOCKED_SQL} AS copyright_blocked,
              count(*) OVER() AS total
       ${BASE_FROM}
       WHERE ${where}
       ORDER BY d.created_at DESC
       LIMIT $${params.length - 1} OFFSET $${params.length}`,
      params,
    );

    const [summary]: { designs: string; published: string }[] =
      await this.dataSource.query(
        `SELECT count(*) AS designs,
                count(*) FILTER (WHERE ${STORE_PUBLISHED_SQL}) AS published
         ${BASE_FROM}
         WHERE st.id = $1 AND d.status = 'ready'`,
        [storeId],
      );

    return {
      total: Number(rows[0]?.total ?? 0),
      summary: {
        designs: Number(summary?.designs ?? 0),
        published: Number(summary?.published ?? 0),
      },
      items: rows.map((r) => ({
        ...toDesignSummary(r),
        mode: r.all_mode ? 'all' : 'picked',
        published: r.selected && !r.copyright_blocked,
        copyrightBlocked: r.selected && r.copyright_blocked,
      })),
    };
  }

  /**
   * Publica u oculta en bloque. En productos "todos" se quitan/añaden
   * excepciones; en productos "elegidos" se añaden/quitan elegidos.
   */
  async bulk(
    storeId: string,
    dto: BulkStoreDesignsDto,
  ): Promise<{ affected: number }> {
    await this.assertStore(storeId);
    if (!dto.ids?.length && !dto.filters) {
      throw new BadRequestException('Indica los diseños o un filtro');
    }
    const params: unknown[] = [storeId];
    let where: string;
    if (dto.ids?.length) {
      params.push(dto.ids);
      where = `st.id = $1 AND d.status = 'ready' AND d.id = ANY($2::uuid[])`;
    } else {
      where = this.whereFor(dto.filters!, params);
    }
    const targets: { id: string; all_mode: boolean }[] =
      await this.dataSource.query(
        `SELECT d.id, ${STORE_ALL_MODE_SQL} AS all_mode ${BASE_FROM} WHERE ${where}`,
        params,
      );
    const allIds = targets.filter((t) => t.all_mode).map((t) => t.id);
    const pickedIds = targets.filter((t) => !t.all_mode).map((t) => t.id);

    await this.dataSource.transaction(async (m) => {
      if (dto.action === 'publish') {
        if (allIds.length) {
          await m.query(
            `DELETE FROM store_design_exclusions
              WHERE store_id = $1 AND design_id = ANY($2::uuid[])`,
            [storeId, allIds],
          );
        }
        if (pickedIds.length) {
          await m.query(
            `INSERT INTO store_designs (store_id, design_id)
             SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
            [storeId, pickedIds],
          );
        }
      } else {
        if (allIds.length) {
          await m.query(
            `INSERT INTO store_design_exclusions (store_id, design_id)
             SELECT $1, unnest($2::uuid[]) ON CONFLICT DO NOTHING`,
            [storeId, allIds],
          );
        }
        if (pickedIds.length) {
          await m.query(
            `DELETE FROM store_designs
              WHERE store_id = $1 AND design_id = ANY($2::uuid[])`,
            [storeId, pickedIds],
          );
        }
      }
    });
    return { affected: targets.length };
  }

  /** WHERE de diseños listos de la tienda + filtros + estado. */
  private whereFor(filters: StoreDesignFiltersDto, params: unknown[]): string {
    // Solo diseños terminados: el filtro de estado del diseño no aplica.
    const { status: _status, state, ...rest } = filters;
    const parts = [
      `st.id = $1`,
      `d.status = 'ready'`,
      designFilterSql(rest, params),
    ];
    if (state === 'published') parts.push(STORE_PUBLISHED_SQL);
    if (state === 'hidden') parts.push(`NOT ${STORE_PUBLISHED_SQL}`);
    return parts.join(' AND ');
  }

  private async assertStore(storeId: string): Promise<void> {
    const [row] = await this.dataSource.query(
      `SELECT 1 FROM stores WHERE id = $1`,
      [storeId],
    );
    if (!row) throw new NotFoundException('Tienda no encontrada');
  }
}
