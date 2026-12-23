import { afterEach, expect, it, vi } from 'vitest';
import { h3PolicyDigest, h3PolicyId, profileMetricIds, profileSteamIdSchema, type PlayerMeasurement, type ProfilePlayerMatch } from '@who-ruined/contracts';
import { ProfileAggregateBuilder } from '../src/aggregate.js';
import { ProfilesController } from '../src/profiles-controller.js';
import { ProfileQueries, decodeHistoryCursor, encodeHistoryCursor } from '../src/read-profiles.js';
import { MatchPublicationClient, ProfileSynchronization } from '../src/synchronization.js';
import { enrichHistoricalMeasurements, type ProfileMatch, ProfileStore } from '../src/store.js';

const steamId = '76561198000000001';
const measure = (numerator: number | null, observedRounds: number | null, denominator: number | null = null): PlayerMeasurement => ({
  status: numerator === null ? 'UNAVAILABLE' : observedRounds !== null && observedRounds < 10 ? 'PARTIAL' : 'AVAILABLE',
  numerator, denominator, observedRounds, expectedRounds: 10,
});
function match(matchId: string, displayName: string, outcome: ProfilePlayerMatch['outcome'], measurements: Partial<ProfilePlayerMatch['measurements']>): ProfileMatch {
  return {
    matchId, fileSha256: 'a'.repeat(64), uploadedAt: '2026-11-27T12:00:00.000Z',
    playedAt: null, map: 'de_mirage', quality: 'VALID',
    policy: { id: h3PolicyId, digest: h3PolicyDigest },
    player: {
      playerId: steamId, steamId, teamId: 'team-a', teamLabel: 'A', displayName, outcome,
      measurements: { ...Object.fromEntries(profileMetricIds.map(id => [id, measure(null, null)])), ...measurements } as ProfilePlayerMatch['measurements'],
      radar: null, rating: null, awards: { mvp: false, whoRuined: null, evp: [] },
    },
  };
}

it('aggregates rates only over measured opportunities and keeps independent facts and genuine zeros', () => {
  const summary = new ProfileAggregateBuilder(steamId);
  summary.add(match('newer', 'New nickname', 'WIN', { kills: measure(8, 10), adr: measure(250, 10, 10), kast: measure(7, 10, 10), heDamage: measure(0, 10), enemyBlindSeconds: measure(2, null) }));
  summary.add(match('earlier', 'Earlier nickname', 'DRAW', { kills: measure(6, 10), adr: measure(120, 3, 3), kast: measure(3, 3, 3), heDamage: measure(0, 10) }));
  summary.add(match('unknown', 'Older nickname', 'UNKNOWN', { kills: measure(0, 10), adr: measure(null, null) }));
  const profile = summary.build()!;
  expect(profile).toMatchObject({ displayName: 'New nickname', steamId, matchCount: 3, results: {
    wins: 1, losses: 0, draws: 1, unknown: 1, winRate: { value: 50, status: 'PARTIAL', observedMatches: 2 },
  } });
  expect(profile.measurements.adr).toMatchObject({ value: 370 / 13, numerator: 370, denominator: 13, observedRounds: 13, expectedRounds: 30, status: 'PARTIAL' });
  expect(profile.measurements.kast).toMatchObject({ value: 10 / 13 * 100, status: 'PARTIAL' });
  expect(profile.measurements.kills).toMatchObject({ value: 14, observedMatches: 3, status: 'AVAILABLE' });
  expect(profile.measurements.heDamage).toMatchObject({ value: 0, status: 'PARTIAL', observedMatches: 2 });
  expect(profile.measurements.enemyBlindSeconds).toMatchObject({ value: 2, observedRounds: null, status: 'PARTIAL' });
  expect(profile.measurements.damage).toMatchObject({ value: null, status: 'UNAVAILABLE' });
  expect(profile.awards.evp.value).toBe(0);
  expect(profile.awards.whoRuined.value).toBeNull();
});

it('recognizes exact desktop SteamID64s without guessing bots, nicknames or zero IDs', () => {
  for (const value of [null, '0', 'bot', '76561197960265728', '76561202255233024', '7656119ABCDEFGHIJ']) {
    expect(profileSteamIdSchema.safeParse(value).success).toBe(false);
  }
  expect(profileSteamIdSchema.parse(steamId)).toBe(steamId);
  expect(profileSteamIdSchema.parse('76561198000000002')).not.toBe(steamId);
});

