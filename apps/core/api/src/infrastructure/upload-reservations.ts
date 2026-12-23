import { randomUUID } from 'node:crypto';
import { lstat, readdir, statfs } from 'node:fs/promises';
import { join } from 'node:path';
import { prisma, type PrismaClient } from '@who-ruined/database';
import { ApiError } from '../safe-exception.filter.js';
import { parseContentLength, type UploadConfig } from '../upload-config.js';
import { removePartialUpload } from '../upload-storage.js';

type RequestHeaders = Record<string, string | string[] | undefined>;
type FreeBytesReader = (directory: string) => Promise<number>;
export type Reservation = { id: string; signal: AbortSignal; release(): Promise<void> };
export type ReserveUpload = (directory: string, config: UploadConfig, headers?: RequestHeaders) => Promise<Reservation>;

async function filesystemFreeBytes(directory: string): Promise<number> {
  const stats = await statfs(directory);
  return stats.bavail * stats.bsize;
}

export async function assertUploadAdmission(
  headers: RequestHeaders,
  uploadDirectory: string,
  config: UploadConfig,
  readFreeBytes: FreeBytesReader = filesystemFreeBytes,
  reserved = 0,
  importing = false,
): Promise<number> {
  let contentLength: number | null;
  try {
    contentLength = parseContentLength(headers['content-length']);
  } catch {
    throw new ApiError('INVALID_DEMO', 'Некорректный Content-Length запроса.', 422);
  }
  const maximumBodyBytes = config.maxUploadBytes + config.multipartOverheadAllowanceBytes;
  if (contentLength !== null && contentLength > maximumBodyBytes) {
    throw new ApiError('SIZE_LIMIT', 'Файл превышает допустимый размер.', 413, {
      maxBytes: config.maxUploadBytes,
      maxMiB: config.maxUploadBytes / (1024 * 1024)
    });
  }
  let freeBytes: number;
  try {
    freeBytes = await readFreeBytes(uploadDirectory);
  } catch {
    throw new ApiError('STORAGE_UNAVAILABLE', 'Хранилище загрузок временно недоступно.', 507);
  }
  const expectedUploadBytes = importing ? 2 * config.maxUploadBytes : contentLength === null
    ? config.maxUploadBytes
    : Math.max(1, Math.min(contentLength, config.maxUploadBytes));
  if (!Number.isSafeInteger(freeBytes) || freeBytes - reserved < expectedUploadBytes + config.minUploadFreeBytes) {
    throw new ApiError('STORAGE_UNAVAILABLE', 'Недостаточно свободного места для безопасной загрузки.', 507);
  }
  return expectedUploadBytes;
}

const managed = /^(wrc-upload-)?([a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12})\.(dem|part)$/u;
const leaseMs = 90_000;
const renewMs = 30_000;
const reportFailure = () => console.error(JSON.stringify({ event: 'upload_reservation_unavailable' }));

export class UploadReservations {
  constructor(private readonly db: PrismaClient, private readonly free: FreeBytesReader = filesystemFreeBytes) {}

