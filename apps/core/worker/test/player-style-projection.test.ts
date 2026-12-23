import { execFile } from 'node:child_process';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { promisify } from 'node:util';
import { fileURLToPath } from 'node:url';
import { expect, it } from 'vitest';
import { parseCanonicalMatchResult, encodeCanonicalMatchResult } from '@who-ruined/artifacts';
import { playerStyleReportSchema, type H3EquipmentObservation, type MatchData, type MatchEvent, type PlayerStyleReport, type ReplayMetadata, type ReplayRoundWithVisuals } from '@who-ruined/contracts';
import { computeMatchAnalytics, playerRoundScope, prepareMatchStatistics, withPlayerSplits } from '@who-ruined/features';
import { withMatchMultiKills, projectMatchMeasurements, projectCanonicalStatistics, buildCanonicalMatchResult, observeReplayWeapons, playerStyleRegistry, projectPlayerStyle } from '@who-ruined/scoring';
import { buildH3MatchResult } from '@who-ruined/scoring/h3';
import { syntheticValidMatch } from '@who-ruined/testkit';
import { syntheticParticipationSidecar } from './fixtures/synthetic-participation-sidecar.js';

function event(
  match: MatchData, id: string, kind: string, roundIndex: number, afterFreeze: number,
  actorId: string | null, targetId: string | null, attrs: MatchEvent['attrs'] = {},
): MatchEvent {
  const round = match.rounds[roundIndex]!;
  const playerTeam = (playerId: string | null) => match.players.find(player => player.id === playerId)?.teamId ?? null;
  const actorTeamId = playerTeam(actorId);
  const targetTeamId = playerTeam(targetId);
  return { id, kind, roundId: round.id, tick: round.freezeEndTick! + afterFreeze, actorId, targetId, assisterId: null, attrs,
    context: { phase: 'LIVE', actorTeamId, targetTeamId, actorSide: actorTeamId ? round.sideByTeamId[actorTeamId] ?? null : null,
      targetSide: targetTeamId ? round.sideByTeamId[targetTeamId] ?? null : null, aliveByTeamId: null,
      secondsFromFreezeEnd: afterFreeze / match.tickRate!, bombState: null, actorEquipmentValue: null, actorMoney: null },
    source: { eventName: kind, rowIndex: afterFreeze } };
}

