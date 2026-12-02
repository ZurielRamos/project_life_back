import {
  CreateDateColumn,
  Entity,
  Index,
  JoinColumn,
  ManyToOne,
  PrimaryColumn,
} from 'typeorm';
import { Customer } from '../../customers/entities/customer.entity';
import { Design } from '../../designs/entities/design.entity';

/**
 * Favorito de un cliente con sesión. Los clientes son por tienda, así que
 * los favoritos también quedan separados por tienda.
 */
@Entity('customer_favorites')
@Index(['customerId', 'createdAt'])
export class CustomerFavorite {
  @PrimaryColumn({ name: 'customer_id', type: 'uuid' })
  customerId: string;

  @PrimaryColumn({ name: 'design_id', type: 'uuid' })
  designId: string;

  @ManyToOne(() => Customer, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'customer_id' })
  customer: Customer;

  @ManyToOne(() => Design, { onDelete: 'CASCADE' })
  @JoinColumn({ name: 'design_id' })
  design: Design;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}
