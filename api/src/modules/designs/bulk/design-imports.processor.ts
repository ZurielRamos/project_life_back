import { Processor, WorkerHost } from '@nestjs/bullmq';
import { Logger } from '@nestjs/common';
import { Job } from 'bullmq';
import { DESIGN_IMPORT_QUEUE, type DesignImportJob } from './design-imports.queue';
import { DesignImportsService } from './design-imports.service';

/**
 * Worker de la carga masiva. Concurrencia 2: una carga larga no bloquea a
 * otra (p. ej. ordenar colores mientras otra genera). SudoMock ya se limita
 * en su propia cola de renders.
 */
@Processor(DESIGN_IMPORT_QUEUE, { concurrency: 2 })
export class DesignImportsProcessor extends WorkerHost {
  private readonly logger = new Logger(DesignImportsProcessor.name);

  constructor(private readonly importsService: DesignImportsService) {
    super();
  }

  async process(job: Job<DesignImportJob>): Promise<void> {
    const data = job.data;
    if (data.type === 'extract') {
      await this.importsService.runExtract(data.importId);
      return;
    }
    if (data.type === 'rank') {
      await this.importsService.runRank(data.importId);
      return;
    }
    if (data.type === 'generate') {
      await this.importsService.runGenerate(data.importId);
      return;
    }
    this.logger.warn(`Job de tipo desconocido: ${JSON.stringify(data)}`);
  }
}
