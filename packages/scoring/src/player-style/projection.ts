import {
  matchMultiKillVersion, multiKillBuckets, playerStyleRegistryVersion,
  type CanonicalMatchResult, type EvpReport, type MatchAnalytics, type MatchData, type MatchPublicationState,
  type PlayerStyleReport, type PlayerStyleScope, type StoredPlayerRadarReport,
} from '@who-ruined/contracts';
import { playerRoundScope, prepareDeathHistory, type PlayerRoundScope, prepareMatchStatistics, type PreparedMatchStatistics } from '@who-ruined/features';
import { reconstructRoundTimelines } from '../h3/round-timeline.js';
import { extractUtilityEvidence } from '../h3/utility-evidence.js';
import { participationScenarioForMap } from '../participation-family-kernel.js';
import { buildPlayerRadar } from '../player-radar.js';
import { classifyRoles, roleRoundMetrics } from './roles.js';
import { projectCombat, projectMultiKills } from './combat.js';
import { byRound, scopeEvidence, type ScopedEvidence } from './context.js';
import { projectEconomy, styleEquipment } from './economy.js';
import { playerStyleRegistry } from './registry.js';
import { Measurements } from './measurements.js';
import type { ProfilePreparation } from './profile-measurements.js';
import { projectReplayWeapons, type PlayerStyleReplayWeapon } from './replay-weapon.js';
import { projectEvp, projectMeasuredProfile, projectRadar, projectStoredAnalytics } from './stored.js';
import { projectTimeline } from './timeline.js';
import { projectDamage, projectLinkedFlash, projectUtility } from './utility.js';

export type PlayerStyleSources = {
  match: MatchData;
  analytics?: MatchAnalytics | null;
  canonical?: CanonicalMatchResult;
  radar?: StoredPlayerRadarReport | null;
  publication?: MatchPublicationState | ProfilePreparation | null;
  evp?: EvpReport | null;
  replayWeapons?: PlayerStyleReplayWeapon;
};

function assertSourceBindings({ match, canonical, analytics, radar, publication, evp }: PlayerStyleSources): void {
  const matchId = match.matchId;
  const sha = match.fileSha256;
  const roster = new Map(match.players.map(player => [player.id, player.teamId]));
  if (roster.size !== match.players.length || new Set(match.rounds.map(round => round.id)).size !== match.rounds.length) throw new Error('Duplicate match identity');
  if (analytics && (analytics.matchId !== matchId || analytics.players.length !== roster.size || analytics.players.some(player => roster.get(player.playerId) !== player.teamId)
    || new Set(analytics.players.map(player => player.playerId)).size !== roster.size)) throw new Error('M2 source binding mismatch');
  if (canonical && canonical.artifact.match !== match) throw new Error('Pass the canonical normalized match as the input match');
  if (radar && (radar.matchId !== matchId || radar.sourceBinding.matchFileSha256 !== sha
    || radar.players.some(player => roster.get(player.playerId) !== player.teamId)
    || (canonical && radar.sourceBinding.matchResultSchemaVersion !== canonical.schemaVersion))) throw new Error('Radar source binding mismatch');
  if (publication && (publication.matchId !== matchId || publication.state === 'PUBLISHED'
    && (publication.fileSha256 !== sha || publication.players.some(player => roster.get(player.playerId) !== player.teamId)
      || (radar?.schemaVersion === 'player-radar@1' || canonical?.schemaVersion === 'match-result@1')))) throw new Error('Measured stats source binding mismatch');
  if (evp && (evp.matchId !== matchId || evp.binding.fileSha256 !== sha
    || (canonical && evp.binding.sourceBindingDigest !== canonical.internal.sourceBindingDigest)
    || (radar && (evp.binding.matchResultSchemaVersion !== radar.sourceBinding.matchResultSchemaVersion
      || radar.sourceBinding.evpInputDigest !== evp.binding.inputDigest))
    || evp.players.some(player => !roster.has(player.playerId)))) throw new Error('EVP source binding mismatch');
}

