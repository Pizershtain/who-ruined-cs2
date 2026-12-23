import type { DemoImport, FaceitRoom, ImportError } from '@who-ruined/contracts';
import { ApplicationError } from '../application-error.js';
import { classifyLink, demoResource, ImportFailure, type DemoResource } from '../import-source.js';
import type { IngestDemo } from './ingest-demo.js';
import type { IdGeneratorPort } from '../ports.js';

type Item = DemoImport['items'][number];
export type Progress = (stage: 'DOWNLOADING' | 'UNPACKING' | 'ADMITTING') => void;
export interface ImportTransport {
  room(id: string): Promise<FaceitRoom>;
  receive(resource: DemoResource, progress: Progress, ingest: IngestDemo['execute']): ReturnType<IngestDemo['execute']>;
}

function failure(error: unknown): ImportError {
  if (error instanceof ImportFailure) return error.code;
  if (error instanceof ApplicationError) {
    switch (error.code) {
      case 'QUEUE_SATURATED': case 'SIZE_LIMIT': case 'INVALID_DEMO': case 'STORAGE_UNAVAILABLE': return error.code;
    }
  }
  return 'INGEST_FAILED';
}

// Short-lived, process-local transfers. Only a successfully admitted file becomes a durable PARSE job.
export class ImportDemos {
  private readonly batches = new Map<string, { view: DemoImport; expires: number }>();
  private pending = 0;
  private tail = Promise.resolve();

  constructor(private readonly io: ImportTransport, private readonly ingest: IngestDemo['execute'],
    private readonly ids: IdGeneratorPort) {}

  start(links: string[]): DemoImport {
    for (const [id, batch] of this.batches) if (batch.expires <= Date.now()) this.batches.delete(id);
    if (this.pending + links.length > 6 || this.batches.size >= 256) {
      throw new ApplicationError('UPLOAD_BUSY', 'Import queue busy.', 429);
    }
    const items: Item[] = links.map((_, i) => ({ line: i + 1, part: 1, provider: null, state: { stage: 'CHECKING' } }));
    const view: DemoImport = { schemaVersion: 'demo-import@1', id: this.ids.create(), items };
    const batch = { view, expires: Infinity };
    this.batches.set(view.id, batch);
    this.pending += links.length;
    links.forEach((value, i) => {
      const row = items[i]!;
      this.tail = this.tail.then(() => this.process(view, row, value.trim()))
        .catch((error: unknown) => { row.state = { stage: 'FAILED', code: failure(error) }; })
        .finally(() => {
          this.pending--;
          if (i === links.length - 1) batch.expires = Date.now() + 30 * 60_000;
        });
    });
    return structuredClone(view);
  }

  status(id: string): DemoImport {
    const batch = this.batches.get(id);
    if (!batch || batch.expires <= Date.now()) throw new ApplicationError('JOB_NOT_FOUND', 'Import not found.', 404);
    return structuredClone(batch.view);
  }

  private async process(view: DemoImport, row: Item, link: string) {
    const input = classifyLink(link);
    if (input.kind === 'SHARE') {
      row.provider = 'STEAM';
      throw new ImportFailure('STEAM_GC_REQUIRED');
    }
    if (input.kind === 'DIRECT') {
      row.provider = input.resource.source.provider;
      await this.transfer(row, input.resource);
      return;
    }
    row.provider = 'FACEIT';
    row.state = { stage: 'RESOLVING' };
    const room = await this.io.room(input.id);
    if (room.matchId !== input.id) throw new ImportFailure('PROVIDER_UNAVAILABLE');
    if (room.status !== 'OK') throw new ImportFailure(room.status);
    if (!room.demos.length) throw new ImportFailure('NOT_AVAILABLE');
    const parts = room.demos.map((_, i): Item => ({ ...row, part: i + 1 }));
    view.items.splice(view.items.indexOf(row), 1, ...parts);
    for (const [i, part] of parts.entries()) {
      try {
        const resource = demoResource(room.demos[i]!, 'FACEIT');
        resource.source.externalMatchId = room.matchId;
        if (room.startedAt) resource.source.startedAt = new Date(room.startedAt);
        await this.transfer(part, resource);
      } catch (error) { part.state = { stage: 'FAILED', code: failure(error) }; }
    }
  }

  private async transfer(row: Item, resource: DemoResource) {
    const result = await this.io.receive(resource, stage => { row.state = { stage }; }, this.ingest);
    row.state = { stage: 'ACCEPTED', result };
  }
}
