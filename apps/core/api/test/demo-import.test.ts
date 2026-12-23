import { createHash, randomUUID } from 'node:crypto';
import { mkdtemp, readdir, readFile, rename, rm } from 'node:fs/promises';
import type { IncomingMessage } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Readable } from 'node:stream';
import { gzipSync, zstdCompressSync } from 'node:zlib';
import { afterEach, beforeEach, expect, it, vi } from 'vitest';
import { demoImportSchema } from '@who-ruined/contracts';
import { classifyLink, demoResource, ImportFailure } from '../src/application/import-source.js';
import { ImportDemos } from '../src/application/use-cases/import-demos.js';
import * as storage from '../src/upload-storage.js';
import { download } from '../src/infrastructure/demo-download.js';
import { RemoteDemos } from '../src/infrastructure/remote-demos.js';
import { resolveUploadConfig } from '../src/upload-config.js';

const steam = 'http://replay123.valve.net/730/003746913113794936940_1899413587.dem.bz2';
const roomId = '1-07aaf28e-9232-485f-908e-a730bea9ced4';
const room = 'https://www.faceit.com/en/cs2/room/' + roomId;
const cdn = 'https://demos-europe-central-faceit-cdn.s3.eu-central-003.backblazeb2.com/cs2/';
const faceit = cdn + roomId + '-1-1.dem.zst?X-Amz-Signature=synthetic';
const code = 'CSGO-Coz6J-9ELzj-5SyyH-P9ixF-RTZfE';
const fixture = Buffer.from('PBDEMS2\0fixture-123456789');
const bz = Buffer.from('QlpoOTFBWSZTWTDuQAMAAAhfgEAAAAI/4BYCSAADIBZAIAAxQaNGgyA0KGgANqBoQIPdCMp0qMZMxzW/IifF3JFOFCQMO5AAwA==', 'base64');
const zst = zstdCompressSync(fixture);
const gz = gzipSync(fixture);
const noAuth = { origin: 'http://fixture.invalid' };
const accepted = { matchId: 'match', jobId: 'job', duplicate: false };
let dir: string;
beforeEach(async () => { dir = await mkdtemp(join(tmpdir(), 'wrc-import-')); });
afterEach(async () => { await rm(dir, { recursive: true, force: true }); });

async function reserve(directory: string) {
  const id = randomUUID();
  return { id, signal: new AbortController().signal, release: async () => {
    await rm(join(directory, id + '.part'), { force: true });
    await rm(join(directory, id + '.dem'), { force: true });
  } };
}

function reply(data: Buffer, status = 200, location?: string): IncomingMessage {
  return Object.assign(Readable.from([data]), {
    complete: true, statusCode: status, headers: location ? { location } : {},
  }) as IncomingMessage;
}

it('classifies provider links and rejects lookalikes, custom ports, userinfo and unrelated files', () => {
  for (const link of [code, 'steam://rungame/730/76561202255233023/+csgo_download_match%20' + code]) {
    expect(classifyLink(link).kind).toBe('SHARE');
  }
  expect(classifyLink(room + '/scoreboard')).toEqual({ kind: 'ROOM', id: roomId });
  for (const link of [steam, faceit, 'https://demos.faceit.com/cs2/m.dem.gz']) expect(classifyLink(link).kind).toBe('DIRECT');
  for (const link of [code.slice(1), 'file:///local.dem', room + '-x', steam.replace('.net', '.net:123'),
    faceit.replace('europe-central', 'europe-untrusted'), steam.replace('.net', '.net.invalid'), steam.replace('730/', '730/../730/'), faceit.replace('cs2/', 'admin/'),
    'https://evil@demos.faceit.com/cs2/a.dem.gz', 'https://127.0.0.1/cs2/a.dem.gz']) expect(() => classifyLink(link)).toThrow('INVALID_LINK');
});