function countedRoundIds(input: PlayerStyleSources, playerId: string): readonly string[] | undefined {
  const profile = input.canonical?.internal.recomputeSeed.profiles.find(row => row.playerId === playerId);
  if (profile) return profile.countedRoundIds;
  if (input.radar?.schemaVersion !== 'player-radar@2') return undefined;
  const coverage = input.radar.players.find(player => player.playerId === playerId)?.ratingExplanation.families
    .find(family => family.family === 'ROUND_IMPACT')?.coverage;
  if (!coverage) return undefined;
  const ids = [...coverage.observedRoundIds, ...coverage.withheldRoundIds];
  const valid = new Set(input.match.rounds.filter(round => round.isValid).map(round => round.id));
  const measured = input.publication?.state === 'PUBLISHED'
    ? input.publication.players.find(player => player.playerId === playerId)?.measurements.verifiedRounds.numerator : null;
  if (new Set(ids).size !== ids.length || ids.some(id => !valid.has(id)) || (measured != null && measured !== ids.length)) {
    throw new Error('Participation round binding mismatch');
  }
  return ids;
}

function projectRoundFacts(out: Measurements, c: ScopedEvidence, starts: readonly { supplementalEvents: readonly { id: string; roundId: string; kind: string; actorId: string | null; tick: number }[]; roundId: string; liveStart: number; liveEnd: number; boundaryComplete: boolean }[]): void {
  const scenario = participationScenarioForMap(c.match.map);
  const knownRounds = c.measured.filter(round => round.winnerTeamId !== null && c.match.teams.some(team => team.id === round.winnerTeamId));
  if (c.valid.length || !c.missingSide) out.put('side.rounds', { numerator: c.valid.length,
    coverage: { unit: 'ROUNDS', expected: c.valid.length, observed: c.valid.length, roundIds: c.valid.map(round => round.id) },
    status: c.missingSide ? 'PARTIAL' : 'AVAILABLE' });
  if (c.counted) {
    for (const [id, won] of [['round.result.wins', true], ['round.result.losses', false]] as const) {
      const applicable = knownRounds.filter(round => (round.winnerTeamId === c.teamId) === won);
      out.sum(id, applicable.length, undefined, c.coverage(knownRounds), c.incomplete(knownRounds));
    }
  }

  for (const [name, kind, side] of [
    ['plant', 'BOMB_PLANTED', 'T'], ['defuse', 'BOMB_DEFUSED', 'CT'], ['explosion', 'BOMB_EXPLODED', 'T'],
  ] as const) {
    const id = 'objective.bomb.' + name + '.m2';
    if (scenario !== 'BOMB') {
      out.unavailable(id, scenario ? 'NOT_APPLICABLE_TO_SCENARIO' : 'SOURCE_MISSING', undefined, scenario !== null);
      continue;
    }
    const rounds = c.measured.filter(round => round.sideByTeamId[c.teamId] === side);
    const allowed = new Set(rounds.map(round => round.id));
    const actions = c.live.filter(event => event.kind === kind && allowed.has(event.roundId) && event.actorId === c.playerId);
    // Another actor performing an objective proves this channel was recorded for that round.
    const observed = c.withObserved(kind, event => event.actorId === null || !c.teams.has(event.actorId)).filter(round => allowed.has(round.id));
    out.sum(id, actions.length, actions, { unit: 'ROUNDS', observed: observed.length,
      expected: c.counted ? rounds.length : null, roundIds: observed.map(round => round.id) },
    !c.counted || c.missingSide || observed.length !== rounds.length);
  }
  if (scenario === 'BOMB') out.unavailable('objective.hostage.rescue.verified', 'NOT_APPLICABLE_TO_SCENARIO', undefined, true);
  if (scenario === 'HOSTAGE') {
    const suitable = c.measured.filter(round => round.sideByTeamId[c.teamId] === 'CT');
    const ids = new Set(suitable.map(round => round.id));
    const canonical = c.live.filter(event => ids.has(event.roundId) && event.kind === 'HOSTAGE_RESCUED');
    const safe = c.match.unifiedRecovery ? [] : starts.filter(start => ids.has(start.roundId) && start.boundaryComplete);
    const supplemental = safe.flatMap(start => start.supplementalEvents.filter(event => event.roundId === start.roundId
      && event.kind === 'HOSTAGE_RESCUED' && event.tick >= start.liveStart && event.tick <= start.liveEnd));
    const rescues = canonical.length > 0 ? canonical : supplemental;
    const doubtful = new Set(rescues.filter(event => !event.actorId || !c.teams.has(event.actorId)).map(event => event.roundId));
    const observed = c.withObserved('HOSTAGE_RESCUED', event => !event.actorId || !c.teams.has(event.actorId))
      .filter(round => ids.has(round.id) && !doubtful.has(round.id));
    const owned = rescues.filter(event => event.actorId === c.playerId);
    out.sum('objective.hostage.rescue.verified', new Set(owned.map(event => event.id)).size, owned,
      { unit: 'ROUNDS', observed: observed.length, expected: c.counted ? suitable.length : null, roundIds: observed.map(round => round.id) },
      !c.counted || c.missingSide || observed.length !== suitable.length);
  }
  if (scenario === 'HOSTAGE') {
    for (const id of ['phase.postplant.rounds', 'phase.kill.rate.postplant', 'phase.damage.rate.postplant',
      'postplant.conversion.verified', 'objective.attempt.completion', 'retake.conversion.observed']) {
      out.unavailable(id, 'NOT_APPLICABLE_TO_SCENARIO', undefined, true);
    }
  }
}

