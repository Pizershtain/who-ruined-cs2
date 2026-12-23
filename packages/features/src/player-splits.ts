import { multiKillBuckets, profileSideSources, eventHistoryComplete, type MatchAnalytics, type MatchAnalyticsResponse, type MatchData,
  type MatchStatistics, type MeasuredBuckets, type PlayerAnalytics, type PlayerSplit, type PlayerSplits,
  type PlayerStyleMeasurement } from '@who-ruined/contracts';
import { prepareMatchStatistics } from './match-statistics.js';
import { summarizeKast, type PlayerRoundScope } from './kast.js';

function emptySplit(): PlayerSplit {
  return { roundsPlayed: 0, kills: null, deaths: null, assists: null, headshots: null, enemyDamage: null, adr: null, heDamage: null, partial: false };
}

type KillRound = { roundId: string; kills: number; complete: boolean };

function bucketFor(kills: number) {
  return multiKillBuckets.find(b => b.count === Math.min(kills, 5))?.bucket;
}

export function recordMultiKill(counts: PlayerAnalytics['multiKills'], kills: number) {
  const bucket = bucketFor(kills);
  if (bucket) counts[bucket]++;
}

/** An open sequence is a lower bound. Three kills rule out 2K but do not establish 3K. */
export function measureMultiKillBuckets(rounds: readonly KillRound[]) {
  return multiKillBuckets.map(({ bucket, count, metricId }) => {
    const observed = rounds.filter(r => r.complete || r.kills > count || r.kills >= 5);
    const matching = observed.filter(r => bucketFor(r.kills) === bucket);
    const closed = rounds.length > 0 && observed.length === rounds.length;
    const value = closed || matching.length > 0 ? matching.length : null;
    return { bucket, metricId, observed, matching, value };
  });
}

function completeBuckets(row: MeasuredBuckets | null): row is PlayerAnalytics['multiKills'] | null {
  return !row || Object.values(row).every(value => value !== null);
}

function sideBuckets(rounds: KillRound[], metrics?: ReadonlyMap<string, PlayerStyleMeasurement>): MeasuredBuckets | null {
  if (!rounds.length) return null;
  // Old partial reports could count open sequences as exact. Only re-evaluate those or missing reports.
  const measured = !metrics || rounds.some(round => !round.complete) ? measureMultiKillBuckets(rounds) : null;
  const counts: MeasuredBuckets = { two: null, three: null, four: null, five: null };
  for (const entry of measured ?? multiKillBuckets) {
    const stored = metrics?.get(entry.metricId);
    if (metrics && stored?.rawValue == null) continue;
    if ('value' in entry) {
      counts[entry.bucket] = entry.value;
    } else if (stored) {
      counts[entry.bucket] = stored.availability === 'PARTIAL' && stored.rawValue === 0 ? null : stored.rawValue;
    }
  }
  return Object.values(counts).some(value => value !== null) ? counts : null;
}

