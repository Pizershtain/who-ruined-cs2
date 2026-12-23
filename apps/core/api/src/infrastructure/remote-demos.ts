import { createWriteStream } from 'node:fs';
import { join } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { faceitRoomSchema } from '@who-ruined/contracts';
import { demoResource, ImportFailure, type DemoResource } from '../application/import-source.js';
import type { ImportTransport, Progress } from '../application/use-cases/import-demos.js';
import type { IngestDemo } from '../application/use-cases/ingest-demo.js';
import { uploadReservations, type ReserveUpload, type Reservation } from './upload-reservations.js';
import { tryAcquireUploadSlot } from '../upload-admission.interceptor.js';
import { removePartialUpload, uploadDigest } from '../upload-storage.js';
import type { UploadConfig } from '../upload-config.js';
import { byteLimit, openDemo } from './demo-archive.js';
import { download } from './demo-download.js';

async function json(response: Response, max: number): Promise<unknown> {
  const reader = response.body?.getReader();
  if (!reader) throw new ImportFailure('PROVIDER_UNAVAILABLE');
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const part = await reader.read();
      if (part.done) break;
      size += part.value.length;
      if (size > max) throw new ImportFailure('PROVIDER_UNAVAILABLE');
      chunks.push(part.value);
    }
    return JSON.parse(Buffer.concat(chunks).toString('utf8'));
  } finally { void reader.cancel().catch(() => undefined); }
}

export class RemoteDemos implements ImportTransport {
  private retryAt = 0;

  constructor(private readonly directory: string, private readonly config: UploadConfig, private readonly slots: number,
    private readonly faceit: { origin: string; token?: string; downloadsOrigin?: string },
    private readonly reserve: ReserveUpload = uploadReservations.reserve,
    private readonly request = fetch, private readonly transfer = download) {}

  async room(id: string) {
    try {
      const res = await this.request(new URL('/internal/v1/faceit-matches/' + id, this.faceit.origin), {
        signal: AbortSignal.timeout(8000), redirect: 'error',
      });
      if (res.ok) return faceitRoomSchema.parse(await json(res, 128 * 1024));
      void res.body?.cancel();
    } catch { /* Do not expose upstream messages. */ }
    throw new ImportFailure('PROVIDER_UNAVAILABLE');
  }

  private async sign(resource: DemoResource, signal: AbortSignal): Promise<DemoResource> {
    const { token, downloadsOrigin } = this.faceit;
    if (!token || !downloadsOrigin || !['https://api.faceit.com', 'https://open.faceit.com'].includes(downloadsOrigin)) {
      throw new ImportFailure('FACEIT_DOWNLOADS_REQUIRED');
    }
    if (Date.now() < this.retryAt) throw new ImportFailure('RATE_LIMITED');
    try {
      const res = await this.request(downloadsOrigin + '/download/v2/demos/download', {
        method: 'POST', redirect: 'error', signal: AbortSignal.any([signal, AbortSignal.timeout(8000)]),
        headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify({ resource_url: resource.url.href }),
      });
      if (!res.ok) {
        void res.body?.cancel();
        if (res.status === 429) {
          const after = res.headers.get('retry-after') ?? '';
          const until = /^\d+$/u.test(after) ? Date.now() + Number(after) * 1000 : Date.parse(after);
          this.retryAt = Number.isFinite(until) ? until : Date.now() + 60_000;
          throw new ImportFailure('RATE_LIMITED');
        }
        if (res.status === 401 || res.status === 403) throw new ImportFailure('FACEIT_DOWNLOADS_REQUIRED');
        if (res.status === 404 || res.status === 410) throw new ImportFailure('NOT_AVAILABLE');
        throw new ImportFailure('PROVIDER_UNAVAILABLE');
      }
      const body = await json(res, 16_384);
      if (body && typeof body === 'object' && 'payload' in body && body.payload && typeof body.payload === 'object'
        && 'download_url' in body.payload && typeof body.payload.download_url === 'string') {
        return demoResource(body.payload.download_url, 'FACEIT');
      }
    } catch (error) {
      if (error instanceof ImportFailure) throw error;
    }
    throw new ImportFailure('PROVIDER_UNAVAILABLE');
  }

  async receive(resource: DemoResource, progress: Progress, ingest: IngestDemo['execute']) {
    const release = tryAcquireUploadSlot(this.slots);
    if (!release) throw new ImportFailure('QUEUE_SATURATED');
    let reservation: Reservation | undefined;
    let stage: 'DOWNLOADING' | 'UNPACKING' | 'ADMITTING' = 'DOWNLOADING';
    const max = this.config.maxUploadBytes;
    try {
      try {
        reservation = await this.reserve(this.directory, this.config);
      } catch { throw new ImportFailure('STORAGE_UNAVAILABLE'); }
      const archive = join(this.directory, reservation.id + '.part');
      const path = join(this.directory, reservation.id + '.dem');
      progress(stage);
      const signal = AbortSignal.any([reservation.signal, AbortSignal.timeout(180_000)]);
      signal.throwIfAborted();
      let target = resource;
      let stream;
      try {
        stream = await this.transfer(resource, signal, max);
      } catch (error) {
        // Reuse a successful GET. Only an explicit authorization denial on a trusted room can trigger signing.
        if (!(error instanceof ImportFailure) || error.code !== 'ACCESS_DENIED'
          || !resource.source.externalMatchId || resource.source.provider !== 'FACEIT' || resource.url.search) throw error;
        signal.throwIfAborted();
        target = await this.sign(resource, signal);
        signal.throwIfAborted();
        stream = await this.transfer(target, signal, max);
      }
      await pipeline(stream, byteLimit(max), createWriteStream(archive, { flags: 'wx' }), { signal });
      if (!stream.complete) throw new ImportFailure('TRANSFER_FAILED');
      const suffix = target.url.pathname.split('.').at(-1)!;
      if (suffix !== 'dem') {
        stage = 'UNPACKING';
        progress(stage);
      }
      signal.throwIfAborted();
      const [input, gunzip] = await openDemo(archive, suffix, signal);
      const { hash, digesting } = uploadDigest();
      const output = createWriteStream(path, { flags: 'wx' });
      await pipeline([input, ...(gunzip ? [gunzip] : []), byteLimit(max), digesting, output], { signal });
      await removePartialUpload(archive);
      signal.throwIfAborted();
      stage = 'ADMITTING';
      progress(stage);
      return await ingest({
        reservationId: reservation.id, reservationSignal: reservation.signal,
        path, fileSha256: hash.digest('hex'), originalname: resource.source.provider.toLowerCase() + '.dem',
        size: output.bytesWritten,
      }, resource.source);
    } catch (error) {
      if (reservation?.signal.aborted) {
        // Until handoff no match can own these files, even if PostgreSQL is unreachable.
        if (stage !== 'ADMITTING') {
          await removePartialUpload(join(this.directory, reservation.id + '.part'));
          await removePartialUpload(join(this.directory, reservation.id + '.dem'));
        }
        throw new ImportFailure('STORAGE_UNAVAILABLE');
      }
      if (error instanceof ImportFailure || stage === 'ADMITTING') throw error;
      if ((error as NodeJS.ErrnoException).code === 'ENOSPC') throw new ImportFailure('STORAGE_UNAVAILABLE');
      throw new ImportFailure(stage === 'UNPACKING' ? 'BAD_ARCHIVE' : 'TRANSFER_FAILED');
    } finally {
      try { await reservation?.release(); } finally { release(); }
    }
  }
}
