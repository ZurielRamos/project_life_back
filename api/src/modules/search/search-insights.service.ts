import { Injectable } from '@nestjs/common';
import { DataSource } from 'typeorm';
import { SearchIndexService } from './search-index.service';
import { normalizeQuery } from './search-text';

export interface SearchInsights {
  days: number;
  totals: { searches: number; zeroResults: number; withClick: number };
  /** Más buscadas: veces, resultados promedio y búsquedas con clic. */
  top: { query: string; searches: number; avgResults: number; clicks: number }[];
  /** Sin resultados: lo que los clientes buscan y no encuentran. */
  zero: { query: string; searches: number; lastAt: string }[];
}

/**
 * Registro de búsquedas de las tiendas (solo texto, tienda y fecha; nada
 * del cliente) y métricas para el admin.
 */
@Injectable()
export class SearchInsightsService {
  constructor(
    private readonly dataSource: DataSource,
    private readonly index: SearchIndexService,
  ) {}

  /** Registra una búsqueda; devuelve su id (para asociar el clic). */
  async log(storeId: string | null, query: string, results: number): Promise<string | null> {
    try {
      await this.index.ensureSchema();
      const [row]: { id: string }[] = await this.dataSource.query(
        `INSERT INTO search_logs (store_id, query, query_norm, results)
         VALUES ($1, $2, $3, $4) RETURNING id`,
        [storeId, query.slice(0, 200), normalizeQuery(query), results],
      );
      return row?.id ?? null;
    } catch {
      return null; // el registro nunca debe romper la búsqueda
    }
  }

  /** Primer clic sobre un resultado de la búsqueda. */
  async click(searchId: string, designId: string, position: number): Promise<void> {
    await this.dataSource.query(
      `UPDATE search_logs
          SET clicked_design_id = $2, clicked_position = $3, clicked_at = now()
        WHERE id = $1 AND clicked_design_id IS NULL
          AND created_at > now() - interval '1 day'`,
      [searchId, designId, Math.max(0, Math.min(10000, Math.floor(position)))],
    );
  }

  async insights(storeId: string, days = 30): Promise<SearchInsights> {
    await this.index.ensureSchema();
    const since = `now() - make_interval(days => $2)`;
    const [totals]: { searches: string; zero: string; clicks: string }[] =
      await this.dataSource.query(
        `SELECT count(*) AS searches,
                count(*) FILTER (WHERE results = 0) AS zero,
                count(*) FILTER (WHERE clicked_design_id IS NOT NULL) AS clicks
           FROM search_logs WHERE store_id = $1 AND created_at > ${since}`,
        [storeId, days],
      );
    const top: { query: string; searches: string; avg: string; clicks: string }[] =
      await this.dataSource.query(
        `SELECT min(query) AS query, count(*) AS searches, round(avg(results)) AS avg,
                count(*) FILTER (WHERE clicked_design_id IS NOT NULL) AS clicks
           FROM search_logs WHERE store_id = $1 AND created_at > ${since}
          GROUP BY query_norm ORDER BY count(*) DESC LIMIT 30`,
        [storeId, days],
      );
    const zero: { query: string; searches: string; last: Date }[] =
      await this.dataSource.query(
        `SELECT min(query) AS query, count(*) AS searches, max(created_at) AS last
           FROM search_logs
          WHERE store_id = $1 AND created_at > ${since} AND results = 0
          GROUP BY query_norm ORDER BY count(*) DESC, max(created_at) DESC LIMIT 30`,
        [storeId, days],
      );
    return {
      days,
      totals: {
        searches: Number(totals?.searches ?? 0),
        zeroResults: Number(totals?.zero ?? 0),
        withClick: Number(totals?.clicks ?? 0),
      },
      top: top.map((t) => ({
        query: t.query,
        searches: Number(t.searches),
        avgResults: Number(t.avg),
        clicks: Number(t.clicks),
      })),
      zero: zero.map((z) => ({
        query: z.query,
        searches: Number(z.searches),
        lastAt: new Date(z.last).toISOString(),
      })),
    };
  }
}