/** Slice only measured M2 facts. Identity follows the roster even when the sides swap. */
export function withPlayerSplits(match: MatchData, analytics: MatchAnalytics, scope: PlayerRoundScope,
  prepared = prepareMatchStatistics(match, scope), style?: MatchStatistics['style']): MatchAnalyticsResponse {
  if (match.matchId !== analytics.matchId || analytics.factBasis !== 'CANONICAL_HISTORY'
    || analytics.roundScope !== 'PARTICIPATION') return analytics;
  const rounds = match.rounds.filter(round => round.isValid);

  const headshots = new Map<string, boolean>();
  const openDeaths = new Set<string>();
  const roster = new Set(match.players.map(player => player.id));
  for (const event of prepared.deaths) {
    if (!event.targetId || !roster.has(event.targetId) || (!event.actorId && event.attrs.weapon == null)
      || (event.actorId && !roster.has(event.actorId))) openDeaths.add(event.roundId);
    if (typeof event.attrs.headshot === 'boolean') headshots.set(event.id, event.attrs.headshot);
  }
  const players = analytics.players.map(player => {
    const played = rounds.filter(round => scope.played.get(player.playerId)?.has(round.id));
    if (played.length !== player.roundsPlayed || !played.length) return player;
    const ids = new Set(played.map(round => round.id));
    const damage = prepared.damage(player.playerId, ids);
    const byRound = new Map<string, typeof player.facts>();
    for (const fact of player.facts) {
      const row = byRound.get(fact.roundId);
      if (row) row.push(fact);
      else byRound.set(fact.roundId, [fact]);
    }
    const splits: PlayerSplits = { schemaVersion: 'player-splits@1', CT: emptySplit(), T: emptySplit(), timeline: [] };
    const sequences: Record<'T' | 'CT', KillRound[]> = { CT: [], T: [] };
    const total = emptySplit();
    const projected = new Map<'CT' | 'T', Map<string, PlayerStyleMeasurement>>();
    for (const side of ['CT', 'T'] as const) {
      const row = splits[side];
      const source = style?.[side].players.find(p => p.playerId === player.playerId && p.teamId === player.teamId);
      const sideRounds = played.filter(round => round.sideByTeamId[player.teamId] === side);
      const count = sideRounds.length;
      if (!count) continue;
      if (source?.exposure.verifiedRounds !== count) {
        const sideIds = new Set(sideRounds.map(r => r.id));
        const kast = prepared.kast.get(player.playerId)?.filter(r => sideIds.has(r.roundId));
        if (kast?.length === count) {
          Object.assign(row, summarizeKast(kast));
          row.partial = kast.some(r => r.incomplete);
        } else row.partial = true;
        continue;
      }
      row.roundsPlayed = count;
      row.partial = source.exposure.unknownSideRounds > 0;
      const metrics = new Map(source.measurements.map(m => [m.metricId, m]));
      projected.set(side, metrics);
      row.partial ||= multiKillBuckets.some(({ metricId }) => metrics.get(metricId)?.availability !== 'AVAILABLE');
      const { kast, ...counts } = profileSideSources;
      const fields = { ...counts,
        headshots: 'combat.headshot.kills', heDamage: 'utility.damage.he.enemy.verified',
        kastPercent: kast };
      for (const key of Object.keys(fields) as (keyof typeof fields)[]) {
        const metric = metrics.get(fields[key]);
        if (metric?.rawValue == null) {
          row.partial = true;
          continue;
        }
        row[key] = metric.rawValue;
        row.partial ||= metric.availability === 'PARTIAL';
        if (key === 'kastPercent') row.kastRounds = metric.numerator;
        if (key === 'adr') row.enemyDamage = metric.numerator;
      }
    }

    for (const [index, round] of played.entries()) {
      const side = round.sideByTeamId[player.teamId];
      const targets = [total];
      if (side === 'T' || side === 'CT') {
        // Only historical artifacts without a compatible side report need the fallback.
        if (!projected.has(side)) targets.push(splits[side]);
      }
      else splits.T.partial = splits.CT.partial = true;
      const complete = eventHistoryComplete(round, 'PLAYER_DEATH') && !openDeaths.has(round.id);
      const hits = damage[index]!;
      const facts = byRound.get(round.id) ?? [];
      const kills = facts.filter(fact => fact.kind === 'KILL');
      if (side === 'CT' || side === 'T') {
        const closed = complete && !prepared.hasUnattributedEnemyDeath(round.id, player.teamId);
        sequences[side].push({ roundId: round.id, kills: kills.length, complete: closed });
        splits[side].partial ||= !closed;
      }
      const known = kills.flatMap(fact => fact.eventId && headshots.has(fact.eventId) ? [headshots.get(fact.eventId)] : []);
      const deaths = facts.filter(fact => fact.kind === 'DEATH').length;
      const assists = facts.filter(fact => fact.kind === 'ASSIST' || fact.kind === 'FLASH_ASSIST').length;
      for (const row of targets) {
        row.roundsPlayed++;
        if (complete || kills.length) row.kills = (row.kills ?? 0) + kills.length;
        if (complete || deaths) row.deaths = (row.deaths ?? 0) + deaths;
        if (complete || assists) row.assists = (row.assists ?? 0) + assists;
        if (known.length || (complete && kills.length === 0)) row.headshots = (row.headshots ?? 0) + known.filter(Boolean).length;
        if (hits.complete || hits.hits) row.enemyDamage = (row.enemyDamage ?? 0) + hits.damage;
        if (hits.heComplete || hits.heHits) row.heDamage = (row.heDamage ?? 0) + hits.he;
        row.adr = row.enemyDamage === null ? null : row.enemyDamage / row.roundsPlayed;
        row.partial ||= !complete || known.length !== kills.length || !hits.complete || !hits.heComplete;
      }
      splits.timeline.push({ ...total, roundId: round.id, roundKills: complete || kills.length ? kills.length : null });
    }
    // Historical disagreement affects only that prefix series, never unrelated sides or metrics.
    const expected = { kills: player.kills, deaths: player.deaths, assists: player.assists,
      enemyDamage: player.enemyDamage, heDamage: player.grenades.heEnemyDamage, adr: player.adr };
    for (const key of Object.keys(expected) as (keyof typeof expected)[]) {
      if (total[key] === expected[key]) continue;
      for (const row of splits.timeline) { row[key] = null; row.partial = true; }
    }
    const CT = sideBuckets(sequences.CT, projected.get('CT'));
    const T = sideBuckets(sequences.T, projected.get('T'));
    const multiKillsBySide = completeBuckets(CT) && completeBuckets(T)
      ? { schemaVersion: 'side-multi-kills@1' as const, CT, T }
      : { schemaVersion: 'side-multi-kills@2' as const, CT, T };
    return { ...player, splits, multiKillsBySide };
  });
  return { ...analytics, players };
}
