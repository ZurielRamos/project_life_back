import {
  ArrayMaxSize,
  IsArray,
  IsIn,
  IsOptional,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** Al iniciar sesión: favoritos del dispositivo que se suman a la cuenta. */
export class MergeFavoritesDto {
  @IsArray()
  @ArrayMaxSize(200)
  @IsUUID('4', { each: true })
  designIds: string[];
}

/** Visitante sin cuenta guarda o quita un favorito (solo para la métrica). */
export class FavoriteEventDto {
  @IsUUID('4')
  designId: string;

  @IsIn(['add', 'remove'])
  action: 'add' | 'remove';

  /** Slug de la tienda. */
  @IsOptional()
  @IsString()
  @MaxLength(80)
  store?: string;
}