it('pins the validated address and blocks non-public or mixed DNS answers and unsafe redirects', async () => {
  const resource = demoResource(steam);
  const signal = AbortSignal.timeout(2000);
  const pub = { address: '8.8.8.8', family: 4 };
  const open = vi.fn(async () => reply(gz));
  for (const address of ['127.0.0.1', '169.254.169.254', '192.168.10.153', '100.64.0.1', '::1', '::ffff:10.1.1.1', 'fc00::1', 'fe80::2']) {
    await expect(download(resource, signal, 512, async () => [pub, { address, family: address.includes(':') ? 6 : 4 }], open))
      .rejects.toThrow('INVALID_LINK');
  }
  expect(open).not.toHaveBeenCalled();
  await download(resource, signal, 512, async () => [pub], open);
  expect(open).toHaveBeenCalledWith(resource.url, pub, signal);
  for (const location of ['http://127.0.0.1/a.dem', faceit, steam]) {
    let calls = 0;
    await expect(download(resource, signal, 512, async () => ++calls === 1 ? [pub] : [{ address: '10.0.0.1', family: 4 }],
      async () => reply(gz, 302, location))).rejects.toThrow('INVALID_LINK');
  }
});

it('aborts stalled DNS before attempting a connection', async () => {
  const stop = new AbortController();
  const open = vi.fn(async () => reply(gz));
  const pending = download(demoResource(steam), stop.signal, 512, () => new Promise(() => undefined), open);
  stop.abort();
  await expect(pending).rejects.toThrow('TRANSFER_FAILED');
  expect(open).not.toHaveBeenCalled();
});

it('rejects expired links before DNS and distinguishes storage expiry and download errors', async () => {
  const dns = vi.fn(async () => [{ address: '8.8.8.8', family: 4 }]);
  const signal = AbortSignal.timeout(2000);
  await expect(download(demoResource(faceit + '&X-Amz-Date=20230101T000000Z&X-Amz-Expires=300'), signal, 512, dns))
    .rejects.toThrow('EXPIRED');
  expect(dns).not.toHaveBeenCalled();
  for (const [status, error] of [[404, 'NOT_AVAILABLE'], [410, 'EXPIRED'], [403, 'ACCESS_DENIED'], [429, 'RATE_LIMITED']] as const) {
    await expect(download(demoResource(steam), signal, 512, dns, async () => reply(bz, status))).rejects.toThrow(error);
  }
});

it.each([[steam, bz], [faceit, zst], [faceit.replace('.zst', '.gz'), gz], [steam.replace('.bz2', ''), fixture]] as const)(
  'passes only decoded bytes and their SHA to the existing ingest boundary (%#)', async (url, bytes) => {
    const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, noAuth, reserve, fetch, async () => reply(bytes));
    const stages: string[] = [];
    await io.receive(demoResource(url), stage => stages.push(stage), async file => {
      expect(await readFile(file.path)).toEqual(fixture);
      expect(file.fileSha256).toBe(createHash('sha256').update(fixture).digest('hex'));
      await rename(file.path, join(dir, 'accepted.dem'));
      return accepted;
    });
    expect(stages).toEqual(['DOWNLOADING', ...(bytes === fixture ? [] : ['UNPACKING']), 'ADMITTING']);
    expect(await readdir(dir)).toHaveLength(1);
  });

