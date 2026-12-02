import type { DesignFiltersDto } from './dto/list-designs.dto';

/**
 * Construye el WHERE (SQL parametrizado) de los filtros de diseños. Asume
 * los alias `d` (designs) y `s` (design_seo, LEFT JOIN). Los parámetros se
 * añaden a `params` y se numeran a continuación de los que ya tenga.
 */
export function designFilterSql(
  filters: DesignFiltersDto,
  params: unknown[],
): string {
  const where: string[] = [];
  const add = (value: unknown) => {
    params.push(value);
    return `$${params.length}`;
  };

  const q = filters.q?.trim();
  if (q) {
    const like = add(`%${q.replace(/[\\%_]/g, (c) => `\\${c}`)}%`);
    const exact = add(q);
    where.push(`(
      d.name ILIKE ${like}
      OR d.code = ${exact}
      OR s.title ILIKE ${like}
      OR s.keywords::text ILIKE ${like}
      OR EXISTS (
        SELECT 1 FROM design_collections dcq
          JOIN collections cq ON cq.id = dcq.collection_id
         WHERE dcq.design_id = d.id AND cq.name ILIKE ${like}
      )
    )`);
  }
  if (filters.ids?.length) where.push(`d.id = ANY(${add(filters.ids)}::uuid[])`);
  if (filters.productId) where.push(`d.product_id = ${add(filters.productId)}`);
  if (filters.collectionId) {
    where.push(
      `EXISTS (SELECT 1 FROM design_collections dcf
                WHERE dcf.design_id = d.id AND dcf.collection_id = ${add(filters.collectionId)})`,
    );
  }
  if (filters.status) where.push(`d.status = ${add(filters.status)}`);
  if (filters.copyright) {
    where.push(`d.has_copyright = ${add(filters.copyright === 'yes')}`);
  }
  if (filters.from) where.push(`d.created_at >= ${add(filters.from)}::date`);
  if (filters.to) {
    where.push(`d.created_at < (${add(filters.to)}::date + interval '1 day')`);
  }
  return where.length ? where.join(' AND ') : 'TRUE';
}

/**
 * Columnas comunes de un diseño en listados: portada (primer render
 * logrado), si es editable (tiene SVG) y sus colecciones.
 */
export const DESIGN_LIST_COLUMNS = `
  d.id, d.name, d.code, d.status, d.product_id, p.name AS product_name,
  d.has_copyright, d.created_at, d.updated_at,
  (SELECT r.image_url FROM design_renders r
    WHERE r.design_id = d.id AND r.status = 'done' AND r.image_url IS NOT NULL
    ORDER BY r.position ASC LIMIT 1) AS cover,
  EXISTS (SELECT 1 FROM design_placements pl
           WHERE pl.design_id = d.id AND pl.svg_url IS NOT NULL) AS editable,
  EXISTS (SELECT 1 FROM design_seo sq
           WHERE sq.design_id = d.id AND sq.slug IS NOT NULL AND sq.slug <> '') AS has_seo,
  COALESCE((SELECT json_agg(json_build_object('id', c.id, 'name', c.name) ORDER BY c.name)
              FROM design_collections dc JOIN collections c ON c.id = dc.collection_id
             WHERE dc.design_id = d.id), '[]'::json) AS collections`;

export interface DesignListRow {
  id: string;
  name: string;
  code: string | null;
  status: 'draft' | 'generating' | 'ready' | 'failed';
  product_id: string;
  product_name: string | null;
  has_copyright: boolean;
  created_at: Date;
  updated_at: Date;
  cover: string | null;
  editable: boolean;
  has_seo: boolean;
  collections: { id: string; name: string }[];
  total?: string;
}