function fixture() {
  const match = syntheticValidMatch();
  const [a, teammate] = match.players;
  const [b, revengeTarget] = match.players.slice(5);
  const h3Sidecar = syntheticParticipationSidecar();
  const exclude = match.rounds[12]!;
  const aProfile = h3Sidecar.profiles[0]!;
  aProfile.countedRoundIds = aProfile.countedRoundIds.filter(id => id !== exclude.id);
  aProfile.excludedRoundIds = [exclude.id];
  aProfile.verifiedRounds--;
  aProfile.ctRounds--;
  match.events = [
    event(match, 'first-death', 'PLAYER_DEATH', 0, 40, a!.id, b!.id, { weapon: 'weapon_AWP', headshot: true }),
    event(match, 'revenge', 'PLAYER_DEATH', 0, 60, revengeTarget!.id, a!.id, { weapon: 'ak47', headshot: false }),
    event(match, 'same-tick-death', 'PLAYER_DEATH', 6, 40, a!.id, b!.id, { weapon: null, headshot: null }),
    event(match, 'same-tick-other', 'PLAYER_DEATH', 6, 40, revengeTarget!.id, teammate!.id, { weapon: 'ak47' }),
    event(match, 'excluded-kill', 'PLAYER_DEATH', 12, 40, a!.id, b!.id, { weapon: 'awp', headshot: true }),
    event(match, 'healthy-damage', 'PLAYER_HURT', 0, 20, a!.id, b!.id, { rawHealthDamage: 35, healthAfter: 65, weapon: 'hegrenade' }),
    event(match, 'missing-hp', 'PLAYER_HURT', 6, 20, a!.id, b!.id, { rawHealthDamage: null, healthAfter: 80, weapon: 'inferno' }),
    event(match, 'partial-extra-hit', 'PLAYER_HURT', 6, 21, a!.id, b!.id, { rawHealthDamage: 8, healthAfter: 72, weapon: 'hegrenade' }),
    event(match, 'unrelated-hp', 'PLAYER_HURT', 0, 30, teammate!.id, revengeTarget!.id, { rawHealthDamage: null, healthAfter: 80, weapon: 'inferno' }),
    event(match, 'own-flash', 'PLAYER_BLIND', 0, 10, a!.id, b!.id, { blindDuration: 2 }),
    event(match, 'stacked-flash', 'PLAYER_BLIND', 0, 26, a!.id, b!.id, { blindDuration: 1 }),
    event(match, 'friendly-flash', 'PLAYER_BLIND', 0, 12, a!.id, teammate!.id, { blindDuration: 1 }),
    event(match, 'unknown-flash', 'PLAYER_BLIND', 6, 10, a!.id, b!.id, { blindDuration: null }),
    event(match, 'normal-freeze', 'ECONOMY_SNAPSHOT', 0, 0, a!.id, null, { equipmentValue: 3000, hasHelmet: false }),
    event(match, 'plant', 'BOMB_PLANTED', 0, 31, a!.id, null),
  ];
  const options = { artifact: { schemaVersion: 'm2-artifact-1' as const, match,
    analytics: computeMatchAnalytics(match, '2026-11-09T00:00:00.000Z') },
    sidecar: h3Sidecar, productionReports: [], sourceDemoRetained: false, createdAt: '2026-11-09T00:00:00.000Z' };
  const roundStarts = match.rounds.map(round => ({
    roundId: round.id, liveStart: round.freezeEndTick!, liveEnd: round.endTick, boundaryComplete: true,
    boundaryReasons: [], scenario: 'BOMB' as const, supplementalEvents: [],
    players: match.players.map(player => ({ playerId: player.id, classification: 'PRESENT_VERIFIED' as const,
      counted: player.id !== a!.id || round.id !== exclude.id, startObserved: true, startAlive: true })),
  }));
  return { match, options, roundStarts, playerId: a!.id };
}

function metric(report: PlayerStyleReport, id: string) {
  const found = report.players[0]?.measurements.find(row => row.metricId === id);
  if (!found) throw new Error('Unregistered metric ' + id);
  return found;
}

it('registers all 50 groups with stable unique IDs and returns unavailable for future sources', () => {
  const { match, playerId } = fixture();
  const result = playerStyleReportSchema.parse(projectPlayerStyle({ match }, 'MATCH', playerId));
  expect(new Set(playerStyleRegistry.map(row => row.group)).size).toBe(50);
  expect(new Set(playerStyleRegistry.map(row => row.id)).size).toBe(playerStyleRegistry.length);
  expect(result.players[0]?.measurements).toHaveLength(playerStyleRegistry.length);
  for (const def of playerStyleRegistry.filter(row => row.tier === 'C')) {
    expect(metric(result, def.id)).toMatchObject({ rawValue: null, availability: 'UNAVAILABLE', reason: 'FUTURE_SOURCE' });
  }
  expect(result.players[0]?.exposure.verifiedRounds).toBeNull();
  expect(metric(result, 'survival.verified').rawValue).toBeNull();
  expect(metric(result, 'combat.kpr.verified').rawValue).toBeNull();
  expect(metric(result, 'combat.headshot.share')).toMatchObject({ availability: 'PARTIAL', numerator: 2, denominator: 3, formulaVersion: '2' });
});