it.each(['gz', 'zst'])('stops %s decoding on lease loss and removes both files even without database cleanup', async suffix => {
  const controller = new AbortController();
  const bytes = Buffer.alloc(1024 * 1024);
  const archive = suffix === 'gz' ? gzipSync(bytes) : zstdCompressSync(bytes);
  const release = vi.fn(async () => undefined);
  const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, noAuth,
    async () => ({ id: randomUUID(), signal: controller.signal, release }), fetch, async () => reply(archive));
  const ingest = vi.fn();
  const digest = storage.uploadDigest();
  const spy = vi.spyOn(storage, 'uploadDigest').mockReturnValueOnce(digest);
  digest.digesting.once('data', () => controller.abort());
  try {
    await expect(io.receive(demoResource(faceit.replace('.zst', '.' + suffix)), () => undefined, ingest))
      .rejects.toMatchObject({ code: 'STORAGE_UNAVAILABLE' });
    expect(controller.signal.aborted).toBe(true);
    expect(digest.digesting.destroyed).toBe(true);
    expect(ingest).not.toHaveBeenCalled();
    expect(release).toHaveBeenCalledOnce();
    expect(await readdir(dir)).toEqual([]);
  } finally { spy.mockRestore(); }
});

it('cleans up truncated streams, invalid archives and separate compressed and expanded size failures', async () => {
  const ingest = vi.fn(async () => accepted);
  for (const [url, bytes, limit, error] of [
    [faceit, zst.subarray(0, -2), 500, 'BAD_ARCHIVE'], [steam, bz.subarray(0, -6), 500, 'BAD_ARCHIVE'],
    [faceit.replace('.zst', '.gz'), gz.subarray(0, -3), 500, 'BAD_ARCHIVE'],
    [steam, gz, 500, 'BAD_ARCHIVE'], [steam, bz, 20, 'SIZE_LIMIT'],
    [faceit.replace('.zst', '.gz'), gzipSync(Buffer.alloc(1024)), 100, 'SIZE_LIMIT'],
    [steam, bz, 500, 'TRANSFER_FAILED'],
  ] as const) {
    const io = new RemoteDemos(dir, { ...resolveUploadConfig({}), maxUploadBytes: limit }, 2, noAuth, reserve, fetch, async () => {
      const result = reply(bytes);
      if (error === 'TRANSFER_FAILED') result.complete = false;
      return result;
    });
    await expect(io.receive(demoResource(url), () => undefined, ingest)).rejects.toThrow(error);
    expect(await readdir(dir)).toEqual([]);
  }
  expect(ingest).not.toHaveBeenCalled();
});

it('completes a mixed batch independently without echoing signed URLs or requesting a browser-provided signature', async () => {
  const api = vi.fn(async () => Response.json({
    matchId: roomId, status: 'OK', startedAt: '2025-01-03T00:00:00.000Z',
    demos: [faceit, 'https://demos.faceit.com/cs2/two.dem.gz', 'https://invalid.invalid/x'],
  }));
  const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, noAuth, reserve, api, async resource => {
    if (!resource.url.search) throw new ImportFailure('ACCESS_DENIED');
    return reply(zst);
  });
  const jobs = new ImportDemos(io, async (_, source) => {
    expect(source).toMatchObject({ provider: 'FACEIT', externalMatchId: roomId, startedAt: new Date('2025-01-03') });
    return { ...accepted, duplicate: true, reuseStatus: 'ANALYSIS_IN_PROGRESS' };
  }, { create: randomUUID });
  const start = jobs.start([room, code, 'invalid']);
  expect(start.items.every(row => row.state.stage === 'CHECKING')).toBe(true);
  await vi.waitFor(() => {
    const view = demoImportSchema.parse(jobs.status(start.id));
    expect(view.items.map(item => item.state.stage === 'FAILED' ? item.state.code : item.state.stage))
      .toEqual(['ACCEPTED', 'FACEIT_DOWNLOADS_REQUIRED', 'INVALID_LINK', 'STEAM_GC_REQUIRED', 'INVALID_LINK']);
    expect(JSON.stringify(view)).not.toContain('Signature');
  }, { timeout: 5000 });
  expect(api).toHaveBeenCalledTimes(1);
  expect(await readdir(dir)).toEqual([]);
});

