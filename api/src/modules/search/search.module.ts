import { BullModule } from '@nestjs/bullmq';
import { Module } from '@nestjs/common';
import { SearchIndexService } from './search-index.service';
import { SearchInsightsService } from './search-insights.service';
import { SEARCH_QUEUE } from './search.queue';
import { SearchProcessor } from './search.processor';
import { SearchService } from './search.service';

/**
 * Búsqueda de diseños: índice (vectores + texto completo), motor híbrido y
 * registro/métricas. Sin dependencias de otros módulos de dominio (los
 * demás lo importan para indexar tras cada cambio).
 */
@Module({
  imports: [BullModule.registerQueue({ name: SEARCH_QUEUE })],
  providers: [SearchIndexService, SearchService, SearchInsightsService, SearchProcessor],
  exports: [SearchIndexService, SearchService, SearchInsightsService],
})
export class SearchModule {}
