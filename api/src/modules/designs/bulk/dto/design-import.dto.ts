import { Type } from 'class-transformer';
import {
  ArrayMaxSize,
  ArrayMinSize,
  ArrayUnique,
  IsArray,
  IsBoolean,
  IsInt,
  IsNumber,
  IsObject,
  IsOptional,
  IsString,
  IsUUID,
  Matches,
  MaxLength,
  Min,
  ValidateIf,
  ValidateNested,
} from 'class-validator';
import { CompatibleTargetDto } from '../../dto/generate-design.dto';

/** Inicia una carga: nombre y peso del zip (las partes llegan después). */
export class CreateDesignImportDto {
  @IsString()
  @MaxLength(255)
  @Matches(/\.zip$/i, { message: 'El archivo debe ser un .zip' })
  fileName: string;

  @IsInt()
  @Min(1)
  fileSize: number;
}

export class UpdateImportItemDto {
  @IsUUID('4')
  id: string;

  @IsOptional()
  @IsBoolean()
  included?: boolean;

  /** Copyright propio de la imagen; null = el de la carga. */
  @IsOptional()
  @ValidateIf((_, value) => value !== null)
  @IsBoolean()
  hasCopyright?: boolean | null;

  /**
   * Colores elegidos a mano por producto (id -> { order, active }); null
   * vuelve a los recomendados.
   */
  @IsOptional()
  @IsObject()
  colorOverrides?: Record<string, { order: string[]; active: string[] }> | null;
}

export class UpdateImportItemsDto {
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => UpdateImportItemDto)
  items: UpdateImportItemDto[];
}

/** Caja plantilla (px del objeto inteligente) donde se ajusta cada imagen. */
export class ImportTemplateDto {
  @IsString()
  smartObjectUuid: string;

  @IsNumber()
  xPx: number;

  @IsNumber()
  yPx: number;

  @IsNumber()
  @Min(1)
  widthPx: number;

  @IsNumber()
  @Min(1)
  heightPx: number;

  @IsOptional()
  @IsNumber()
  rotation?: number;

  @IsNumber()
  @Min(1)
  areaWidthPx: number;

  @IsNumber()
  @Min(1)
  areaHeightPx: number;
}

/** Confirma la carga: ajustes comunes a todos los diseños. */
export class StartDesignImportDto {
  @IsUUID('4')
  productId: string;

  @IsOptional()
  @IsUUID('4')
  mainPrintAreaId?: string;

  @IsBoolean()
  hasCopyright: boolean;

  @IsOptional()
  @IsArray()
  @ArrayUnique()
  @IsUUID('4', { each: true })
  colorIds?: string[];

  @IsOptional()
  @IsArray()
  @ValidateNested({ each: true })
  @Type(() => CompatibleTargetDto)
  compatibleProducts?: CompatibleTargetDto[];

  @ValidateNested()
  @Type(() => ImportTemplateDto)
  template: ImportTemplateDto;
}

/** Productos (base + compatibles) para los que ordenar los colores. */
export class RankImportColorsDto {
  @IsArray()
  @ArrayMinSize(1)
  @ArrayMaxSize(10)
  @ArrayUnique()
  @IsUUID('4', { each: true })
  productIds: string[];
}