it('preserves canonical H3 and separates scope, direct proof, a confirmed zero and missing fields', () => {
  const { options, roundStarts, playerId } = fixture();
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const snapshot = JSON.stringify(canonical);
  const input = { canonical, match: canonical.artifact.match };
  const all = playerStyleReportSchema.parse(projectPlayerStyle(input, 'MATCH', playerId));
  const t = playerStyleReportSchema.parse(projectPlayerStyle(input, 'T', playerId));
  const ct = playerStyleReportSchema.parse(projectPlayerStyle(input, 'CT', playerId));
  expect(all.players[0]?.exposure).toMatchObject({ matchRounds: 13, validRounds: 13, verifiedRounds: 12 });
  expect(t.players[0]?.exposure.verifiedRounds).toBe(6);
  expect(ct.players[0]?.exposure.verifiedRounds).toBe(6);
  expect(metric(all, 'combat.kpr.verified')).toMatchObject({ numerator: 2, denominator: 12, availability: 'AVAILABLE' });
  expect(metric(all, 'combat.weapon.killshare.awp')).toMatchObject({ numerator: 1, denominator: 2, availability: 'PARTIAL',
    evidence: { eventIds: ['first-death'] } });
  expect(metric(ct, 'combat.weapon.kills.awp')).toMatchObject({ rawValue: null, availability: 'UNAVAILABLE' });
  expect(metric(ct, 'open.duel.participation')).toMatchObject({ numerator: 0, denominator: 6, availability: 'PARTIAL' });
  expect(metric(t, 'open.duel.participation')).toMatchObject({ numerator: 1, denominator: 6 });
  expect(metric(t, 'open.duel.winrate')).toMatchObject({ numerator: 1, denominator: 1 });
  expect(metric(t, 'trade.kills.canonical').rawValue).toBe(0);
  expect(metric(all, 'damage.enemy.verified')).toMatchObject({ rawValue: 43, denominator: null, availability: 'PARTIAL',
    evidence: { eventIds: ['healthy-damage', 'partial-extra-hit'] } });
  expect(metric(all, 'adr.verified')).toMatchObject({ numerator: 43, denominator: 12, coverage: { observed: 11, expected: 13 } });
  expect(metric(ct, 'utility.damage.fire.enemy.verified').rawValue).toBe(0);
  expect(metric(all, 'utility.blind.count.enemy.m2').rawValue).toBe(3);
  expect(metric(all, 'utility.blind.seconds.enemy.m2')).toMatchObject({ rawValue: 3, availability: 'PARTIAL' });
  expect(metric(all, 'utility.flash.enemy.union.seconds').rawValue).toBe(2);
  expect(metric(all, 'economy.loadout.helmet.share')).toMatchObject({ rawValue: 0, numerator: 0, denominator: 1 });
  expect(metric(all, 'objective.hostage.rescue.verified').availability).toBe('NOT_APPLICABLE');
  expect(metric(ct, 'objective.bomb.plant.m2').availability).toBe('NOT_APPLICABLE');
  expect(metric(t, 'phase.postplant.rounds')).toMatchObject({ rawValue: 1, evidence: { eventIds: ['plant'] } });
  expect(metric(t, 'phase.kill.rate.postplant')).toMatchObject({ numerator: 1, denominator: 29 / 64 });
  expect(metric(all, 'rating.h3').rawValue).toBe(canonical.activeRating.players.find(row => row.playerId === playerId)?.rating?.value);
  expect(projectPlayerStyle(input, 'MATCH', playerId)).toEqual(all);
  expect(JSON.stringify(canonical)).toBe(snapshot);
});

it('keeps combat and grenade facts from open rounds in the appropriate T and CT samples', () => {
  const { match, options, roundStarts, playerId } = fixture();
  match.rounds[0]!.unresolvedEventKinds = ['PLAYER_DEATH', 'FLASH_DETONATE'];
  match.events.push(
    event(match, 'second-enemy-kill', 'PLAYER_DEATH', 0, 50, playerId, match.players[7]!.id, { weapon: 'ak47' }),
    event(match, 'partial-use', 'FLASH_DETONATE', 0, 9, playerId, null),
    event(match, 'smoke', 'SMOKE_DETONATE', 1, 21, playerId, null),
    event(match, 'ct-use', 'HE_DETONATE', 7, 17, playerId, null),
  );
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const t = projectPlayerStyle({ canonical, match: canonical.artifact.match }, 'T', playerId);
  const ct = projectPlayerStyle({ canonical, match: canonical.artifact.match }, 'CT', playerId);
  expect(metric(t, 'open.duel.participation')).toMatchObject({ numerator: 1, denominator: 6, availability: 'PARTIAL' });
  expect(metric(t, 'kills.m2')).toMatchObject({ numerator: 2, availability: 'PARTIAL' });
  expect(metric(t, 'multikill.rounds.2.m2')).toMatchObject({ rawValue: null, availability: 'UNAVAILABLE' });
  expect(metric(t, 'utility.use.rate.flash')).toMatchObject({ numerator: 1, denominator: 6, availability: 'PARTIAL' });
  expect(metric(t, 'utility.type.share.flash')).toMatchObject({ numerator: 1, denominator: 2, availability: 'PARTIAL' });
  expect(metric(ct, 'utility.type.share.he')).toMatchObject({ numerator: 1, denominator: 1 });
});

