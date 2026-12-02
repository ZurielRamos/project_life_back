import {
  Column,
  CreateDateColumn,
  Entity,
  Index,
  PrimaryGeneratedColumn,
} from 'typeorm';

/**
 * Colección temática de diseños ("Star Wars", "Mascotas", "Anime"...). La
 * IA las asigna automáticamente al generar el SEO de cada diseño; también
 * se pueden editar a mano. Sirven para filtrar y publicar en bloque.
 */
@Entity('collections')
export class Collection {
  @PrimaryGeneratedColumn('uuid')
  id: string;

  @Column({ type: 'varchar', length: 80 })
  name: string;

  /** Clave normalizada (minúsculas, sin acentos): evita duplicados. */
  @Index({ unique: true })
  @Column({ type: 'varchar', length: 100 })
  slug: string;

  @CreateDateColumn({ name: 'created_at' })
  createdAt: Date;
}

/** Normaliza un nombre de colección a su clave única. */
export function collectionSlug(name: string): string {
  return name
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
    .slice(0, 100);
}

/** Limpia un nombre: espacios, longitud y mayúscula inicial. */
export function cleanCollectionName(name: string): string {
  const trimmed = name.replace(/\s+/g, ' ').trim().slice(0, 80);
  return trimmed.charAt(0).toUpperCase() + trimmed.slice(1);
}
