import { basename, dirname, resolve } from 'node:path';
import { parseArgs } from 'node:util';
import { stdout } from 'node:process';
import { FileArtifactStore, parseCanonicalMatchResult } from '@who-ruined/artifacts';
import {
  publicApiErrorEnvelopeSchema, evpReportSchema, matchAnalyticsSchema, matchDataSchema, matchPublicationStateSchema,
  playerStyleRegistryVersion, playerStyleReportSchema, playerStyleScopeSchema, storedPlayerRadarReportSchema,
  replayMetadataSchema, versionedReplayRoundSchema,
} from '@who-ruined/contracts';
import { prepareRoleSpace, observeReplayWeapons, playerStyleRegistry, projectPlayerStyle, type PlayerStyleReplayWeapon, type PlayerStyleSources } from '@who-ruined/scoring';
import { resolveWorkerRuntimeConfig } from './runtime-config.js';

const limits = resolveWorkerRuntimeConfig({});
const help = [
  'player-style:project --match <id> [--api <base-URL>] [--player <id>] [--scope MATCH|T|CT|ALL] [--replay]',
  'player-style:project --artifact <exported-canonical.json.gz> [--sha256 <file-SHA256>] [--player <id>] [--scope MATCH|T|CT|ALL]',
  'player-style:project --registry',
].join('\n');

async function readHttpJson(response: Response): Promise<unknown> {
  const maxBytes = response.ok ? limits.maxResultJsonBytes : 64 * 1024;
  if (!response.body) throw new Error('Empty HTTP response');
  const chunks: Uint8Array[] = [];
  let length = 0;
  const reader = response.body.getReader();
  try {
    for (;;) {
      const result = await reader.read();
      if (result.done) break;
      length += result.value.byteLength;
      if (length > maxBytes) {
        await reader.cancel();
        throw new Error('HTTP response exceeded the size limit');
      }
      chunks.push(result.value);
    }
  } finally {
    reader.releaseLock();
  }
  return JSON.parse(Buffer.concat(chunks).toString('utf8')) as unknown;
}

async function fromHttp(api: string, matchId: string, includeReplay: boolean): Promise<PlayerStyleSources> {
  const base = new URL(api);
  if (!['http:', 'https:'].includes(base.protocol) || base.username || base.password || base.search || base.hash) {
    throw new Error('API base must be an HTTP(S) URL without credentials, query, or fragment');
  }
  const path = base.href.replace(/\/$/u, '') + '/matches/' + encodeURIComponent(matchId);
  async function get<T>(suffix: string, schema: { parse(value: unknown): T }, allowMissing = false): Promise<T | null> {
    const response = await fetch(path + suffix, { redirect: 'error', signal: AbortSignal.timeout(30_000) });
    if (allowMissing && response.status === 404) {
      await response.body?.cancel();
      return null;
    }
    const data = await readHttpJson(response);
    if (!response.ok) {
      const failure = publicApiErrorEnvelopeSchema.safeParse(data);
      const code = failure.success ? failure.data.error.code : null;
      if (allowMissing && response.status === 409 && (code === 'REPORT_NOT_READY' || code === 'REPLAY_UNAVAILABLE'
        || (suffix === '/evp' && code === 'REPORT_POLICY_MISMATCH'))) return null;
      throw new Error('GET ' + (suffix || 'normalized match') + ' returned HTTP ' + response.status + (code ? ' (' + code + ')' : ''));
    }
    return schema.parse(data);
  }
  const [match, analytics, radar, publication, evp] = await Promise.all([
    get('', matchDataSchema), get('/analytics', matchAnalyticsSchema, true), get('/radar', storedPlayerRadarReportSchema, true),
    get('/measured-stats', matchPublicationStateSchema, true), get('/evp', evpReportSchema, true),
  ]);
  if (!match || match.matchId !== matchId) throw new Error('Normalized match binding mismatch');
  const replayWeapons = new Map<string, NonNullable<ReturnType<PlayerStyleReplayWeapon['get']>>[number][]>();
  const metadata = includeReplay ? await get('/replay?version=2', replayMetadataSchema, true) : null;
  if (metadata?.availability === 'AVAILABLE') {
    const space = prepareRoleSpace(match);
    const valid = new Set(match.rounds.filter(round => round.isValid).map(round => round.id));
    for (const round of metadata.rounds) {
      if (!valid.has(round.id) || round.sampleCount === 0) continue;
      const path = '/replay/rounds/' + encodeURIComponent(round.id) + '?version=2';
      const data = await get(path, versionedReplayRoundSchema, true);
      if (data?.schemaVersion !== 'm4.7-replay-round@2') continue;
      if (data.replay.round.id !== round.id) throw new Error('Replay round response mismatch');
      for (const [playerId, observations] of observeReplayWeapons(match, metadata, data, space)) {
        const existing = replayWeapons.get(playerId);
        if (existing) existing.push(...observations);
        else replayWeapons.set(playerId, [...observations]);
      }
    }
  }
  return { match, analytics, radar, publication, evp, ...(includeReplay ? { replayWeapons } : {}) };
}

async function main(): Promise<void> {
  const { values } = parseArgs({ options: {
    match: { type: 'string' }, player: { type: 'string' }, scope: { type: 'string', default: 'MATCH' },
    api: { type: 'string' }, artifact: { type: 'string' }, sha256: { type: 'string' },
    registry: { type: 'boolean' }, help: { type: 'boolean' }, replay: { type: 'boolean' },
  } });
  if (values.help) {
    stdout.write(help + '\n');
    return;
  }
  if (values.registry) {
    stdout.write(JSON.stringify({ schemaVersion: playerStyleRegistryVersion, metrics: playerStyleRegistry }, null, 2) + '\n');
    return;
  }
  const requestedScope = values.scope === 'ALL' ? null : playerStyleScopeSchema.parse(values.scope);
  let sources: PlayerStyleSources;
  if (values.artifact) {
    if (values.match || values.api || values.replay || !values.artifact.endsWith('.json.gz')
      || (values.sha256 && !/^[a-f0-9]{64}$/u.test(values.sha256))) throw new Error(help);
    const file = resolve(values.artifact);
    const store = new FileArtifactStore(dirname(file), {
      compressedBytes: limits.maxResultCompressedBytes, decompressedBytes: limits.maxResultJsonBytes, jsonDepth: limits.maxResultJsonDepth,
    });
    const canonical = parseCanonicalMatchResult(await store.readGzipJson(basename(file), values.sha256));
    sources = { canonical, match: canonical.artifact.match };
  } else {
    if (values.sha256 || !values.match || !/^[a-zA-Z0-9_-]{1,128}$/u.test(values.match)) throw new Error(help);
    sources = await fromHttp(values.api ?? 'http://127.0.0.1:5173/api/v1', values.match, values.replay ?? false);
  }
  const project = (scope: 'MATCH' | 'T' | 'CT') => playerStyleReportSchema.parse(projectPlayerStyle(sources, scope, values.player));
  const result = requestedScope === null ? (['MATCH', 'T', 'CT'] as const).map(project) : project(requestedScope);
  stdout.write(JSON.stringify(result, null, 2) + '\n');
}

void main().catch((error: unknown) => {
  process.stderr.write((error instanceof Error ? error.message : 'Player style projection failed') + '\n');
  process.exitCode = 1;
});
