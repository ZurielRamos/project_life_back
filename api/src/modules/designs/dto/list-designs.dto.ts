import { Transform, Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsDateString,
  IsIn,
  IsInt,
  IsOptional,
  IsString,
  IsUUID,
  Max,
  MaxLength,
  Min,
} from 'class-validator';

/** Filtros de diseños (listado del admin y diseños de una tienda). */
export class DesignFiltersDto {
  /** Solo estos diseños (lista separada por comas en la URL). */
  @IsOptional()
  @Transform(({ value }) =>
    typeof value === 'string' ? value.split(',').filter(Boolean) : value,
  )
  @IsArray()
  @ArrayMaxSize(100)
  @IsUUID('4', { each: true })
  ids?: string[];

  /** Busca en nombre, código, título SEO, palabras clave y colecciones. */
  @IsOptional()
  @IsString()
  @MaxLength(120)
  q?: string;

  @IsOptional()
  @IsUUID('4')
  productId?: string;

  @IsOptional()
  @IsUUID('4')
  collectionId?: string;

  @IsOptional()
  @IsIn(['draft', 'generating', 'ready', 'failed'])
  status?: 'draft' | 'generating' | 'ready' | 'failed';

  /** yes = solo con copyright, no = solo sin copyright. */
  @IsOptional()
  @IsIn(['yes', 'no'])
  copyright?: 'yes' | 'no';

  /** Creados desde esta fecha (YYYY-MM-DD, inclusive). */
  @IsOptional()
  @IsDateString()
  from?: string;

  /** Creados hasta esta fecha (YYYY-MM-DD, inclusive). */
  @IsOptional()
  @IsDateString()
  to?: string;
}

export class ListDesignsDto extends DesignFiltersDto {
  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(1)
  @Max(100)
  limit?: number;

  @IsOptional()
  @Type(() => Number)
  @IsInt()
  @Min(0)
  offset?: number;
}
