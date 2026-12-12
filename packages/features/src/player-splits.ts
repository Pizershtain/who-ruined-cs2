import { eventHistoryComplete, type MatchAnalytics, type MatchAnalyticsResponse, type MatchData, type PlayerAnalytics, type PlayerSplit, type PlayerSplits } from '@who-ruined/contracts';
import { measureEnemyDamage, prepareDamageMeasurements } from './damage.js';
import type { PlayerRoundScope } from './kast.js';

function emptySplit(): PlayerSplit {
  return { roundsPlayed: 0, kills: null, deaths: null, assists: null, headshots: null, enemyDamage: null, adr: null, heDamage: null, partial: false };
}

/** Match totals and side projections use the same mutually exclusive round buckets. */
export function recordMultiKill(counts: PlayerAnalytics['multiKills'], kills: number) {
  if (kills === 2) counts.two++;
  else if (kills === 3) counts.three++;
  else if (kills === 4) counts.four++;
  else if (kills >= 5) counts.five++;
}

/** Slice only measured M2 facts. Identity follows the roster even when the sides swap. */
export function withPlayerSplits(match: MatchData, analytics: MatchAnalytics, scope: PlayerRoundScope): MatchAnalyticsResponse {
  if (match.matchId !== analytics.matchId || analytics.factBasis !== 'CANONICAL_HISTORY'
    || analytics.roundScope !== 'PARTICIPATION' || match.rounds.length > 128) return analytics;
  const rounds = match.rounds.filter(round => round.isValid);
  const hp = prepareDamageMeasurements(match, new Set(rounds.map(round => round.id)));
  const headshots = new Map<string, boolean>();
  const openDeaths = new Set<string>();
  const roster = new Set(match.players.map(player => player.id));
  for (const event of match.events) {
    if (event.kind !== 'PLAYER_DEATH' || event.context?.phase !== 'LIVE') continue;
    if (!event.targetId || !roster.has(event.targetId) || (!event.actorId && event.attrs.weapon == null)
      || (event.actorId && !roster.has(event.actorId))) openDeaths.add(event.roundId);
    if (typeof event.attrs.headshot === 'boolean') headshots.set(event.id, event.attrs.headshot);
  }
  const players = analytics.players.map(player => {
    const played = rounds.filter(round => scope.played.get(player.playerId)?.has(round.id));
    if (played.length !== player.roundsPlayed || !played.length) return player;
    const ids = new Set(played.map(round => round.id));
    const damage = measureEnemyDamage(match, player.playerId, ids, undefined, hp);
    const byRound = new Map<string, typeof player.facts>();
    for (const fact of player.facts) {
      const row = byRound.get(fact.roundId);
      if (row) row.push(fact);
      else byRound.set(fact.roundId, [fact]);
    }
    const splits: PlayerSplits = { schemaVersion: 'player-splits@1', CT: emptySplit(), T: emptySplit(), timeline: [] };
    const multiKills = { CT: { two: 0, three: 0, four: 0, five: 0 }, T: { two: 0, three: 0, four: 0, five: 0 } };
    const incompleteKills = new Set<'CT' | 'T'>();
    const total = emptySplit();
    const incompleteDamage = new Set<PlayerSplit>();
    for (const [index, round] of played.entries()) {
      const side = round.sideByTeamId[player.teamId];
      const targets = [total];
      if (side === 'T' || side === 'CT') targets.push(splits[side]);
      else splits.T.partial = splits.CT.partial = true;
      const complete = eventHistoryComplete(round, 'PLAYER_DEATH') && !openDeaths.has(round.id);
      const hits = damage[index]!;
      const facts = byRound.get(round.id) ?? [];
      const kills = facts.filter(fact => fact.kind === 'KILL');
      if (side === 'CT' || side === 'T') {
        if (complete) recordMultiKill(multiKills[side], kills.length);
        else incompleteKills.add(side);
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
        // A confirmed hit survives incomplete history, but its sum is not a full-round rate.
        if (!hits.complete) incompleteDamage.add(row);
        row.adr = row.enemyDamage === null || incompleteDamage.has(row) ? null : row.enemyDamage / row.roundsPlayed;
        row.partial ||= !complete || known.length !== kills.length || !hits.complete || !hits.heComplete;
      }
      splits.timeline.push({ ...total, roundId: round.id, roundKills: complete || kills.length ? kills.length : null });
    }
    // Older facts can predate today's attribution rules. Never mix incompatible totals.
    if (total.kills !== player.kills || total.deaths !== player.deaths || total.assists !== player.assists
      || total.enemyDamage !== player.enemyDamage || total.heDamage !== player.grenades.heEnemyDamage) return player;
    // Incomplete kill histories cannot distinguish e.g. a double from an incomplete triple.
    const confirmed = (side: 'CT' | 'T') => splits[side].roundsPlayed && !incompleteKills.has(side) ? multiKills[side] : null;
    return { ...player, splits, multiKillsBySide: { schemaVersion: 'side-multi-kills@1' as const, CT: confirmed('CT'), T: confirmed('T') } };
  });
  return { ...analytics, players };
}