it('keeps unresolved KAST rounds in both match and side denominators', () => {
  const { match, options, roundStarts, playerId } = fixture();
  match.rounds[1]!.unresolvedEventKinds = ['PLAYER_DEATH'];
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const project = (scope: 'MATCH' | 'T' | 'CT') => projectPlayerStyle({ canonical, match: canonical.artifact.match }, scope, playerId);
  expect(metric(project('MATCH'), 'kast.m2')).toMatchObject({ numerator: 11, denominator: 12, availability: 'PARTIAL' });
  expect(metric(project('T'), 'kast.canonical')).toMatchObject({ numerator: 5, denominator: 6, availability: 'PARTIAL' });
  expect(metric(project('CT'), 'kast.canonical')).toMatchObject({ numerator: 6, denominator: 6 });
});

it('measures active weapon only in bound adjacent alive samples and preserves gaps', () => {
  const { match, options, roundStarts, playerId } = fixture();
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const round = match.rounds[0]!;
  const first = round.freezeEndTick!;
  const at = [first, first + 16, first + 64, first + 80];
  const frames = at.map(tick => ({ tick, states: [[0, null, null, null, null, null, true] as const] }));
  const metadata: ReplayMetadata = { schemaVersion: 'm4.7-replay-metadata@1', matchId: match.matchId,
    availability: 'AVAILABLE', reason: null, map: match.map, tickRate: 64, sampleRateHz: 4, calibration: null,
    players: match.players, teams: match.teams,
    rounds: [{ ...round, sampleCount: 4, eventCount: 0, coverage: 'PARTIAL' }], totalFrames: 4, totalCompressedBytes: 123, warnings: [] };
  const replay: ReplayRoundWithVisuals = { schemaVersion: 'm4.7-replay-round@2', replay: {
    schemaVersion: 'm4.7-replay-round@1', round, tickRate: 64, sampleRateHz: 4, coverage: 'PARTIAL',
    binding: { matchId: match.matchId, fileSha256: match.fileSha256, parserVersion: 'synthetic', normalizerVersion: 'synthetic' },
    frames: frames.map(frame => ({ ...frame, states: frame.states.map(state => [...state]) })), events: [], warnings: [],
  }, visuals: { flights: [], effects: [], loadouts: at.map((tick, i) => [tick, 0, null, null, i < 2 ? 'weapon_awp' : 'weapon_ak47']) } };
  const replayWeapons = observeReplayWeapons(canonical.artifact.match, metadata, replay);
  const projected = projectPlayerStyle({ canonical, match: canonical.artifact.match, replayWeapons }, 'T', playerId);
  expect(metric(projected, 'weapon.active.share.awp')).toMatchObject({ numerator: 0.25, denominator: 0.5,
    rawValue: 50, coverage: { observed: 2, expected: 3 }, availability: 'PARTIAL' });
  expect(metric(projected, 'weapon.active.rounds.awp')).toMatchObject({ rawValue: 1, evidence: { roundIds: [round.id] } });
  const bad = { ...replay, replay: { ...replay.replay, binding: { ...replay.replay.binding, fileSha256: 'b'.repeat(64) } } };
  expect(() => observeReplayWeapons(match, metadata, bad)).toThrow('Replay source binding mismatch');
});

