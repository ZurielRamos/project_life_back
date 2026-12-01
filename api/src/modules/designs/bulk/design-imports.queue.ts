/** Cola de la carga masiva de diseños (descompresión, colores y generación). */
export const DESIGN_IMPORT_QUEUE = 'design-imports';

export type DesignImportJob =
  | { type: 'extract'; importId: string }
  | { type: 'rank'; importId: string }
  | { type: 'generate'; importId: string };
