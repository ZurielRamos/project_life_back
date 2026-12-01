import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseIntPipe,
  ParseUUIDPipe,
  Patch,
  Post,
  Put,
  Req,
} from '@nestjs/common';
import type { Request } from 'express';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { Permissions } from '../../auth/permissions.enum';
import {
  DesignImportsService,
  type DesignImportView,
} from './design-imports.service';
import {
  CreateDesignImportDto,
  RankImportColorsDto,
  StartDesignImportDto,
  UpdateImportItemsDto,
} from './dto/design-import.dto';

/**
 * Carga masiva de diseños desde un zip. Ruta propia (no /designs/...) para
 * no chocar con /designs/:id.
 */
@Controller('design-imports')
export class DesignImportsController {
  constructor(private readonly importsService: DesignImportsService) {}

  /** Límites de subida vigentes (peso por archivo, del zip, nº imágenes). */
  @Get('config')
  @RequirePermissions(Permissions.DesignsCreate)
  config() {
    return this.importsService.getConfig();
  }

  @Get()
  @RequirePermissions(Permissions.DesignsRead)
  findAll(): Promise<DesignImportView[]> {
    return this.importsService.findAll();
  }

  @Get(':id')
  @RequirePermissions(Permissions.DesignsRead)
  findOne(@Param('id', ParseUUIDPipe) id: string): Promise<DesignImportView> {
    return this.importsService.findOne(id);
  }

  /** Crea la carga; el zip se sube después por partes. */
  @Post()
  @RequirePermissions(Permissions.DesignsCreate)
  create(@Body() dto: CreateDesignImportDto): Promise<DesignImportView> {
    return this.importsService.create(dto);
  }

  /** Sube una parte del zip (cuerpo binario application/octet-stream). */
  @Put(':id/chunks/:index')
  @RequirePermissions(Permissions.DesignsCreate)
  uploadChunk(
    @Param('id', ParseUUIDPipe) id: string,
    @Param('index', ParseIntPipe) index: number,
    @Req() req: Request,
  ): Promise<{ index: number }> {
    return this.importsService.uploadChunk(id, index, req.body);
  }

  /** Une las partes y empieza a descomprimir en segundo plano. */
  @Post(':id/complete')
  @RequirePermissions(Permissions.DesignsCreate)
  complete(@Param('id', ParseUUIDPipe) id: string): Promise<DesignImportView> {
    return this.importsService.complete(id);
  }

  /** Incluye/excluye imágenes o cambia su copyright durante la revisión. */
  @Patch(':id/items')
  @RequirePermissions(Permissions.DesignsCreate)
  updateItems(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: UpdateImportItemsDto,
  ): Promise<DesignImportView> {
    return this.importsService.updateItems(id, dto);
  }

  /** Ordena los colores de cada imagen para estos productos (en segundo plano). */
  @Post(':id/rank-colors')
  @RequirePermissions(Permissions.DesignsCreate)
  rankColors(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RankImportColorsDto,
  ): Promise<DesignImportView> {
    return this.importsService.requestRanking(id, dto);
  }

  /** Confirma los ajustes y crea los diseños en segundo plano. */
  @Post(':id/start')
  @RequirePermissions(Permissions.DesignsCreate)
  start(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: StartDesignImportDto,
  ): Promise<DesignImportView> {
    return this.importsService.start(id, dto);
  }

  /** Reintenta las imágenes con error (subida) o fallidas (generación). */
  @Post(':id/retry')
  @RequirePermissions(Permissions.DesignsCreate)
  retry(@Param('id', ParseUUIDPipe) id: string): Promise<DesignImportView> {
    return this.importsService.retry(id);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permissions.DesignsCreate)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.importsService.remove(id);
  }
}