  // No network transfer or unpacking under the lock. Read the committed total AFTER acquiring it.
  readonly reserve: ReserveUpload = async (directory, config, headers) => {
    const id = 'wrc-upload-' + randomUUID();
    const started = performance.now();
    try {
      await this.db.$transaction(async tx => {
        await tx.$executeRaw`LOCK TABLE "UploadReservation" IN SHARE ROW EXCLUSIVE MODE`;
        const total = await tx.uploadReservation.aggregate({ _sum: { bytes: true } });
        const bytes = await assertUploadAdmission(headers ?? {}, directory, config, this.free,
          Number(total._sum.bytes ?? 0n), headers === undefined);
        await tx.$executeRaw`INSERT INTO "UploadReservation" ("id", "bytes", "expiresAt")
          VALUES (${id}, ${bytes}, (clock_timestamp() AT TIME ZONE 'UTC') + ${leaseMs} * interval '1 millisecond')`;
      }, { isolationLevel: 'ReadCommitted' });
    } catch (error) {
      if (error instanceof ApiError) throw error;
      throw new ApiError('STORAGE_UNAVAILABLE', 'Upload reservation unavailable.', 507);
    }

    const controller = new AbortController();
    let released: Promise<void> | undefined;
    let pending = false;
    let validUntil = started + leaseMs;
    let deadline: NodeJS.Timeout;
    const stop = () => {
      clearInterval(timer);
      clearTimeout(deadline);
    };
    const lost = () => {
      if (released || controller.signal.aborted) return;
      stop();
      controller.abort();
    };
    // Measure from before the DB call. A stalled or late renewal must never extend the last known lease.
    const arm = (start: number) => {
      clearTimeout(deadline);
      const now = performance.now();
      if (now >= validUntil) return lost();
      validUntil = start + leaseMs;
      const remaining = validUntil - now;
      deadline = setTimeout(lost, remaining);
      deadline.unref();
    };
    const renew = async () => {
      if (pending || released || controller.signal.aborted) return;
      const start = performance.now();
      if (start >= validUntil) return lost();
      pending = true;
      try {
        const updated = await this.db.$executeRaw`UPDATE "UploadReservation"
          SET "expiresAt" = (clock_timestamp() AT TIME ZONE 'UTC') + ${leaseMs} * interval '1 millisecond'
          WHERE "id" = ${id} AND "expiresAt" > (clock_timestamp() AT TIME ZONE 'UTC')`;
        if (updated !== 1) lost();
        else if (!released && !controller.signal.aborted) arm(start);
      } catch {
        lost();
        reportFailure();
      } finally { pending = false; }
    };
    const timer = setInterval(() => { void renew(); }, renewMs);
    timer.unref();
    arm(started);
    return { id, signal: controller.signal, release: () => {
      stop();
      return released ??= this.release(directory, id).catch(reportFailure);
    } };
  };

  private async release(directory: string, id: string): Promise<void> {
    // Successful admission consumes this row in the match/job transaction. This also handles a lost commit response.
    await removePartialUpload(join(directory, id + '.part'));
    const claimed = await this.db.uploadReservation.deleteMany({ where: { id } });
    // The row may also have been revoked by recovery. Recheck ownership after the delete
    // has waited for any concurrent admission transaction to finish.
    if (!claimed.count && await this.db.match.findFirst({
      where: { rawFilePath: 'uploads/' + id + '.dem' }, select: { id: true },
    })) return;
    await removePartialUpload(join(directory, id + '.dem'));
  }

  async recover(directory: string, startup = false): Promise<void> {
    if ((await lstat(directory)).isSymbolicLink()) throw new Error('UNSAFE_UPLOAD_DIRECTORY');
    // Claim before unlink. If admission wins, DELETE returns no row. If cleanup wins, admission is fenced.
    const expired = await this.db.$queryRaw<{ id: string }[]>`DELETE FROM "UploadReservation"
      WHERE "expiresAt" <= (clock_timestamp() AT TIME ZONE 'UTC') RETURNING "id"`;
    const names = startup ? await readdir(directory) : expired.flatMap(({ id }) => [id + '.dem', id + '.part']);
    // Before reservations, UUID.part was temporary. An unmarked .dem has no ownership proof.
    const candidates = names.filter(name => managed.test(name)
      && (name.startsWith('wrc-upload-') || name.endsWith('.part')));
    for (let start = 0; start < candidates.length; start += 256) {
      const files = candidates.slice(start, start + 256);
      const ids = files.map(file => file.split('.')[0]!);
      // A single snapshot protects both active transfers and every persisted source, regardless of job stage.
      const [leases, matches] = await this.db.$transaction([
        this.db.uploadReservation.findMany({ where: { id: { in: ids } }, select: { id: true } }),
        this.db.match.findMany({ where: { rawFilePath: { in: files.map(f => 'uploads/' + f) } }, select: { rawFilePath: true } }),
      ], { isolationLevel: 'RepeatableRead' });
      const active = new Set(leases.map(row => row.id));
      const saved = new Set(matches.map(row => row.rawFilePath));
      for (const file of files) {
        if (active.has(file.split('.')[0]!) || saved.has('uploads/' + file)) continue;
        const path = join(directory, file);
        const info = await lstat(path).catch((error: NodeJS.ErrnoException) => {
          if (error.code !== 'ENOENT') throw error;
          return null;
        });
        if (info?.isFile()) await removePartialUpload(path);
      }
    }
  }
}

export const uploadReservations = new UploadReservations(prisma);
