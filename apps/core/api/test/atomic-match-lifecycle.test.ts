import type { IncomingMessage } from 'node:http';
import { PassThrough } from 'node:stream';
import { demoResource } from '../src/application/import-source.js';
import { RemoteDemos } from '../src/infrastructure/remote-demos.js';
import { randomUUID } from 'node:crypto';
import { mkdtemp, readdir, rm, stat, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { UploadReservations } from '../src/infrastructure/upload-reservations.js';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  PrismaClient,
  UNFINISHED_JOB_STATUSES,
} from '@who-ruined/database';
import {
  createPostgresTestDatabase,
  postgresIntegrationAvailable,
  type PostgresTestDatabase,
} from '../../../../packages/database/test/postgres-test-database.js';
import { PrismaApiRepository } from '../src/infrastructure/prisma-api-repository.js';

type AtomicOperation = 'UPLOAD' | 'RESCORE' | 'DELETE';
type TransactionCheckpoint =
  | 'BEFORE_WRITE_LOCK'
  | 'AFTER_WRITE_LOCK'
  | 'AFTER_UPLOAD_MATCH_CREATED';
type CheckpointHook = (
  checkpoint: TransactionCheckpoint,
  operation: AtomicOperation,
) => void | Promise<void>;

const databases: PostgresTestDatabase[] = [];
const now = new Date('2026-11-04T00:00:00.000Z');

function deferred(): {
  promise: Promise<void>;
  resolve: () => void;
} {
  let resolve!: () => void;
  const promise = new Promise<void>((complete) => { resolve = complete; });
  return { promise, resolve };
}

class TestPrismaApiRepository extends PrismaApiRepository {
  constructor(
    private readonly client: PrismaClient,
    private readonly hook: CheckpointHook = () => undefined,
  ) {
    super();
  }

  protected override databaseClient(): PrismaClient {
    return this.client;
  }

  protected override transactionCheckpoint(
    checkpoint: TransactionCheckpoint,
    operation: AtomicOperation,
  ): void | Promise<void> {
    return this.hook(checkpoint, operation);
  }
}

async function fixture(): Promise<{
  first: PrismaClient;
  second: PrismaClient;
}> {
  const database = await createPostgresTestDatabase(2);
  databases.push(database);
  const [first, second] = database.clients as [PrismaClient, PrismaClient];
  return { first, second };
}

afterEach(async () => {
  await Promise.all(databases.splice(0).map((database) => database.dispose()));
});

async function seedMatch(
  client: PrismaClient,
  id: string,
  digest: string,
  options: { deleting?: boolean; source?: boolean } = {},
): Promise<void> {
  await client.match.create({
    data: {
      id,
      originalFileName: `${id}.dem`,
      fileSha256: digest,
      status: 'COMPLETED',
      quality: 'VALID',
      parserVersion: 'parser',
      normalizerVersion: 'normalizer',
      normalizedFilePath: options.source === false ? null : `cache/${id}.json.gz`,
      resultFilePath: options.source === false ? null : `results/${id}.json.gz`,
      deletionState: options.deleting ? 'DELETING' : null,
      deletionRequestedAt: options.deleting ? now : null,
    },
  });
}

function uploadInput(id: string, digest: string) {
  return {
    matchId: id,
    jobId: `job-${id}`,
    originalFileName: `${id}.dem`,
    fileSha256: digest,
    parserVersion: 'parser',
    normalizerVersion: 'normalizer',
    rawFilePath: `uploads/${id}.dem`,
  };
}

function rescoreInput(id: string, suffix: string) {
  return {
    jobId: `rescore-${id}-${suffix}`,
    matchId: id,
    scoringVersion: `scoring-${suffix}`,
    configHash: suffix.repeat(64).slice(0, 64),
  };
}

function coordinatedRepositories(
  firstClient: PrismaClient,
  secondClient: PrismaClient,
): {
  first: PrismaApiRepository;
  second: PrismaApiRepository;
  firstLocked: Promise<void>;
  secondStarted: Promise<void>;
  releaseFirst: () => void;
} {
  const firstLocked = deferred();
  const releaseFirst = deferred();
  const secondStarted = deferred();
  let holdFirst = true;
  const first = new TestPrismaApiRepository(firstClient, async (checkpoint) => {
    if (checkpoint !== 'AFTER_WRITE_LOCK' || !holdFirst) return;
    holdFirst = false;
    firstLocked.resolve();
    await releaseFirst.promise;
  });
  const second = new TestPrismaApiRepository(secondClient, (checkpoint) => {
    if (checkpoint === 'BEFORE_WRITE_LOCK') secondStarted.resolve();
  });
  return {
    first,
    second,
    firstLocked: firstLocked.promise,
    secondStarted: secondStarted.promise,
    releaseFirst: releaseFirst.resolve,
  };
}

