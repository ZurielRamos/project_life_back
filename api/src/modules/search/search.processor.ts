import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { SearchIndexService } from './search-index.service';
import { SEARCH_QUEUE, type SearchJob } from './search.queue';
import { SearchService } from './search.service';

/** Indexa diseños en segundo plano (llama al modelo de embeddings). */
@Processor(SEARCH_QUEUE, { concurrency: 2 })
export class SearchProcessor extends WorkerHost {
  private readonly logger = new Logger(SearchProcessor.name);

  constructor(
    private readonly index: SearchIndexService,
    private readonly search: SearchService,
  ) {
    super();
  }

  async process(job: Job<SearchJob>): Promise<void> {
    const data = job.data;
    if (data.type === 'index') {
      for (const id of data.designIds) {
        try {
          await this.index.indexDesign(id);
        } catch (err) {
          this.logger.warn(`No se pudo indexar ${id}: ${(err as Error).message}`);
        }
      }
    } else if (data.type === 'reindex-stale') {
      await this.index.reindexStale();
    }
    // Los rankings en caché pueden haber cambiado.
    this.search.clearCache();
  }
}