it('round-trips history cursors and rejects invalid dates and malformed match IDs', () => {
  const data = { time: '2026-11-27T12:00:00.000Z', matchId: 'match-1' };
  expect(decodeHistoryCursor(encodeHistoryCursor(data))).toEqual(data);
  expect(decodeHistoryCursor(encodeHistoryCursor({ ...data, time: 'November 27' }))).toBeNull();
  expect(decodeHistoryCursor(encodeHistoryCursor({ ...data, matchId: '../other' }))).toBeNull();
});

afterEach(() => vi.unstubAllGlobals());

it('accepts same-or-newer snapshots after delayed delivery and rejects wrong bindings', async () => {
  const client = new MatchPublicationClient(new URL('http://localhost:3000'), 'a'.repeat(64));
  const signal = new AbortController().signal;
  const state = { schemaVersion: 'match-publication-state@1', revision: '8', state: 'EXCLUDED', matchId: 'match-1' };
  vi.stubGlobal('fetch', vi.fn(async () => Response.json(state)));
  await expect(client.state('match-1', 2n, signal)).resolves.toEqual(state);
  await expect(client.state('match-1', 9n, signal)).rejects.toThrow('PUBLICATION_STATE_BINDING_MISMATCH');
  await expect(client.state('another', 2n, signal)).rejects.toThrow('PUBLICATION_STATE_BINDING_MISMATCH');
});

it('does not report a reset checkpoint ready from an earlier successful poll', async () => {
  const client = new MatchPublicationClient(new URL('http://localhost:3000'), 'a'.repeat(64));
  vi.spyOn(client, 'list').mockResolvedValue([{ revision: '10', matchId: 'match-1', kind: 'RESULT_PUBLISHED' }]);
  const sync = new ProfileSynchronization({
    cursor: vi.fn(async () => 9n), receive: vi.fn(), pending: vi.fn(async () => []),
    apply: vi.fn(), failed: vi.fn(), backfillNext: vi.fn(), completeReplay: vi.fn(),
  }, client);
  await sync.poll(new AbortController().signal);
  expect(sync.readiness('10').feedCaughtUp).toBe(true);
  expect(sync.readiness('0').feedCaughtUp).toBe(false);
});

it('keeps the feed stale on a full page, on a newer snapshot, and on a snapshot connection failure', async () => {
  const client = new MatchPublicationClient(new URL('http://localhost:3000'), 'synthetic');
  const list = vi.spyOn(client, 'list').mockResolvedValue([]);
  const pending = vi.fn<ProfileStore['pending']>().mockResolvedValue([]);
  const completeReplay = vi.fn();
  const sync = new ProfileSynchronization({
    cursor: vi.fn(async () => 100n), receive: vi.fn(), pending,
    apply: vi.fn(), failed: vi.fn(), backfillNext: vi.fn(), completeReplay,
  }, client);
  const signal = new AbortController().signal;
  list.mockResolvedValueOnce(Array.from({ length: 100 }, (_, i) => ({
    revision: String(i + 101), matchId: 'match-' + i, kind: 'RESULT_PUBLISHED',
  })));
  await sync.poll(signal);
  expect(sync.readiness('200')).toMatchObject({ sourceOnline: true, feedCaughtUp: false });

  const work = { matchId: 'match-1', revision: 100n, attempts: 0, retryAt: new Date(0), affectedSteamIds: null };
  pending.mockResolvedValueOnce([work]).mockResolvedValueOnce([work]);
  vi.stubGlobal('fetch', vi.fn()
    .mockResolvedValueOnce(Response.json({ schemaVersion: 'match-publication-state@1', state: 'EXCLUDED', matchId: work.matchId, revision: '101' }))
    .mockRejectedValueOnce(new TypeError('Synthetic Core transport failure')));
  await sync.poll(signal);
  expect(sync.readiness('100')).toMatchObject({ sourceOnline: true, feedCaughtUp: false });
  await sync.poll(signal);
  expect(sync.readiness('100')).toMatchObject({ sourceOnline: false, feedCaughtUp: false });
  expect(completeReplay).not.toHaveBeenCalled();

  await sync.poll(signal);
  expect(sync.readiness('100')).toMatchObject({ sourceOnline: true, feedCaughtUp: true });
});

