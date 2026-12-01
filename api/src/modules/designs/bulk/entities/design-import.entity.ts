import {
  Column,
  CreateDateColumn,
  Entity,
  OneToMany,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { DesignImportItem } from './design-import-item.entity';

/**
 * Estado de una carga masiva:
 *  - uploading: recibiendo las partes del zip.
 *  - extracting: el servidor descomprime y sube las imágenes.
 *  - review: imágenes listas; falta configurar y confirmar.
 *  - generating: creando los diseños (uno por imagen) en segundo plano.
 *  - completed: terminó (puede haber imágenes fallidas, reintentables).
 *  - failed: error que impide continuar (p. ej. zip inválido).
 */
export type DesignImportStatus =
  | 'uploading'
  | 'extracting'
  | 'review'
  | 'generating'
  | 'completed'
  | 'failed';

/** Colocación plantilla: la caja donde va cada imagen (px del objeto). */
export interface DesignImportTemplate {
  smartObjectUuid: string;
  xPx: number;
  yPx: number;
  widthPx: number;
  heightPx: number;
  rotation: number;
  areaWidthPx: number;
  areaHeightPx: number;
}

/** Ajustes con los que se generan todos los diseños de la carga. */
export interface DesignImportSettings {
  productId: string;
  mainPrintAreaId: string | null;
  hasCopyright: boolean;
  colorIds: string[];
  compatibleProducts: {
    productId: string;
    printAreaId?: string;
    colorIds: string[];
  }[];
  template: DesignImportTemplate;
}

/**
 * Carga masiva de diseños desde un zip. Guarda el estado del proceso para
 * que el usuario pueda cerrar la pestaña y retomarlo. No agrupa los diseños
 * creados (cada uno es independiente en el listado).
 */
@Entity('design_imports')
export class DesignImport {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', default: 'uploading' })
  status: DesignImportStatus;

  @Column({ name: 'file_name', type: 'varchar' })
  fileName: string;

  /** Peso total del zip (bytes). bigint en BD, number en la app. */
  @Column({
    name: 'file_size',
    type: 'bigint',
    transformer: {
      to: (value: number) => value,
      from: (value: string | null) => (value === null ? 0 : Number(value)),
    },
  })
  fileSize: number;

  @Column({ name: 'total_chunks', type: 'int' })
  totalChunks: number;

  /** Archivos del zip que no son imágenes (se informan, no se procesan). */
  @Column({ name: 'ignored_files', type: 'jsonb', default: () => "'[]'" })
  ignoredFiles: string[];

  @Column({ type: 'jsonb', nullable: true })
  settings: DesignImportSettings | null;

  /** Productos para los que se ordenan los colores de cada imagen. */
  @Column({ name: 'ranking_product_ids', type: 'jsonb', default: () => "'[]'" })
  rankingProductIds: string[];

  /** true mientras se ordenan los colores en segundo plano. */
  @Column({ type: 'boolean', default: false })
  ranking: boolean;

  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @OneToMany(() => DesignImportItem, (item) => item.import, {
    cascade: true,
  })
  items: DesignImportItem[];

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