async function unfinishedJobCount(client: PrismaClient): Promise<number> {
  return client.job.count({
    where: { status: { in: [...UNFINISHED_JOB_STATUSES] } },
  });
}

describe.skipIf(!postgresIntegrationAvailable)('atomic queue admission on PostgreSQL', () => {
  it('admits only one of two concurrent uploads into one free slot', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const firstAdmission = coordination.first.admitUploadedMatch(uploadInput('a', 'a'.repeat(64)), 1);
    await coordination.firstLocked;
    const secondAdmission = coordination.second.admitUploadedMatch(uploadInput('b', 'b'.repeat(64)), 1);
    await coordination.secondStarted;
    coordination.releaseFirst();

    const results = await Promise.all([firstAdmission, secondAdmission]);
    expect(results.map((result) => result.kind).sort()).toEqual(['ADMITTED', 'QUEUE_SATURATED']);
    await expect(firstClient.match.count()).resolves.toBe(1);
    await expect(unfinishedJobCount(firstClient)).resolves.toBe(1);
  });

  it('admits only one of two different concurrent rescores into one free slot', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    await seedMatch(firstClient, 'a', 'a'.repeat(64));
    await seedMatch(firstClient, 'b', 'b'.repeat(64));
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const firstAdmission = coordination.first.admitRescore(rescoreInput('a', 'a'), 1);
    await coordination.firstLocked;
    const secondAdmission = coordination.second.admitRescore(rescoreInput('b', 'b'), 1);
    await coordination.secondStarted;
    coordination.releaseFirst();

    const results = await Promise.all([firstAdmission, secondAdmission]);
    expect(results.map((result) => result.kind).sort()).toEqual(['ADMITTED', 'QUEUE_SATURATED']);
    await expect(unfinishedJobCount(firstClient)).resolves.toBe(1);
  });

  it('makes upload and rescore share the same one-slot capacity', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    await seedMatch(firstClient, 'stored', 's'.repeat(64));
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const upload = coordination.first.admitUploadedMatch(uploadInput('new', 'n'.repeat(64)), 1);
    await coordination.firstLocked;
    const rescore = coordination.second.admitRescore(rescoreInput('stored', 'r'), 1);
    await coordination.secondStarted;
    coordination.releaseFirst();

    const results = await Promise.all([upload, rescore]);
    expect(results.map((result) => result.kind).sort()).toEqual(['ADMITTED', 'QUEUE_SATURATED']);
    await expect(unfinishedJobCount(firstClient)).resolves.toBe(1);
  });

  it('returns queue saturation without partial rows when capacity is already full', async () => {
    const { first } = await fixture();
    await seedMatch(first, 'active', 'a'.repeat(64));
    await first.job.create({
      data: { id: 'active-job', matchId: 'active', type: 'PARSE', status: 'QUEUED', stage: 'QUEUED' },
    });
    await seedMatch(first, 'stored', 's'.repeat(64));
    const repository = new TestPrismaApiRepository(first);

    await expect(repository.admitUploadedMatch(uploadInput('new', 'n'.repeat(64)), 1))
      .resolves.toEqual({ kind: 'QUEUE_SATURATED' });
    await expect(repository.admitRescore(rescoreInput('stored', 'r'), 1))
      .resolves.toEqual({ kind: 'QUEUE_SATURATED' });
    await expect(first.match.findUnique({ where: { id: 'new' } })).resolves.toBeNull();
    await expect(unfinishedJobCount(first)).resolves.toBe(1);
  });
});

