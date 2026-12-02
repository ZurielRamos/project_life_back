/**
 * Reglas de publicación de diseños en una tienda, como SQL reutilizable.
 * Alias esperados: `st` (stores) y `d` (designs); el producto del diseño
 * debe estar publicado en la tienda (store_products), lo que el llamador
 * garantiza con su JOIN.
 *
 * Por producto hay dos modos:
 *  - "todos" (product_id en all_designs_product_ids): se publican todos sus
 *    diseños, también los nuevos, salvo las excepciones
 *    (store_design_exclusions).
 *  - "elegidos": solo los diseños elegidos uno a uno (store_designs).
 */

/** true si el producto del diseño está en modo "todos". */
export const STORE_ALL_MODE_SQL = `(st.all_designs_product_ids ? d.product_id::text)`;

/** Elegido para publicarse (según el modo), sin mirar el copyright. */
export const STORE_SELECTED_SQL = `(CASE WHEN ${STORE_ALL_MODE_SQL}
  THEN NOT EXISTS (SELECT 1 FROM store_design_exclusions x
                    WHERE x.store_id = st.id AND x.design_id = d.id)
  ELSE EXISTS (SELECT 1 FROM store_designs sd
                WHERE sd.store_id = st.id AND sd.design_id = d.id)
END)`;

/** Bloqueado por copyright en esta tienda. */
export const STORE_COPYRIGHT_BLOCKED_SQL = `(st.hide_copyrighted AND d.has_copyright)`;

/** Visible en la tienda: elegido y no bloqueado por copyright. */
export const STORE_PUBLISHED_SQL = `(${STORE_SELECTED_SQL} AND NOT ${STORE_COPYRIGHT_BLOCKED_SQL})`;
