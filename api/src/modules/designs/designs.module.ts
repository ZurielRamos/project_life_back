import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { TypeOrmModule } from '@nestjs/typeorm';
import { FontsModule } from '../fonts/fonts.module';
import { PrintAreaCompatibility } from '../products/entities/print-area-compatibility.entity';
import { PrintArea } from '../products/entities/print-area.entity';
import { Product } from '../products/entities/product.entity';
import { DesignImportsController } from './bulk/design-imports.controller';
import { DesignImportsProcessor } from './bulk/design-imports.processor';
import { DESIGN_IMPORT_QUEUE } from './bulk/design-imports.queue';
import { DesignImportsService } from './bulk/design-imports.service';
import { DesignImportItem } from './bulk/entities/design-import-item.entity';
import { DesignImport } from './bulk/entities/design-import.entity';
import { ColorRankingService } from './colors/color-ranking.service';
import { Collection } from './collections/collection.entity';
import { CollectionsController } from './collections/collections.controller';
import { CollectionsService } from './collections/collections.service';
import { SearchModule } from '../search/search.module';
import { DesignsController } from './designs.controller';
import { DesignsProcessor } from './designs.processor';
import { DESIGN_QUEUE } from './designs.queue';
import { DesignsService } from './designs.service';
import { DesignPlacement } from './entities/design-placement.entity';
import { DesignRender } from './entities/design-render.entity';
import { DesignSeo } from './entities/design-seo.entity';
import { Design } from './entities/design.entity';

@Module({
  imports: [
    TypeOrmModule.forFeature([
      Design,
      DesignPlacement,
      DesignRender,
      DesignSeo,
      Product,
      PrintArea,
      PrintAreaCompatibility,
      Collection,
    ]),
    TypeOrmModule.forFeature([DesignImport, DesignImportItem]),
    BullModule.registerQueue({ name: DESIGN_QUEUE }),
    BullModule.registerQueue({ name: DESIGN_IMPORT_QUEUE }),
    FontsModule,
    SearchModule,
  ],
  controllers: [
    DesignsController,
    DesignImportsController,
    CollectionsController,
  ],
  providers: [
    DesignsService,
    DesignsProcessor,
    DesignImportsService,
    DesignImportsProcessor,
    ColorRankingService,
    CollectionsService,
  ],
  exports: [DesignsService],
})
export class DesignsModule {}