it('keeps side ratios weighted across the entire history and distinct from match measurements', () => {
  const builder = new ProfileAggregateBuilder(steamId);
  for (let i = 0; i < 21; i++) {
    const row = match(String(i), 'Player', 'WIN', {});
    const side = { rounds: measure(10,10), kills: measure(0,10), deaths: measure(null,null), assists: measure(1,10),
      adr: measure(i === 20 ? 210 : 0, 9, 10), kast: measure(7, 9, 10) };
    row.player.sides = { schemaVersion: 'profile-sides@1', T: side, CT: side };
    builder.add(row);
  }
  expect(builder.build()?.sides?.T).toMatchObject({
    adr: { numerator: 210, denominator: 210, value: 1, totalMatches: 21, status: 'PARTIAL' },
    kast: { value: 70 }, kills: { value: 0 }, deaths: { value: null },
  });
});

it('upgrades only legacy MATCH buckets on a bound feed replay and preserves partial sums across matches', () => {
  const { player, ...header } = match('one', 'Saved', 'WIN', { doubleKills: measure(1, 10), kills: measure(8, 10) });
  const corrected = { ...player, multiKillVersion: 'match-multi-kills@1' as const,
    awards: { ...player.awards, mvp: true },
    measurements: { ...player.measurements, kills: measure(80, 10), doubleKills: measure(null, 9), tripleKills: measure(1, 9) } };
  const state = { ...header, schemaVersion: 'match-publication-state@1' as const, revision: '4', state: 'PUBLISHED' as const,
    players: [corrected] };
  const old = { fileSha256: header.fileSha256, revision: 4n, players: [{ player, steamId }] };
  const [updated] = enrichHistoricalMeasurements(old, state);
  expect(updated).toMatchObject({ awards: player.awards, measurements: { kills: player.measurements.kills,
    doubleKills: measure(null, 9), tripleKills: measure(1, 9) } });
  expect(enrichHistoricalMeasurements({ ...old, players: [{ player: updated, steamId }] }, state)).toEqual([]);
  expect(enrichHistoricalMeasurements({ ...old, revision: 5n }, state)).toEqual([]);
  const builder = new ProfileAggregateBuilder(steamId);
  builder.add({ player: updated!, policy: header.policy });
  builder.add(match('two', 'Saved', 'WIN', { tripleKills: measure(1, 10), quadKills: measure(0, 10) }));
  expect(builder.build()!.measurements).toMatchObject({
    doubleKills: { value: null, status: 'UNAVAILABLE' }, tripleKills: { value: 2, status: 'PARTIAL' },
    quadKills: { value: null, status: 'UNAVAILABLE' },
  });
});

it('enriches only a matching historical projection without replaying awards or overwriting facts', () => {
  const { player, ...header } = match('one', 'Saved', 'WIN', {});
  const side = { rounds: measure(10,10), kills: measure(3,10), deaths: measure(1,10), assists: measure(0,10),
    adr: measure(100,10,10), kast: measure(8,10,10) };
  const sides = { schemaVersion: 'profile-sides@1', T: side, CT: side } as const;
  const state = { ...header, schemaVersion: 'match-publication-state@1' as const, revision: '4', state: 'PUBLISHED' as const,
    players: [{ ...player, displayName: 'Changed', sides }] };
  const old = { fileSha256: header.fileSha256, revision: 4n, players: [{ player, steamId }] };
  expect(enrichHistoricalMeasurements(old, state)).toEqual([{ ...player, sides }]);
  expect(enrichHistoricalMeasurements({ ...old, revision: 5n }, state)).toEqual([]);
  expect(enrichHistoricalMeasurements({ ...old, fileSha256: 'c'.repeat(64) }, state)).toEqual([]);
  expect(enrichHistoricalMeasurements({ ...old, players: [{ player: { ...player, sides }, steamId }] }, state)).toEqual([]);
  expect(enrichHistoricalMeasurements(old, { ...state, players: [{ ...player, sides, playerId: 'other' }] })).toEqual([]);
});