function indexEvents(match: MatchData) {
  const teams = new Map(match.players.map(player => [player.id, player.teamId]));
  const seen = new Set<string>();
  const duplicates = new Set<string>();
  for (const event of match.events) {
    if (seen.has(event.id)) duplicates.add(event.id);
    seen.add(event.id);
  }
  const eventById = new Map(match.events.filter(event => !duplicates.has(event.id)).map(event => [event.id, event]));
  const events = byRound(match.events);
  return { teams, events, duplicates, eventById };
}

const bucketDefinitions = playerStyleRegistry.filter(def => multiKillBuckets.some(b => b.metricId === def.id));

/** Pre-versioned MATCH reports overwrote observed buckets with frozen scoring counts.
 * Keep this read adapter until such artifacts are no longer supported. */
export function matchBucketRows(match: MatchData, report?: PlayerStyleReport, scope?: PlayerRoundScope,
  prepared?: PreparedMatchStatistics) {
  if (report && (report.scope !== 'MATCH' || report.matchId !== match.matchId || report.sourceBinding.fileSha256 !== match.fileSha256)) {
    throw new Error('Unbound MATCH multikills');
  }
  if (report?.multiKillVersion === matchMultiKillVersion) return report.players;
  const facts = prepared ?? prepareDeathHistory(match, match.events.filter(event => event.context?.phase === 'LIVE'));
  const { teams, events, duplicates } = indexEvents(match);
  return match.players.map(({ id: playerId, teamId }) => {
    const played = scope ? [...(scope.played.get(playerId) ?? [])] : undefined;
    const context = scopeEvidence(match, playerId, teamId, 'MATCH', played, teams, events, duplicates);
    const out = new Measurements();
    projectMultiKills(out, context, facts);
    return { playerId, teamId, measurements: out.finish('MATCH', bucketDefinitions) };
  });
}

export function currentMatchStyle(canonical: Extract<CanonicalMatchResult, { schemaVersion: 'match-result@2' }>,
  report: PlayerStyleReport): PlayerStyleReport {
  if (report.multiKillVersion === matchMultiKillVersion) return report;
  const seed = canonical.internal.recomputeSeed;
  const rows = matchBucketRows(canonical.artifact.match, report, playerRoundScope(seed.profiles, seed.roundStarts));
  return { ...report, multiKillVersion: matchMultiKillVersion, players: report.players.map(player => {
    const row = rows.find(p => p.playerId === player.playerId && p.teamId === player.teamId);
    if (!row) throw new Error('Unbound MATCH multikills');
    const replacements = new Map(row.measurements.map(m => [m.metricId, m]));
    const measurements = player.measurements.map(m => {
      const replacement = replacements.get(m.metricId);
      replacements.delete(m.metricId);
      return replacement ?? m;
    });
    return { ...player, measurements: [...measurements, ...replacements.values()] };
  }) };
}

