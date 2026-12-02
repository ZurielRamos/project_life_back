import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsUUID,
  ValidateNested,
} from 'class-validator';
import {
  DesignFiltersDto,
  ListDesignsDto,
} from '../../designs/dto/list-designs.dto';

export type StoreDesignState = 'published' | 'hidden';

/** Filtros de los diseños de una tienda (+ estado en la tienda). */
export class StoreDesignFiltersDto extends DesignFiltersDto {
  @IsOptional()
  @IsIn(['published', 'hidden'])
  state?: StoreDesignState;
}

export class ListStoreDesignsDto extends ListDesignsDto {
  @IsOptional()
  @IsIn(['published', 'hidden'])
  state?: StoreDesignState;
}

/**
 * Publica u oculta en bloque: los `ids` indicados o TODOS los que cumplan
 * `filters` (sin paginar). Uno de los dos es obligatorio.
 */
export class BulkStoreDesignsDto {
  @IsIn(['publish', 'hide'])
  action: 'publish' | 'hide';

  @IsOptional()
  @IsArray()
  @ArrayMaxSize(1000)
  @IsUUID('4', { each: true })
  ids?: string[];

  @IsOptional()
  @ValidateNested()
  @Type(() => StoreDesignFiltersDto)
  filters?: StoreDesignFiltersDto;
}
