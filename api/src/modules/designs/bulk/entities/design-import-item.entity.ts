import {
  Column,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryGeneratedColumn,
} from 'typeorm';
import type {
  ColorOverride,
  RankedColor,
} from '../../colors/effective-colors';
import { DesignImport } from './design-import.entity';

/**
 * Estado de una imagen de la carga:
 *  - pending: falta descomprimirla y subirla.
 *  - ready: subida; lista para generar.
 *  - error: no se pudo procesar (peso, formato, Cloudinary...).
 *  - queued: incluida en la generación, a la espera.
 *  - done: diseño(s) creado(s).
 *  - failed: falló la creación del diseño.
 */
export type DesignImportItemStatus =
  | 'pending'
  | 'ready'
  | 'error'
  | 'queued'
  | 'done'
  | 'failed';

@Entity('design_import_items')
export class DesignImportItem {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Index()
  @ManyToOne(() => DesignImport, (imp) => imp.items, {
    onDelete: 'CASCADE',
    nullable: false,
  })
  @JoinColumn({ name: 'import_id' })
  import: DesignImport;

  @Column({ name: 'import_id' })
  importId: string;

  /** Orden dentro del zip (por ruta, orden natural). */
  @Column({ type: 'int' })
  position: number;

  /** Ruta del archivo dentro del zip. */
  @Column({ name: 'file_name', type: 'varchar' })
  fileName: string;

  /** Pista para el SEO sacada del nombre del archivo (null si no aporta). */
  @Column({ type: 'text', nullable: true })
  hint: string | null;

  @Column({ type: 'varchar', default: 'pending' })
  status: DesignImportItemStatus;

  /** Si se incluye al generar (los repetidos empiezan excluidos). */
  @Column({ type: 'boolean', default: true })
  included: boolean;

  /** Copyright propio de esta imagen; null = el de la carga. */
  @Column({ name: 'has_copyright', type: 'boolean', nullable: true })
  hasCopyright: boolean | null;

  @Column({ name: 'image_url', type: 'text', nullable: true })
  imageUrl: string | null;

  @Column({ name: 'image_public_id', type: 'varchar', nullable: true })
  imagePublicId: string | null;

  /** SVG fuente (si el archivo era SVG y se rasterizó). */
  @Column({ name: 'svg_url', type: 'text', nullable: true })
  svgUrl: string | null;

  @Column({ type: 'int', nullable: true })
  width: number | null;

  @Column({ type: 'int', nullable: true })
  height: number | null;

  /** Peso del archivo original (bytes). */
  @Column({ type: 'int', nullable: true })
  bytes: number | null;

  /** SHA-256 del archivo original (detección de repetidos). */
  @Index()
  @Column({ type: 'varchar', length: 64, nullable: true })
  hash: string | null;

  /** Repetido de otra imagen del mismo zip. */
  @Column({ name: 'duplicate_of_item_id', type: 'uuid', nullable: true })
  duplicateOfItemId: string | null;

  /** Repetido de un diseño ya existente. */
  @Column({ name: 'duplicate_of_design_id', type: 'uuid', nullable: true })
  duplicateOfDesignId: string | null;

  @Column({ name: 'duplicate_of_design_code', type: 'varchar', nullable: true })
  duplicateOfDesignCode: string | null;

  /**
   * Colores recomendados por producto (id de producto -> colores de mejor a
   * peor, con los de bajo contraste marcados). Se calcula en la revisión.
   */
  @Column({ name: 'color_ranking', type: 'jsonb', nullable: true })
  colorRanking: Record<string, RankedColor[]> | null;

  /** Orden/selección de colores cambiados a mano en la revisión. */
  @Column({ name: 'color_overrides', type: 'jsonb', nullable: true })
  colorOverrides: Record<string, ColorOverride> | null;

  /** Diseños creados con esta imagen (base + compatibles). */
  @Column({ name: 'design_ids', type: 'jsonb', default: () => "'[]'" })
  designIds: string[];

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;
}