it('rejects mismatched sources and does not assign a round with unknown side', () => {
  const { match, options, playerId } = fixture();
  const unknown = match.rounds[0]!;
  delete unknown.sideByTeamId[match.players[0]!.teamId];
  const analytics = { ...options.artifact.analytics, matchId: 'stale' };
  expect(() => projectPlayerStyle({ match, analytics }, 'MATCH')).toThrow('M2 source binding mismatch');
  const side = projectPlayerStyle({ match }, 'T', playerId);
  expect(side.players[0]?.exposure.unknownSideRounds).toBe(1);
  expect(metric(side, 'combat.headshot.kills').evidence.eventIds).not.toContain('first-death');
});

it('uses exact flash entities and boundary equipment without treating unmatched uses as zero', () => {
  const { match, options, roundStarts, playerId } = fixture();
  const teamId = match.players[0]!.teamId;
  const first = match.rounds[0]!;
  const second = match.rounds[1]!;
  const equipmentRow = (id: string, roundId: string, tick: number, phase: H3EquipmentObservation['phase']): H3EquipmentObservation => ({
    evidenceId: id, matchId: match.matchId, roundId, tick, phase, playerId, teamId, side: 'T',
    equipmentValue: 4000, roundStartEquipmentValue: null, inventory: ['awp', 'c4'], activeWeapon: 'awp', activeWeaponEntityId: 121,
    armor: 100, hasHelmet: false, hasDefuser: null, balance: null, cashSpentThisRound: null, totalCashSpent: null,
    alive: true, provenance: 'SYNTHETIC_TEST',
  });
  const equipment = [equipmentRow('end', first.id, first.endTick, 'ROUND_END'),
    equipmentRow('start', second.id, second.freezeEndTick!, 'FREEZE_END')];
  for (const row of match.events.filter(row => ['own-flash', 'stacked-flash'].includes(row.id))) row.attrs.entityId = 55;
  match.events.push(event(match, 'detonation', 'FLASH_DETONATE', 0, 5, playerId, null, { entityId: 55 }));
  const project = () => {
    const canonical = buildH3MatchResult({ ...options, roundStarts, equipment });
    return projectPlayerStyle({ canonical, match: canonical.artifact.match }, 'T', playerId);
  };
  const exact = project();
  expect(metric(exact, 'utility.effect.linked.rate.flash')).toMatchObject({ rawValue: 100, numerator: 1, denominator: 1 });
  expect(metric(exact, 'utility.impact.peruse.flash')).toMatchObject({ rawValue: 2, denominator: 1 });
  expect(metric(exact, 'weapon.freeze.share.awp')).toMatchObject({ numerator: 1, denominator: 1, availability: 'PARTIAL' });
  expect(metric(exact, 'economy.weapon.carryover.observed')).toMatchObject({ numerator: 1, denominator: 1, availability: 'PARTIAL',
    evidence: { roundIds: [first.id, second.id] } });
  match.events.push(event(match, 'another-detonation', 'FLASH_DETONATE', 0, 7, playerId, null, { entityId: 56 }));
  const partial = project();
  expect(metric(partial, 'utility.effect.linked.rate.flash')).toMatchObject({ rawValue: 50, numerator: 1, denominator: 2, availability: 'PARTIAL',
    coverage: { observed: 1, expected: 2 } });
  expect(metric(partial, 'utility.impact.peruse.flash')).toMatchObject({ rawValue: 1, denominator: 2, availability: 'PARTIAL' });
});

