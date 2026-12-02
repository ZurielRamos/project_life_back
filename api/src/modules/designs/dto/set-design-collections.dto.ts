import { ArrayMaxSize, IsArray, IsString, MaxLength } from 'class-validator';

/** Colecciones de un diseño, por nombre (las que no existan se crean). */
export class SetDesignCollectionsDto {
  @IsArray()
  @ArrayMaxSize(10)
  @IsString({ each: true })
  @MaxLength(80, { each: true })
  names: string[];
}