export function preparePlayerStyleProjection(
  input: PlayerStyleSources, prepared?: PreparedMatchStatistics,
): (scope: PlayerStyleScope, playerId?: string) => PlayerStyleReport {
  assertSourceBindings(input);
  const { match, canonical } = input;
  if (canonical?.schemaVersion === 'match-result@2' && canonical.statistics && !input.replayWeapons) {
    const { style } = canonical.statistics;
    const matchReport = currentMatchStyle(canonical, style.MATCH);
    return (scope, playerId) => {
      const report = scope === 'MATCH' ? matchReport : style[scope];
      if (playerId === undefined) return report;
      const player = report.players.find(row => row.playerId === playerId);
      if (!player) throw new Error('Player is not part of this match');
      return { ...report, players: [player] };
    };
  }
  const analytics = canonical?.artifact.analytics ?? input.analytics ?? null;
  const radar = input.radar === undefined && canonical ? buildPlayerRadar(canonical, input.evp ?? null) : input.radar ?? null;
  const publication = input.publication?.state === 'PUBLISHED' ? input.publication : null;
  const seed = canonical?.schemaVersion === 'match-result@2' ? canonical.internal.recomputeSeed : undefined;
  const { teams, events, duplicates, eventById } = indexEvents(match);
  const facts = prepared ?? prepareMatchStatistics(match, seed ? playerRoundScope(seed.profiles, seed.roundStarts) : undefined);
  const statisticsScope = facts.participation;
  const kast = statisticsScope ? facts.kast : null;
  const utility = extractUtilityEvidence(match);
  const entryLinks = new Map<string, boolean>();
  const indexed = new Set<string>();
  for (const observations of input.replayWeapons?.values() ?? []) {
    for (const row of observations) {
      if (indexed.has(row.roundId)) continue;
      indexed.add(row.roundId);
      for (const [id, linked] of row.entryLinks) entryLinks.set(id, linked);
    }
  }
  const timeline = new Map(seed ? reconstructRoundTimelines(match, seed.roundStarts).rounds.map(row => [row.roundId, row]) : []);
  const equipment = styleEquipment(match, seed?.equipment ?? [], [...eventById.values()]);
  return (scope, playerId) => {
    const players = playerId === undefined ? match.players : match.players.filter(player => player.id === playerId);
    if (players.length === 0 && playerId !== undefined) throw new Error('Player is not part of this match');
    return {
      ...(scope === 'MATCH' ? { multiKillVersion: matchMultiKillVersion } : {}),
      schemaVersion: 'player-style-measurements@1', registryVersion: playerStyleRegistryVersion, matchId: match.matchId, scope,
      sourceBinding: { fileSha256: match.fileSha256, canonicalVersion: canonical?.schemaVersion ?? radar?.sourceBinding.matchResultSchemaVersion ?? null,
        analyticsVersion: analytics?.schemaVersion ?? null, publishedRevision: publication?.revision === '0' ? null : publication?.revision ?? null },
      players: players.map(player => {
        const played = statisticsScope?.played.get(player.id);
        const counted = played ? [...played] : countedRoundIds(input, player.id);
        const c = scopeEvidence(match, player.id, player.teamId, scope, counted, teams, events, duplicates);
        const out = new Measurements();
        const combat = projectCombat(out, c, facts);
        projectStoredAnalytics(out, c, analytics);
        const damage = projectDamage(out, c, facts, played);
        projectUtility(out, c, entryLinks);
        projectLinkedFlash(out, c, utility);
        projectMeasuredProfile(out, c, publication?.players.find(row => row.playerId === player.id));
        if (kast) {
          const rounds = c.valid.filter(round => played?.has(round.id));
          const roundIds = new Set(rounds.map(round => round.id));
          const rows = kast.get(player.id)?.filter(row => roundIds.has(row.roundId)) ?? [];
          const decidedIds = new Set(rows.filter(row => !row.incomplete).map(row => row.roundId));
          const { coverage, partial } = c.requestedCoverage(rounds.filter(round => decidedIds.has(round.id)));
          const positive = rows.filter(row => row.value).length;
          const ids = scope === 'MATCH' ? ['kast.verified', 'kast.canonical', 'kast.m2'] : ['kast.canonical'];
          for (const id of ids) out.rate(id, positive, rows.length, 100, coverage, undefined, partial);
        }
        projectRadar(out, c, radar);
        projectEvp(out, c, input.evp ?? null);
        projectRoundFacts(out, c, seed?.roundStarts ?? []);
        projectTimeline(out, c, combat, damage, timeline, eventById);
        projectEconomy(out, c, equipment, combat.kills);
        projectReplayWeapons(out, c, input.replayWeapons);
        const measured = { playerId: player.id, teamId: player.teamId, exposure: c.exposure,
          measurements: out.finish(scope), roleRoundIds: out.roleRounds(roleRoundMetrics) };
        return { ...measured, roles: classifyRoles(measured, scope) };
      }),
    };
  };
}

export function projectPlayerStyle(input: PlayerStyleSources, scope: PlayerStyleScope, playerId?: string): PlayerStyleReport {
  return preparePlayerStyleProjection(input)(scope, playerId);
}