it('opens an exported historical gzip result in the CLI and keeps H3 fields unavailable', async () => {
  const { options, playerId } = fixture();
  const historical = buildCanonicalMatchResult(options);
  expect(parseCanonicalMatchResult(historical).schemaVersion).toBe('match-result@1');
  const dir = await mkdtemp(join(tmpdir(), 'wrc-style-cli-'));
  try {
    const file = join(dir, 'historical.json.gz');
    const { bytes, sha256 } = await encodeCanonicalMatchResult(historical, {
      compressedBytes: 8 * 1024 * 1024, decompressedBytes: 64 * 1024 * 1024, jsonDepth: 128,
    });
    await writeFile(file, bytes);
    const cli = new URL('../src/player-style-cli.ts', import.meta.url);
    const run = promisify(execFile);
    const args = ['--import', 'tsx', fileURLToPath(cli), '--artifact', file];
    const execution = { cwd: fileURLToPath(new URL('../', import.meta.url)) };
    const { stdout } = await run(process.execPath, [...args, '--sha256', sha256, '--player', playerId], execution);
    const report = playerStyleReportSchema.parse(JSON.parse(stdout) as unknown);
    expect(report.sourceBinding.canonicalVersion).toBe('match-result@1');
    expect(metric(report, 'kills.m2').rawValue).toBe(3);
    expect(metric(report, 'rating.h3').availability).toBe('UNAVAILABLE');
    expect(metric(report, 'survival.verified').availability).toBe('UNAVAILABLE');
    await expect(run(process.execPath, [...args, '--sha256', 'f'.repeat(64)], execution)).rejects.toThrow('ARTIFACT_CHECKSUM');
  } finally {
    await rm(dir, { force: true, recursive: true });
  }
});

it('projects an older HTTP match when optional routes are absent at the gateway', async () => {
  const { match, playerId } = fixture();
  const matchPath = '/api/v1/matches/' + match.matchId;
  const server = createServer((request, response) => {
    if (request.method === 'GET' && request.url === matchPath) response.end(JSON.stringify(match));
    else response.writeHead(404, { 'Content-Type': 'text/html' }).end('<h1>Not found</h1>');
  });
  try {
    await new Promise<void>((ready, reject) => server.once('error', reject).listen(0, '127.0.0.1', ready));
    const address = server.address();
    if (!address || typeof address === 'string') throw new Error('Expected HTTP test server address');
    const cli = fileURLToPath(new URL('../src/player-style-cli.ts', import.meta.url));
    const { stdout } = await promisify(execFile)(process.execPath, ['--import', 'tsx', cli, '--match', match.matchId,
      '--player', playerId, '--api', 'http://127.0.0.1:' + address.port + '/api/v1', '--replay'],
    { cwd: fileURLToPath(new URL('../', import.meta.url)) });
    const report = playerStyleReportSchema.parse(JSON.parse(stdout) as unknown);
    expect(report.sourceBinding.canonicalVersion).toBeNull();
    expect(metric(report, 'combat.headshot.share')).toMatchObject({ numerator: 2, denominator: 3, availability: 'PARTIAL' });
    expect(metric(report, 'weapon.active.share.awp').availability).toBe('UNAVAILABLE');
  } finally {
    await new Promise<void>(resolve => server.close(() => resolve()));
  }
});

it('round-trips an established 2K alongside an open sequence and keeps missing Style buckets independent', () => {
  const { match, options, roundStarts, playerId } = fixture();
  match.events.push(event(match, 'second', 'PLAYER_DEATH', 0, 50, playerId, match.players[7]!.id));
  match.rounds[1]!.unresolvedEventKinds = ['PLAYER_DEATH'];
  const scope = playerRoundScope(options.sidecar.profiles, roundStarts);
  const facts = prepareMatchStatistics(match, scope);
  options.artifact.analytics = computeMatchAnalytics(match, options.createdAt, scope, facts);
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const statistics = projectCanonicalStatistics(canonical, null, facts);
  const read = parseCanonicalMatchResult({ ...canonical, statistics });
  if (read.schemaVersion !== 'match-result@2') throw new Error('Expected H3');
  const breakdown = read.statistics!.breakdowns!.find(p => p.playerId === playerId)!;
  expect(metric(statistics.style.T, 'multikill.rounds.2.m2')).toMatchObject({
    rawValue: 1, availability: 'PARTIAL', evidence: { roundIds: ['round_1'] },
  });
  expect(breakdown.multiKillsBySide).toMatchObject({
    schemaVersion: 'side-multi-kills@2', T: { two: 1, three: null, four: null, five: null },
    CT: { two: 0, three: 0, four: 0, five: 0 },
  });
  const ct = statistics.style.CT.players.find(p => p.playerId === playerId)!;
  ct.measurements = ct.measurements.filter(m => m.metricId !== 'multikill.rounds.3.m2');
  const projected = withPlayerSplits(match, options.artifact.analytics, scope, facts, statistics.style);
  const player = projected.players.find(p => p.playerId === playerId)!;
  expect(player.multiKillsBySide?.CT).toEqual({ two: 0, three: null, four: 0, five: 0 });
  expect(player.splits?.CT.partial).toBe(true);
});