it('replays a legacy publication once, replaces revised style and rebuilds without counting it twice', async () => {
  const { player, ...header } = match('one', 'Saved', 'WIN', {});
  const scope = { roles: { Support: { episodes: 3, observed: 10, expected: 10 } }, traits: {} };
  const enriched = { ...player, styleSource: { version: 'profile-style-source@1', projectionRevision: 2, classifier: 'player-roles@1',
    scopes: { MATCH: scope, T: scope, CT: scope } } } satisfies ProfilePlayerMatch;
  const state = { ...header, schemaVersion: 'match-publication-state@1', revision: '4', state: 'PUBLISHED',
    players: [enriched] } as const;
  const base = { ...header, revision: 4n, uploadedAt: new Date(header.uploadedAt) };
  let saved: ProfilePlayerMatch = structuredClone(enriched);
  delete saved.styleSource!.projectionRevision;
  saved.styleSource!.scopes.MATCH.roles.Support!.episodes = 0;
  let playedAt: Date | null = null;
  let revision = 4n;
  const reset = vi.fn();
  const snapshots: string[] = [];
  // In-memory transaction double: exercise the real apply/refresh/aggregate boundary without PostgreSQL.
  const transaction = {
    profileFeedCursor: { update: reset, findUniqueOrThrow: () => ({ revision, aggregateBackfillComplete: false }) },
    profilePendingMatch: { delete: vi.fn(), deleteMany: vi.fn(), findUnique: () => ({ revision }) },
    profileMatch: {
      update: ({ data }: { data: { playedAt: Date } }) => { playedAt = data.playedAt; },
      findUnique: () => ({ ...base, revision, playedAt, players: [{ steamId, player: saved }] }),
      upsert: ({ update }: { update: { revision: bigint; playedAt: Date | null } }) => {
        revision = update.revision;
        playedAt = update.playedAt;
      },
    },
    profileParticipation: {
      findFirst: () => ({ steamId }),
      updateMany: ({ data }: { data: { player: ProfilePlayerMatch } }) => { saved = data.player; },
      deleteMany: vi.fn(),
      createMany: ({ data }: { data: { player: ProfilePlayerMatch }[] }) => { saved = data[0]!.player; },
    },
    $queryRaw: (sql: TemplateStringsArray) => sql[0]!.includes('FETCH FORWARD')
      ? Array.from({ length: 5 }, (_, i) => ({ policy: base.policy, playedAt: i ? null : playedAt, player: i ? enriched : saved })) : [],
    $executeRaw: (sql: TemplateStringsArray, ...args: string[]) => {
      if (sql[0]!.includes('INSERT INTO')) snapshots.push(args[3]!);
    },
  };
  const store = new ProfileStore({
    $transaction: (fn: (tx: typeof transaction) => Promise<void>) => fn(transaction),
  } as unknown as ProfileStore['db']);
  const publish = () => store.apply({ ...state, players: [enriched] });
  await publish();
  await store.rebuild();
  expect(reset).toHaveBeenCalledWith(expect.objectContaining({ data: expect.objectContaining({ revision: 0n, replaying: true }) }));
  await publish();
  expect(snapshots).toHaveLength(1);
  expect(JSON.parse(snapshots[0]!).style.windows.ALL.scopes.MATCH.primary.episodes).toBe(15);
  const updated = structuredClone(enriched);
  updated.styleSource.scopes.MATCH.roles.Support.episodes = 6;
  await store.apply({ ...state, revision: '5', players: [updated] });
  await publish();
  expect(snapshots).toHaveLength(2);
  expect(JSON.parse(snapshots[1]!).style.windows.ALL.scopes.MATCH.primary).toMatchObject({ episodes: 18, matches: 5 });
  await store.rebuild();
  expect(await store.backfillNext()).toBe(true);
  expect(snapshots[2]).toBe(snapshots[1]);
  const corrected = structuredClone(updated);
  corrected.styleSource.scopes.MATCH.roles.Support.episodes = 5;
  const replay = () => store.apply({ ...state, revision: '5', players: [corrected] });
  await replay();
  await replay();
  expect(snapshots).toHaveLength(4);
  expect(JSON.parse(snapshots[3]!).style.windows.ALL.scopes.MATCH.primary.episodes).toBe(17);
  const dated = { ...state, revision: '5', players: [corrected], playedAt: '2025-11-02T03:04:05.000Z' };
  await store.apply({ ...dated, fileSha256: 'b'.repeat(64) });
  expect(playedAt).toBeNull();
  await store.apply(dated);
  await store.apply(dated);
  expect(playedAt).toEqual(new Date(dated.playedAt));
  expect(snapshots).toHaveLength(5);
  expect(JSON.parse(snapshots[4]!).style.windows.ALL.ordering).toBe('MIXED');
  await store.apply({ ...state, revision: '6', players: [corrected] });
  expect(playedAt).toEqual(new Date(dated.playedAt));
});