it('only signs Data API resources, revalidates the signed host and keeps secrets off the download request', async () => {
  const signer = vi.fn(async () => Response.json({ payload: { download_url: faceit } }));
  const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, {
    ...noAuth, downloadsOrigin: 'https://api.faceit.com', token: 'fixture-secret',
  }, reserve, signer, async resource => {
    if (!resource.url.search) throw new ImportFailure('ACCESS_DENIED');
    expect(resource.url.href).toBe(faceit);
    return reply(zst);
  });
  const resource = demoResource('https://demos.faceit.com/cs2/test.dem.zst');
  resource.source.externalMatchId = roomId;
  await io.receive(resource, () => undefined, async () => accepted);
  expect(signer).toHaveBeenCalledTimes(1);
  signer.mockImplementationOnce(async () => Response.json({ payload: { download_url: 'https://evil.invalid/test.dem' } }));
  await expect(io.receive(resource, () => undefined, async () => accepted)).rejects.toThrow('INVALID_LINK');
});

it('honours the signer cooldown, refuses missing permission and never signs a user-supplied link', async () => {
  const signer = vi.fn(async () => new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  const transfer = vi.fn(async (): Promise<IncomingMessage> => { throw new ImportFailure('ACCESS_DENIED'); });
  const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, {
    ...noAuth, downloadsOrigin: 'https://api.faceit.com', token: 'fixture-secret',
  }, reserve, signer, transfer);
  const direct = demoResource('https://demos.faceit.com/cs2/one.dem.zst');
  const resource = { ...direct, source: { ...direct.source, externalMatchId: roomId } };
  signer.mockImplementationOnce(async () => new Response(null, { status: 403 }));
  for (const code of ['FACEIT_DOWNLOADS_REQUIRED', 'RATE_LIMITED', 'RATE_LIMITED']) {
    await expect(io.receive(resource, () => undefined, async () => accepted)).rejects.toThrow(code);
  }
  expect(transfer).toHaveBeenCalledTimes(3);
  await expect(io.receive(direct, () => undefined, async () => accepted)).rejects.toThrow('ACCESS_DENIED');
  expect(transfer).toHaveBeenCalledTimes(4);
  expect(signer).toHaveBeenCalledTimes(2);
});

it('bounds pending transfers and cleans up when ordinary admission rejects the file', async () => {
  const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, noAuth, reserve, fetch, async () => reply(gz));
  const url = faceit.replace('.zst', '.gz');
  const jobs = new ImportDemos(io, async () => { throw new Error('private details'); }, { create: randomUUID });
  const a = jobs.start([url, url, url]);
  const b = jobs.start([url, url, url]);
  expect(() => jobs.start([url])).toThrow('Import queue busy');
  await vi.waitFor(() => {
    for (const batch of [a, b]) {
      for (const row of jobs.status(batch.id).items) expect(row.state).toEqual({ stage: 'FAILED', code: 'INGEST_FAILED' });
    }
  }, { timeout: 5000 });
  expect(await readdir(dir)).toEqual([]);
});

it('streams a public matchroom file from the first GET without a signer and never signs unrelated failures', async () => {
  const signer = vi.fn(async () => new Response(null, { status: 500 }));
  const transfer = vi.fn(async () => reply(zst));
  const io = new RemoteDemos(dir, resolveUploadConfig({}), 2, noAuth, reserve, signer, transfer);
  const resource = demoResource('https://demos.faceit.com/cs2/public.dem.zst');
  resource.source.externalMatchId = roomId;
  await io.receive(resource, () => undefined, async file => {
    expect(await readFile(file.path)).toEqual(fixture);
    return accepted;
  });
  expect(transfer).toHaveBeenCalledTimes(1);
  for (const code of ['RATE_LIMITED', 'NOT_AVAILABLE', 'EXPIRED', 'INVALID_LINK', 'TRANSFER_FAILED'] as const) {
    transfer.mockRejectedValueOnce(new ImportFailure(code));
    await expect(io.receive(resource, () => undefined, async () => accepted)).rejects.toThrow(code);
  }
  expect(signer).not.toHaveBeenCalled();
});