it('uses MATCH evidence across unknown sides and rejects an open 2K without changing scoring inputs', () => {
  const { match, options, roundStarts, playerId } = fixture();
  const opponents = match.players.slice(5);
  match.rounds[0]!.unresolvedEventKinds = ['PLAYER_DEATH'];
  match.events.push(event(match, 'open-second', 'PLAYER_DEATH', 0, 50, playerId, opponents[2]!.id));
  // A played round with no recorded side can still prove a MATCH 3K.
  match.rounds[1]!.sideByTeamId = {};
  for (const [i, opponent] of opponents.slice(0, 3).entries()) {
    match.events.push(event(match, 'unknown-side-' + i, 'PLAYER_DEATH', 1, 25 + i, playerId, opponent.id));
  }
  const scope = playerRoundScope(options.sidecar.profiles, roundStarts);
  const facts = prepareMatchStatistics(match, scope);
  options.artifact.analytics = computeMatchAnalytics(match, options.createdAt, scope, facts);
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const before = JSON.stringify(canonical);
  const statistics = projectCanonicalStatistics(canonical, null, facts);
  const report = statistics.style.MATCH;
  expect(metric(report, 'multikill.rounds.2.m2')).toMatchObject({ rawValue: null, availability: 'UNAVAILABLE' });
  expect(metric(report, 'multikill.rounds.3.m2')).toMatchObject({ rawValue: 1, availability: 'PARTIAL',
    coverage: { observed: 11, expected: 12 }, evidence: { roundIds: ['round_2'] } });
  for (const side of ['T', 'CT'] as const) {
    expect(metric(statistics.style[side], 'multikill.rounds.3.m2').rawValue).not.toBe(1);
  }
  const result = withMatchMultiKills(match, options.artifact.analytics, report);
  const player = result.players.find(p => p.playerId === playerId)!;
  expect(player.multiKills).toEqual({ two: 1, three: 1, four: 0, five: 0 });
  expect(player.matchMultiKills).toEqual({ schemaVersion: 'match-multi-kills@1', partial: true,
    counts: { two: null, three: 1, four: null, five: null } });
  const profile = statistics.profilePlayers.find(p => p.playerId === playerId)!;
  expect(profile.measurements.doubleKills).toMatchObject({ numerator: null, status: 'UNAVAILABLE' });
  expect(profile.measurements.tripleKills).toMatchObject({ numerator: 1, status: 'PARTIAL', observedRounds: 11, expectedRounds: 12 });
  expect(JSON.stringify(canonical)).toBe(before);

  const old = structuredClone(statistics);
  delete old.style.MATCH.multiKillVersion;
  Object.assign(metric(old.style.MATCH, 'multikill.rounds.2.m2'), { numerator: 1, rawValue: 1, availability: 'PARTIAL' });
  const legacy = { ...canonical, statistics: old };
  const oldSnapshot = JSON.stringify(legacy);
  const restored = projectPlayerStyle({ canonical: legacy, match: legacy.artifact.match }, 'MATCH', playerId);
  expect(metric(restored, 'multikill.rounds.2.m2').rawValue).toBeNull();
  expect(withMatchMultiKills(match, options.artifact.analytics, old.style.MATCH, scope).players[0]?.matchMultiKills)
    .toEqual(player.matchMultiKills);
  expect(projectMatchMeasurements(legacy, new Date(options.createdAt), '1', null).players[0]?.measurements.tripleKills)
    .toEqual(profile.measurements.tripleKills);
  expect(JSON.stringify(legacy)).toBe(oldSnapshot);
});

