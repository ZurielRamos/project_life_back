import {
  Column,
  Entity,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
  UpdateDateColumn,
} from 'typeorm';
import { Design } from '../../designs/entities/design.entity';
import { Store } from '../../stores/entities/store.entity';

/**
 * Cuántas personas tienen guardado un diseño en una tienda (visitantes y
 * clientes): sube al guardar y baja al quitar. Para la métrica del admin.
 */
@Entity('store_design_favorites')
export class StoreDesignFavorite {
  @PrimaryColumn({ name: 'store_id', type: 'uuid' })
  storeId: string;

  @PrimaryColumn({ name: 'design_id', type: 'uuid' })
  designId: string;

  @ManyToOne(() => Store, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'store_id' })
  store: Store;

  @ManyToOne(() => Design, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'design_id' })
  design: Design;

  @Column({ type: 'int', default: 0 })
  saves: number;

  @UpdateDateColumn({ name: 'updated_at' })
  updatedAt: Date;
}
