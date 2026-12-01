import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsString,
  IsUUID,
  MaxLength,
} from 'class-validator';

/** Pide el orden recomendado de colores de prenda para una imagen. */
export class RankColorsDto {
  /** URL de la imagen del diseño (Cloudinary). */
  @IsString()
  @MaxLength(2000)
  imageUrl: string;

  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  productIds: string[];
}
