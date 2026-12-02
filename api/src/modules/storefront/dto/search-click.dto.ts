import { IsInt, IsUUID, Max, Min } from 'class-validator';

/** Clic en un resultado de búsqueda (mide la efectividad del buscador). */
export class SearchClickDto {
  @IsUUID('4')
  searchId: string;

  @IsUUID('4')
  designId: string;

  @IsInt()
  @Min(0)
  @Max(10000)
  position: number;
}
