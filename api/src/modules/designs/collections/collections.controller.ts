import { InjectQueue } from '@nestjs/bullmq';
import {
  Body,
  Controller,
  Delete,
  Get,
  HttpCode,
  HttpStatus,
  Param,
  ParseUUIDPipe,
  Patch,
  Post,
} from '@nestjs/common';
import { Queue } from 'bullmq';
import { IsString, MaxLength, MinLength } from 'class-validator';
import { RequirePermissions } from '../../auth/decorators/require-permissions.decorator';
import { Permissions } from '../../auth/permissions.enum';
import { DESIGN_QUEUE, type DesignJob } from '../designs.queue';
import {
  CollectionsService,
  type CollectionView,
} from './collections.service';

class RenameCollectionDto {
  @IsString()
  @MinLength(1)
  @MaxLength(80)
  name: string;
}

@Controller('collections')
export class CollectionsController {
  constructor(
    private readonly collectionsService: CollectionsService,
    @InjectQueue(DESIGN_QUEUE)
    private readonly designQueue: Queue<DesignJob>,
  ) {}

  @Get()
  @RequirePermissions(Permissions.DesignsRead)
  async findAll(): Promise<{
    items: CollectionView[];
    withoutCollection: number;
  }> {
    const [items, withoutCollection] = await Promise.all([
      this.collectionsService.findAll(),
      this.collectionsService.countWithout(),
    ]);
    return { items, withoutCollection };
  }

  /** Renombra (o fusiona, si el nombre ya existe). */
  @Patch(':id')
  @RequirePermissions(Permissions.DesignsUpdate)
  rename(
    @Param('id', ParseUUIDPipe) id: string,
    @Body() dto: RenameCollectionDto,
  ): Promise<CollectionView> {
    return this.collectionsService.rename(id, dto.name);
  }

  @Delete(':id')
  @HttpCode(HttpStatus.NO_CONTENT)
  @RequirePermissions(Permissions.DesignsUpdate)
  async remove(@Param('id', ParseUUIDPipe) id: string): Promise<void> {
    await this.collectionsService.remove(id);
  }

  /** Asigna colecciones con IA a los diseños que no tienen (en segundo plano). */
  @Post('auto-assign')
  @HttpCode(HttpStatus.ACCEPTED)
  @RequirePermissions(Permissions.DesignsUpdate)
  async autoAssign(): Promise<{ queued: boolean }> {
    await enqueueCollectionsBackfill(this.designQueue);
    return { queued: true };
  }
}

/** Encola el relleno de colecciones (un único job a la vez). */
export function enqueueCollectionsBackfill(
  queue: Queue<DesignJob>,
): Promise<unknown> {
  return queue.add(
    'collections-backfill',
    { type: 'collections-backfill' },
    { jobId: 'collections-backfill', removeOnComplete: true, removeOnFail: true },
  );
}