it('publishes the shared M2 prefix and side facts once and validates their binding on immutable reads', () => {
  const { match, options, roundStarts, playerId } = fixture();
  const scope = playerRoundScope(options.sidecar.profiles, roundStarts);
  const facts = prepareMatchStatistics(match, scope);
  options.artifact.analytics = computeMatchAnalytics(match, options.createdAt, scope, facts);
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const statistics = projectCanonicalStatistics(canonical, null, facts);
  const read = parseCanonicalMatchResult({ ...canonical, statistics });
  if (read.schemaVersion !== 'match-result@2') throw new Error('Expected H3');
  const breakdown = read.statistics!.breakdowns!.find(p => p.playerId === playerId)!;
  const { splits } = breakdown;
  const player = options.artifact.analytics.players.find(p => p.playerId === playerId)!;
  const historical = withPlayerSplits(match, options.artifact.analytics, scope).players.find(p => p.playerId === playerId)!;
  expect(splits.timeline.at(-1)).toMatchObject({ kills: player.kills, deaths: player.deaths, assists: player.assists,
    adr: player.adr, heDamage: player.grenades.heEnemyDamage, roundsPlayed: player.roundsPlayed });
  for (const side of ['CT','T'] as const) {
    const report = statistics.style[side];
    expect(splits[side].kastPercent).toBe(metric(report, 'kast.canonical').rawValue);
    expect(historical.splits?.[side].kastPercent).toBe(splits[side].kastPercent);
    expect(historical.splits?.[side].kastRounds).toBe(splits[side].kastRounds);
    expect(splits[side].adr).toBe(metric(report, 'adr.verified').rawValue);
    expect(splits[side].kills).toBe(metric(report, 'kills.m2').rawValue);
    const profile = statistics.profilePlayers.find(p => p.playerId === playerId)!;
    expect(profile.sides![side].adr.denominator).toBe(splits[side].roundsPlayed);
    expect(profile.sides![side].kast.numerator).toBe(splits[side].kastRounds);
  }
  expect(parseCanonicalMatchResult(canonical)).toEqual(canonical);
  const final = splits.timeline.at(-1)!;
  const previous = final.kills;
  final.kills = (previous ?? 0) + 1;
  expect(() => parseCanonicalMatchResult(read)).toThrow();
  final.kills = previous;
  splits.timeline[0]!.roundId = 'unknown';
  expect(() => parseCanonicalMatchResult(read)).toThrow();
});

it('persists role anchors through canonical publication and rejects cross-side substitutions', () => {
  const { match, options, roundStarts, playerId } = fixture();
  for (const index of [1,2]) {
    match.events.push(event(match, 'carrying-' + index, 'BOMB_PICKUP', index, 10, playerId, null),
      event(match, 'attempt-' + index, 'BOMB_BEGIN_PLANT', index, 80, playerId, null));
  }
  const scope = playerRoundScope(options.sidecar.profiles, roundStarts);
  const facts = prepareMatchStatistics(match, scope);
  options.artifact.analytics = computeMatchAnalytics(match, options.createdAt, scope, facts);
  const canonical = buildH3MatchResult({ ...options, roundStarts, equipment: [] });
  const statistics = projectCanonicalStatistics(canonical, null, facts);
  const read = parseCanonicalMatchResult({ ...canonical, statistics });
  if (read.schemaVersion !== 'match-result@2') throw new Error('Expected H3');
  const player = read.statistics!.style.T.players.find(p => p.playerId === playerId)!;
  const role = player.roles!.primary!;
  const membership = player.roleRoundIds!;
  expect(membership['role.carrier']).toEqual(['round_2','round_3']);
  delete player.roleRoundIds;
  expect(() => parseCanonicalMatchResult(read)).not.toThrow();
  player.roleRoundIds = membership;
  for (const row of player.measurements) row.evidence = {kind:'NONE',roundIds:[],eventIds:[],truncated:true};
  expect(() => parseCanonicalMatchResult(read)).not.toThrow();
  membership['role.carrier']![0] = 'round_9';
  expect(() => parseCanonicalMatchResult(read)).toThrow();
  membership['role.carrier']![0] = 'round_2';
  expect(role.role).toBe('Bomb Carrier');
  expect(role.rounds).toEqual(['round_2','round_3']);
  role.rounds[0] = 'round_9';
  expect(() => parseCanonicalMatchResult(read)).toThrow();
});
