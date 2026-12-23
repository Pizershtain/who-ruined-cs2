import { matchMultiKillVersion, multiKillBuckets, profileSideSources, profileSideFormulaVersion } from '@who-ruined/contracts';
import type { MatchAnalyticsResponse, MatchData, MeasuredBuckets, PlayerMeasurement, ProfilePlayerMatch, CanonicalMatchResult, EvpReport, MatchStatistics, PlayerRadarWithConfirmedEvidence } from '@who-ruined/contracts';
import { type PlayerRoundScope, withPlayerSplits, playerRoundScope, prepareMatchStatistics, type PreparedMatchStatistics } from '@who-ruined/features';
import { buildPlayerRadar } from '../player-radar.js';
import { prepareProfileMeasurements, withProfileMultiKills, type Published } from './profile-measurements.js';
import { matchBucketRows, preparePlayerStyleProjection } from './projection.js';
import type { PlayerStyleReplayWeapon } from './replay-weapon.js';

export function projectCanonicalStatistics(
  canonical: CanonicalMatchResult, evp: EvpReport | null,
  prepared?: PreparedMatchStatistics, replayWeapons?: PlayerStyleReplayWeapon,
): MatchStatistics {
  const { match } = canonical.artifact;
  const seed = canonical.schemaVersion === 'match-result@2' ? canonical.internal.recomputeSeed : undefined;
  const facts = prepared ?? prepareMatchStatistics(match, seed ? playerRoundScope(seed.profiles, seed.roundStarts) : undefined);
  let radar: PlayerRadarWithConfirmedEvidence | null = null;
  try {
    radar = buildPlayerRadar(canonical, evp, true, facts);
  } catch (error) {
    if (!(error instanceof Error && error.name === 'ZodError')) throw error;
  }
  const publication = canonical.schemaVersion === 'match-result@2'
    ? prepareProfileMeasurements(canonical, new Date(canonical.createdAt), '0', evp, radar, facts) : null;
  const style = preparePlayerStyleProjection({
    match, canonical, radar, evp, publication, ...(replayWeapons ? { replayWeapons } : {}),
  }, facts);
  const reports = { MATCH: style('MATCH'), T: style('T'), CT: style('CT') };
  const breakdowns = facts.participation ? withPlayerSplits(match, canonical.artifact.analytics, facts.participation, facts, reports)
    .players.flatMap(({ playerId, teamId, splits, multiKillsBySide }) => splits ? [{ playerId, teamId, splits, multiKillsBySide }] : []) : undefined;
  return {
    schemaVersion: 'match-statistics@1',
    style: reports, breakdowns,
    profilePlayers: profileSideMeasurements(withProfileMultiKills(publication?.players ?? [], reports.MATCH.players), reports),
    ...(radar ? { classicRadar: radar } : {}),
  };
}

/** Compact projection for the existing publication feed, including pre-splits statistics. */
export function profileSideMeasurements(players: ProfilePlayerMatch[], style: MatchStatistics['style']): ProfilePlayerMatch[] {
  return players.map(player => {
    function project(side: 'T' | 'CT') {
      const row = style[side].players.find(p => p.playerId === player.playerId && p.teamId === player.teamId);
      const rounds = row?.exposure.verifiedRounds;
      const metrics = new Map(row?.measurements.map(m => [m.metricId, m]));
      const uncertain = !row || row.exposure.unknownSideRounds > 0;
      function measurement(id?: keyof typeof profileSideSources): PlayerMeasurement {
        const source = id ? metrics.get(profileSideSources[id]) : undefined;
        const metric = source?.formulaVersion === profileSideFormulaVersion ? source : undefined;
        const expectedRounds = rounds ?? 0;
        const observedRounds = metric?.coverage.observed ?? null;
        if (!expectedRounds || (id && metric?.numerator == null)) return {
          status: rounds === 0 && !uncertain ? 'NOT_APPLICABLE' : 'UNAVAILABLE',
          numerator: null, denominator: null, expectedRounds, observedRounds: null,
        };
        return {
          numerator: metric?.numerator ?? expectedRounds, denominator: metric?.denominator ?? null,
          expectedRounds, observedRounds: id ? observedRounds : expectedRounds,
          status: uncertain || metric?.availability === 'PARTIAL' ? 'PARTIAL' : 'AVAILABLE',
        };
      }
      return { rounds: measurement(), kills: measurement('kills'), deaths: measurement('deaths'),
        assists: measurement('assists'), adr: measurement('adr'), kast: measurement('kast') };
    }
    return player.sides ? player : { ...player, sides: { schemaVersion: 'profile-sides@1', T: project('T'), CT: project('CT') } };
  });
}

/** Presentation only. Never replace the frozen M2 fields used by scoring and awards. */
export function withMatchMultiKills(match: MatchData, analytics: MatchAnalyticsResponse,
  report?: MatchStatistics['style']['MATCH'], scope?: PlayerRoundScope, prepared?: PreparedMatchStatistics): MatchAnalyticsResponse {
  const rows = matchBucketRows(match, report, scope, prepared);
  return { ...analytics, players: analytics.players.map(player => {
    const row = rows.find(p => p.playerId === player.playerId && p.teamId === player.teamId);
    const counts: MeasuredBuckets = { two: null, three: null, four: null, five: null };
    let partial = false;
    for (const { bucket, metricId } of multiKillBuckets) {
      const metric = row?.measurements.find(m => m.metricId === metricId);
      if (metric && metric.coverage.expected === player.roundsPlayed) counts[bucket] = metric.rawValue;
      partial ||= counts[bucket] === null || metric?.availability !== 'AVAILABLE';
    }
    return { ...player, matchMultiKills: { schemaVersion: matchMultiKillVersion, counts, partial } };
  }) };
}

export function projectMatchMeasurements(...args: Parameters<typeof prepareProfileMeasurements>): Published {
  const [canonical, uploadedAt, revision, evp, radar, prepared] = args;
  const seed = canonical.internal.recomputeSeed;
  const scope = prepared?.participation ?? playerRoundScope(seed.profiles, seed.roundStarts);
  const facts = prepared ?? prepareMatchStatistics(canonical.artifact.match, scope);
  const base = prepareProfileMeasurements(canonical, uploadedAt, revision, evp, radar, facts);
  const rows = matchBucketRows(canonical.artifact.match, canonical.statistics?.style.MATCH, scope, facts);
  return { ...base, players: withProfileMultiKills(base.players, rows) };
}