it('serves the saved style only on request, leaving public history and legacy responses unchanged', async () => {
  const item = match('one', 'Saved', 'WIN', {});
  const scope = { roles: { Support: { episodes: 3, observed: 10, expected: 10 } }, traits: {} };
  item.player.styleSource = { version: 'profile-style-source@1', projectionRevision: 2, classifier: 'player-roles@1',
    scopes: { MATCH: scope, T: scope, CT: scope } };
  const builder = new ProfileAggregateBuilder(steamId);
  for (let i = 0; i < 5; i++) builder.add(item);
  const profile = builder.build();
  const history = vi.fn(async () => [item]);
  const store = {
    aggregate: async () => ({ profile, revision: '7', feedRevision: '7', playerPending: false, rebuilding: false }),
    history, historySnapshot: vi.fn(), read: (fn: () => Promise<unknown>) => fn(),
  } as unknown as ProfileStore;
  const queries = new ProfileQueries(store);
  const controller = new ProfilesController(queries, store, {
    readiness: () => ({ sourceOnline: true, feedCaughtUp: true }),
  } as unknown as ProfileSynchronization);
  const setHeader = vi.fn();
  const get = (headers: Record<string, string>) => controller.profile(steamId,
    { query: {}, headers } as Parameters<ProfilesController['profile']>[1],
    { setHeader } as unknown as Parameters<ProfilesController['profile']>[2]);
  expect(await get({})).not.toHaveProperty('style');
  expect((await get({ 'x-profile-style': '1' })).style?.windows.ALL.scopes.MATCH.primary?.role).toBe('Support');
  expect((await get({ 'x-profile-style': '1' })).style?.windows.ALL).not.toHaveProperty('ordering');
  expect((await get({ 'x-profile-style': '2' })).style?.windows.ALL.ordering).toBe('UPLOADED');
  expect(setHeader).toHaveBeenCalledWith('X-Profile-Revision', '7');
  expect(setHeader).toHaveBeenCalledWith('X-Profile-Sync-State', 'CURRENT');
  expect(history).not.toHaveBeenCalled();
  expect((await queries.history(steamId, 20, null)).matches[0]?.player).not.toHaveProperty('styleSource');
  expect(item.player.styleSource).toBeDefined();
});

it('includes unmeasured applicable exposure before and after the sample without fabricating a role absence', () => {
  const role = { episodes: 3, observed: 6, expected: 6 };
  const scope = { roles: { Anchor: role, Support: role }, traits: {} };
  const measured = match('known', 'Saved', 'WIN', { verifiedRounds: measure(6,6) });
  measured.player.styleSource = { version: 'profile-style-source@1', projectionRevision: 2, classifier: 'player-roles@1',
    scopes: { MATCH: scope, T: { roles: {}, traits: {} }, CT: scope } };
  const unknown = match('missing', 'Saved', 'WIN', { verifiedRounds: measure(10,10) });
  const side = { rounds: measure(5,5), kills: measure(null,null), deaths: measure(null,null),
    assists: measure(null,null), adr: measure(null,null), kast: measure(null,null) };
  unknown.player.sides = { schemaVersion: 'profile-sides@1', T: side, CT: side };
  const builder = new ProfileAggregateBuilder(steamId);
  builder.add(unknown);
  for (let i = 0; i < 5; i++) builder.add(measured);
  const legacy = structuredClone(measured);
  delete legacy.player.styleSource!.projectionRevision;
  builder.add({ ...unknown, player: { ...unknown.player, styleSource: legacy.player.styleSource } });
  const scopes = builder.build()!.style!.windows.ALL.scopes;
  expect(scopes.MATCH.primary).toMatchObject({ role: 'Anchor', observedRounds: 30, expectedRounds: 40,
    frequency: 1, observedMatches: 5 });
  expect(scopes.CT.primary?.expectedRounds).toBe(40);
  expect(scopes.MATCH.additional[0]).toMatchObject({ role: 'Support', expectedRounds: 50, frequency: 1 });
  builder.add(unknown);
  builder.add(unknown);
  expect(builder.build()!.style!.windows.ALL.scopes.MATCH.additional).toEqual([]);
});