describe.skipIf(!postgresIntegrationAvailable)('atomic match lifecycle on PostgreSQL', () => {
  it('uses verified bytes and component versions independently of the uploaded name', async () => {
    const { first } = await fixture();
    const store = new TestPrismaApiRepository(first);
    const digest = 'd'.repeat(64);
    const initial = uploadInput('first-copy', digest);
    await expect(store.admitUploadedMatch(initial, 10)).resolves.toEqual({ kind: 'ADMITTED' });
    await expect(store.admitUploadedMatch({ ...uploadInput('renamed-copy', digest), originalFileName: 'different.dem' }, 10))
      .resolves.toMatchObject({ kind: 'DUPLICATE', match: { id: initial.matchId, parseJob: { id: initial.jobId, status: 'QUEUED' } } });
    await expect(store.admitUploadedMatch({ ...uploadInput('new-bytes', 'e'.repeat(64)), originalFileName: initial.originalFileName }, 10))
      .resolves.toEqual({ kind: 'ADMITTED' });
    await expect(store.admitUploadedMatch({ ...uploadInput('new-version', digest), parserVersion: 'another-parser' }, 10))
      .resolves.toEqual({ kind: 'ADMITTED' });
    await expect(first.match.count()).resolves.toBe(3);
    await expect(first.job.count()).resolves.toBe(3);
  });

  it('collapses concurrent identical uploads and keeps one Match and Job', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const digest = 'd'.repeat(64);
    const firstAdmission = coordination.first.admitUploadedMatch(uploadInput('first', digest), 4);
    await coordination.firstLocked;
    const secondAdmission = coordination.second.admitUploadedMatch(uploadInput('second', digest), 4);
    await coordination.secondStarted;
    coordination.releaseFirst();

    const results = await Promise.all([firstAdmission, secondAdmission]);
    expect(results.map((result) => result.kind).sort()).toEqual(['ADMITTED', 'DUPLICATE']);
    await expect(firstClient.match.count()).resolves.toBe(1);
    await expect(firstClient.job.count()).resolves.toBe(1);
  });

  it.each([true, false])('deduplicates import and manual admission atomically (import first %s)', async firstImport => {
    const { first, second } = await fixture();
    const coordination = coordinatedRepositories(first, second);
    const digest = '3'.repeat(64);
    const manual = uploadInput('manual', digest);
    const source = { provider: 'FACEIT' as const, externalMatchId: '1-07aaf28e-9232-485f-908e-a730bea9ced4', startedAt: now };
    const remote = { ...uploadInput('link', digest), source };
    const a = coordination.first.admitUploadedMatch(firstImport ? remote : manual, 1);
    await coordination.firstLocked;
    const b = coordination.second.admitUploadedMatch(firstImport ? manual : remote, 1);
    await coordination.secondStarted;
    coordination.releaseFirst();
    expect((await Promise.all([a, b])).map(r => r.kind).sort()).toEqual(['ADMITTED', 'DUPLICATE']);
    expect(await first.match.count()).toBe(1);
    expect(await first.job.count()).toBe(1);
    const matchId = firstImport ? 'link' : 'manual';
    const again = await coordination.second.admitUploadedMatch({ ...remote, source: { provider: 'FACEIT' } }, 1);
    expect(again).toMatchObject({ kind: 'DUPLICATE', match: { id: matchId } });
    expect(await first.matchImportSource.findMany()).toEqual([{ matchId, ...source }]);
  });

  it('enriches once and refuses conflicting room IDs or dates without partial updates', async () => {
    const { first } = await fixture();
    const repo = new TestPrismaApiRepository(first);
    const input = uploadInput('initial', 'e'.repeat(64));
    const provider = 'FACEIT' as const;
    await repo.admitUploadedMatch({ ...input, source: { provider } }, 1);
    const partial = { provider, externalMatchId: 'original' };
    expect((await repo.admitUploadedMatch({ ...input, source: partial }, 1)).kind).toBe('DUPLICATE');
    expect((await repo.admitUploadedMatch({
      ...input, source: { provider, externalMatchId: 'other', startedAt: now },
    }, 1)).kind).toBe('SOURCE_CONFLICT');
    expect(await first.matchImportSource.findFirst()).toMatchObject({ ...partial, startedAt: null });
    await repo.admitUploadedMatch({ ...input, source: { ...partial, startedAt: now } }, 1);
    expect((await repo.admitUploadedMatch({
      ...input, source: { ...partial, startedAt: new Date(now.getTime() + 1) },
    }, 1)).kind).toBe('SOURCE_CONFLICT');
    expect(await first.matchImportSource.findMany()).toEqual([{ matchId: 'initial', ...partial, startedAt: now }]);
    expect(await first.job.count()).toBe(1);
  });

  it('does not return a deleting duplicate as a usable upload result', async () => {
    const { first } = await fixture();
    const digest = 'd'.repeat(64);
    await seedMatch(first, 'deleting', digest, { deleting: true });

    await expect(new TestPrismaApiRepository(first).admitUploadedMatch(
      uploadInput('replacement', digest),
      4,
    )).resolves.toEqual({ kind: 'DUPLICATE_DELETING' });
    await expect(first.match.count()).resolves.toBe(1);
    await expect(first.job.count()).resolves.toBe(0);
  });

  it('collapses identical active rescores and allows another after completion', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    await seedMatch(firstClient, 'stored', 's'.repeat(64));
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const firstAdmission = coordination.first.admitRescore(rescoreInput('stored', 'a'), 4);
    await coordination.firstLocked;
    const secondAdmission = coordination.second.admitRescore({
      ...rescoreInput('stored', 'a'),
      jobId: 'duplicate-request-job',
    }, 4);
    await coordination.secondStarted;
    coordination.releaseFirst();

    const [firstResult, secondResult] = await Promise.all([firstAdmission, secondAdmission]);
    expect(firstResult).toEqual({ kind: 'ADMITTED', jobId: 'rescore-stored-a' });
    expect(secondResult).toEqual({ kind: 'DUPLICATE', jobId: 'rescore-stored-a' });
    await firstClient.job.update({
      where: { id: 'rescore-stored-a' },
      data: { status: 'COMPLETED', stage: 'COMPLETED' },
    });
    await expect(new TestPrismaApiRepository(secondClient).admitRescore({
      ...rescoreInput('stored', 'a'),
      jobId: 'rescore-after-completion',
    }, 4)).resolves.toEqual({ kind: 'ADMITTED', jobId: 'rescore-after-completion' });
    await expect(firstClient.job.count({ where: { type: 'RESCORE' } })).resolves.toBe(2);
  });

  it('serializes delete before rescore so no job can appear after DELETING', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    await seedMatch(firstClient, 'stored', 's'.repeat(64));
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const deletion = coordination.first.beginMatchDeletion('stored', now);
    await coordination.firstLocked;
    const rescore = coordination.second.admitRescore(rescoreInput('stored', 'r'), 4);
    await coordination.secondStarted;
    coordination.releaseFirst();

    await expect(deletion).resolves.toMatchObject({ kind: 'READY' });
    await expect(rescore).resolves.toEqual({ kind: 'MATCH_NOT_FOUND' });
    await expect(firstClient.job.count()).resolves.toBe(0);
    await expect(firstClient.match.findUnique({ where: { id: 'stored' } }))
      .resolves.toMatchObject({ deletionState: 'DELETING' });
  });

  it('serializes rescore before delete so deletion sees the unfinished Job', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    await seedMatch(firstClient, 'stored', 's'.repeat(64));
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const rescore = coordination.first.admitRescore(rescoreInput('stored', 'r'), 4);
    await coordination.firstLocked;
    const deletion = coordination.second.beginMatchDeletion('stored', now);
    await coordination.secondStarted;
    coordination.releaseFirst();

    await expect(rescore).resolves.toEqual({
      kind: 'ADMITTED',
      jobId: 'rescore-stored-r',
    });
    await expect(deletion).resolves.toEqual({ kind: 'MATCH_ACTIVE' });
    await expect(firstClient.job.count()).resolves.toBe(1);
    await expect(firstClient.match.findUnique({ where: { id: 'stored' } }))
      .resolves.toMatchObject({ deletionState: null });
  });

  it('rejects rescore after DELETING was already committed', async () => {
    const { first } = await fixture();
    await seedMatch(first, 'stored', 's'.repeat(64), { deleting: true });

    await expect(new TestPrismaApiRepository(first).admitRescore(
      rescoreInput('stored', 'r'),
      4,
    )).resolves.toEqual({ kind: 'MATCH_NOT_FOUND' });
    await expect(first.job.count()).resolves.toBe(0);
  });

  it('makes parallel deletes idempotent through final database removal', async () => {
    const { first: firstClient, second: secondClient } = await fixture();
    await seedMatch(firstClient, 'stored', 's'.repeat(64));
    await firstClient.report.create({
      data: {
        id: 'report',
        matchId: 'stored',
        scoringVersion: 'scoring',
        configHash: 'c'.repeat(64),
        jsonFilePath: 'reports/stored/report.json.gz',
        quality: 'VALID',
      },
    });
    const coordination = coordinatedRepositories(firstClient, secondClient);
    const firstDelete = coordination.first.beginMatchDeletion('stored', now);
    await coordination.firstLocked;
    const secondDelete = coordination.second.beginMatchDeletion('stored', now);
    await coordination.secondStarted;
    coordination.releaseFirst();

    const results = await Promise.all([firstDelete, secondDelete]);
    expect(results).toEqual([
      expect.objectContaining({ kind: 'READY' }),
      expect.objectContaining({ kind: 'READY' }),
    ]);
    expect(results[0]).toEqual(results[1]);
    await expect(Promise.all([
      coordination.first.completeMatchDeletion('stored'),
      coordination.second.completeMatchDeletion('stored'),
    ])).resolves.toEqual([{ kind: 'COMPLETED' }, { kind: 'COMPLETED' }]);
    await expect(firstClient.match.findUnique({ where: { id: 'stored' } })).resolves.toBeNull();
  });

  it('rolls back Match creation when admission fails before Job creation', async () => {
    const { first } = await fixture();
    const repository = new TestPrismaApiRepository(first, (checkpoint) => {
      if (checkpoint === 'AFTER_UPLOAD_MATCH_CREATED') {
        throw new Error('SYNTHETIC_ADMISSION_FAILURE');
      }
    });

    await expect(repository.admitUploadedMatch(uploadInput('failed', 'f'.repeat(64)), 4))
      .rejects.toThrow('SYNTHETIC_ADMISSION_FAILURE');
    await expect(first.match.count()).resolves.toBe(0);
    await expect(first.job.count()).resolves.toBe(0);
  });
});

