import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  JoinTable,
  ManyToMany,
  ManyToOne,
  OneToMany,
  OneToOne,
  PrimaryGeneratedColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Product } from '../../products/entities/product.entity';
import { Collection } from '../collections/collection.entity';
import { DesignPlacement } from './design-placement.entity';
import { DesignRender } from './design-render.entity';
import { DesignSeo } from './design-seo.entity';

/**
 * Diseño creado sobre un producto. Contiene una colocación de imagen por
 * cada área de impresión que el usuario haya intervenido (DesignPlacement).
 */
/** Estado del ciclo de vida del diseño. */
export type DesignStatus = 'draft' | 'generating' | 'ready' | 'failed';

@Entity('designs')
export class Design {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column()
  name: string;

  /**
   * Código público de 6 dígitos para buscar el diseño fácilmente.
   * Único. Nullable a nivel de columna para no romper synchronize con
   * filas existentes; se rellena por backfill y al crear nuevos diseños.
   */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 6, nullable: true })
  code: string | null;

  /** Estado de generación de renders/SEO. */
  @Column({ type: 'varchar', default: 'draft' })
  status: DesignStatus;

  /** Mensaje de error de la última generación fallida (si aplica). */
  @Column({ name: 'error_message', type: 'text', nullable: true })
  errorMessage: string | null;

  @Index()
  @ManyToOne(() => Product, { onDelete: 'CASCADE', nullable: false })
  @JoinColumn({ name: 'product_id' })
  product: Product;

  @Column({ name: 'product_id' })
  productId: string;

  /**
   * Área de impresión principal del diseño (id de PrintArea del producto).
   * Sus renders van primero: definen la portada y las imágenes de contexto
   * del SEO. Sin FK a propósito: las áreas del producto se reemplazan en
   * bloque. Null en diseños antiguos o productos sin áreas ancladas.
   */
  @Column({ name: 'main_print_area_id', type: 'uuid', nullable: true })
  mainPrintAreaId: string | null;

  /**
   * true si el diseño tiene copyright (arte de terceros). Permite ocultar
   * de la tienda todos los diseños con copyright cuando sea necesario (ver
   * HIDE_COPYRIGHTED_DESIGNS). Los diseños previos quedan en false.
   */
  @Column({ name: 'has_copyright', type: 'boolean', default: false })
  hasCopyright: boolean;

  /**
   * Referencias para la IA al generar el SEO (p. ej. el nombre del archivo
   * en la carga masiva). Se reutilizan al regenerar. Null si no hay.
   */
  @Column({ name: 'seo_hints', type: 'text', nullable: true })
  seoHints: string | null;

  /** Colocaciones de imagen, una (o varias) por área de impresión. */
  @OneToMany(() => DesignPlacement, (p) => p.design, {
    cascade: true,
    orphanedRowAction: 'delete',
  })
  placements: DesignPlacement[];

  /** Renders generados (uno por sesión×mockup×color). */
  @OneToMany(() => DesignRender, (r) => r.design, {
    cascade: true,
    orphanedRowAction: 'delete',
  })
  renders: DesignRender[];

  /** Colecciones temáticas (asignadas por IA o a mano). */
  @ManyToMany(() => Collection)
  @JoinTable({
    name: 'design_collections',
    joinColumn: { name: 'design_id', referencedColumnName: 'id' },
    inverseJoinColumn: { name: 'collection_id', referencedColumnName: 'id' },
  })
  collections: Collection[];

  /** Contenido SEO generado por IA (1:1, opcional hasta generarlo). */
  @OneToOne(() => DesignSeo, (seo) => seo.design)
  seo: DesignSeo | null;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
