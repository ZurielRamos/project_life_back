import { Transform } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

const csv = ({ value }: { value: unknown }) =>
  typeof value === 'string' ? value.split(',').filter(Boolean) : value;

/**
 * Búsqueda pública de diseños (híbrida: significado + palabras). `pc`/`pp`
 * son los intereses del visitante guardados en su dispositivo: colecciones
 * y productos que ha mirado. Solo reordenan; no se guardan en el servidor.
 */
export class SearchStorefrontDesignsDto {
  /** Consulta en lenguaje natural (p. ej. "un gato astronauta minimalista"). */
  @IsString()
  @MaxLength(200)
  q: string;

  /** Slug de la tienda: limita el catálogo a lo que esa tienda publica. */
  @IsOptional()
  @IsString()
  store?: string;

  @IsOptional()
  @IsInt()
  @Min(1)
  @Max(60)
  limit?: number = 24;

  @IsOptional()
  @IsInt()
  @Min(0)
  @Max(500)
  offset?: number = 0;

  /** Colecciones de interés (ids). */
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(5)
  @IsUUID('4', { each: true })
  pc?: string[];

  /** Productos de interés (ids). */
  @IsOptional()
  @Transform(csv)
  @IsArray()
  @ArrayMaxSize(3)
  @IsUUID('4', { each: true })
  pp?: string[];
}