describe.skipIf(!postgresIntegrationAvailable)('shared upload storage on PostgreSQL', () => {
  const limits = { maxUploadBytes: 100, multipartOverheadAllowanceBytes: 10, minUploadFreeBytes: 20 };

  it.each([true, false])('reserves the archive and decoded copy across connections (import first %s)', async importing => {
    const { first, second } = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'wrc-disk-'));
    const reading = deferred();
    const unlock = deferred();
    const a = new UploadReservations(first, async () => { reading.resolve(); await unlock.promise; return 269; });
    const b = new UploadReservations(second, async () => 269);
    const manual = { 'content-length': '50' };
    const pending = a.reserve(directory, limits, importing ? undefined : manual);
    await reading.promise;
    const competing = b.reserve(directory, limits, importing ? manual : undefined);
    unlock.resolve();
    const lease = await pending;
    try {
      await expect(competing).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE', status: 507 });
      expect((await first.uploadReservation.findFirst())?.bytes).toBe(importing ? 200n : 50n);
      await Promise.all([lease.release(), lease.release()]);
      const retry = await b.reserve(directory, limits, importing ? manual : undefined);
      await retry.release();
      expect(await first.uploadReservation.count()).toBe(0);
    } finally {
      await lease.release();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('aborts a live download after another connection revokes its reservation mid-write', async () => {
    const { first, second } = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'wrc-revoke-'));
    const disk = new UploadReservations(first, async () => 1000);
    const input = new PassThrough();
    const ingest = vi.fn();
    const io = new RemoteDemos(directory, limits, 2, { origin: 'http://fixture.invalid' }, disk.reserve,
      fetch, async () => input as unknown as IncomingMessage);
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const run = io.receive(demoResource('https://demos.faceit.com/cs2/test.dem.gz'), () => undefined, ingest);
    const rejected = expect(run).rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    try {
      input.write(Buffer.alloc(40));
      await vi.waitFor(async () => {
        const [file] = await readdir(directory);
        expect(file).toMatch(/\.part$/u);
        expect((await stat(join(directory, file!))).size).toBe(40);
      }, { timeout: 3000 });
      expect((await second.uploadReservation.deleteMany()).count).toBe(1);
      vi.advanceTimersByTime(30_000);
      await rejected;
      expect(input.destroyed).toBe(true);
      expect(ingest).not.toHaveBeenCalled();
      expect(await readdir(directory)).toEqual([]);
      expect(await first.job.count()).toBe(0);
    } finally {
      vi.useRealTimers();
      input.destroy();
      await run.catch(() => undefined);
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('stops locally at the deadline even if a database lock stalls renewal', async () => {
    const { first, second } = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'wrc-deadline-'));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval', 'setTimeout', 'clearTimeout', 'performance'] });
    const lease = await new UploadReservations(first, async () => 1000).reserve(directory, limits);
    try {
      await second.$transaction(async tx => {
        await tx.$queryRaw`SELECT id FROM "UploadReservation" WHERE id = ${lease.id} FOR UPDATE`;
        await vi.advanceTimersByTimeAsync(89_999);
        expect(lease.signal.aborted).toBe(false);
        vi.advanceTimersByTime(1);
        expect(lease.signal.aborted).toBe(true);
      });
    } finally {
      vi.useRealTimers();
      await lease.release();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('cannot renew or consume an expired row before the next cleanup sweep', async () => {
    const { first, second } = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'wrc-expired-'));
    vi.useFakeTimers({ toFake: ['setInterval', 'clearInterval'] });
    const lease = await new UploadReservations(first, async () => 1000).reserve(directory, limits);
    try {
      await writeFile(join(directory, lease.id + '.dem'), 'incomplete');
      await second.uploadReservation.update({ where: { id: lease.id }, data: { expiresAt: new Date(0) } });
      vi.advanceTimersByTime(30_000);
      await vi.waitFor(() => expect(lease.signal.aborted).toBe(true));
      const input = { ...uploadInput(lease.id, 'c'.repeat(64)), reservationId: lease.id };
      expect((await new TestPrismaApiRepository(first).admitUploadedMatch(input, 1)).kind).toBe('RESERVATION_LOST');
      // Another process may have claimed the expired row but crashed before unlinking the demo.
      await second.uploadReservation.delete({ where: { id: lease.id } });
      await lease.release();
      expect(await readdir(directory)).toEqual([]);
    } finally {
      vi.useRealTimers();
      await lease.release();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('protects the in-flight admission snapshot and reclaims the source after a rolled back transaction', async () => {
    const { first, second } = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'wrc-rollback-'));
    const disk = new UploadReservations(first, async () => 1000);
    const restart = new UploadReservations(second);
    const lease = await disk.reserve(directory, limits, {});
    try {
      const file = lease.id + '.dem';
      await writeFile(join(directory, file), 'fixture');
      const repo = new TestPrismaApiRepository(first, async checkpoint => {
        if (checkpoint !== 'AFTER_UPLOAD_MATCH_CREATED') return;
        await restart.recover(directory, true);
        expect(await readdir(directory)).toEqual([file]);
        throw new Error('forced rollback');
      });
      const input = { ...uploadInput(lease.id, 'c'.repeat(64)), reservationId: lease.id };
      await expect(repo.admitUploadedMatch(input, 1)).rejects.toThrow('forced rollback');
      expect(await first.match.count()).toBe(0);
      expect(await first.uploadReservation.count()).toBe(1);
      await first.uploadReservation.update({ where: { id: lease.id }, data: { expiresAt: new Date(0) } });
      await restart.recover(directory);
      expect(await readdir(directory)).toEqual([]);
    } finally {
      await lease.release();
      await rm(directory, { recursive: true, force: true });
    }
  });

  it('recovers abandoned files, fences stale admission and protects accepted and active uploads', async () => {
    const { first, second } = await fixture();
    const directory = await mkdtemp(join(tmpdir(), 'wrc-recovery-'));
    const disk = new UploadReservations(first, async () => 1000);
    const restart = new UploadReservations(second);
    const repo = new TestPrismaApiRepository(first);
    const abandoned = await disk.reserve(directory, limits);
    const active = await disk.reserve(directory, limits, {});
    const accepted = await disk.reserve(directory, limits, {});
    const names = [accepted.id + '.dem', active.id + '.dem', abandoned.id + '.dem', abandoned.id + '.part',
      'personal.dem', 'unrelated.part', randomUUID() + '.part', randomUUID() + '.dem'];
    const admission = (id: string, key: string) => ({ ...uploadInput(id, key.repeat(64)), reservationId: id });
    try {
      for (const name of names) await writeFile(join(directory, name), Buffer.from('fixture'));
      expect((await repo.admitUploadedMatch(admission(accepted.id, 'a'), 2)).kind).toBe('ADMITTED');
      await first.uploadReservation.update({ where: { id: abandoned.id }, data: { expiresAt: new Date(0) } });
      await restart.recover(directory, true);
      expect((await repo.admitUploadedMatch(admission(abandoned.id, 'b'), 2)).kind).toBe('RESERVATION_LOST');
      await accepted.release();
      expect((await readdir(directory)).sort()).toEqual([names[0], names[1], names[4], names[5], names[7]].sort());
      await active.release();
      await restart.recover(directory, true);
      expect((await readdir(directory)).sort()).toEqual([names[0], names[4], names[5], names[7]].sort());
      expect(await first.job.count()).toBe(1);
    } finally {
      await Promise.all([accepted.release(), active.release(), abandoned.release()]);
      await rm(directory, { recursive: true, force: true });
    }
  });
});
