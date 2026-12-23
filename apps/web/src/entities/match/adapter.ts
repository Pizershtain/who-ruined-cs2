import type { MatchAnalyticsResponse as AnalyticsDto, MatchData } from '@who-ruined/contracts';
import { ApiClientError } from '../../shared/api/transport.js';
import type { MatchAnalytics, PlayerMetrics } from './types.js';

export function emptyMetrics(): PlayerMetrics {
  return {
    kills: null, deaths: null, assists: null, damage: null, adr: null, kast: null,
    openingKills: null, openingDeaths: null, trades: null, utilityDamage: null,
    heDamage: null, fireDamage: null, enemiesFlashed: null, enemyBlindSeconds: null,
    rating: null,
  };
}

/** Presentation mapping only. All metrics are calculated by the analysis service. */
export function presentAnalytics(match: MatchData, source: AnalyticsDto): MatchAnalytics {
  const players = Object.create(null) as Record<string, PlayerMetrics>;
  if (source.matchId !== match.matchId) throw new ApiClientError('INVALID_RESPONSE');
  for (const item of source.players) {
    const player = match.players.find((candidate) => candidate.id === item.playerId);
    if (!player || player.teamId !== item.teamId || Object.hasOwn(players, item.playerId)) throw new ApiClientError('INVALID_RESPONSE');
    if (item.splits) {
      const positions = new Map(match.rounds.map(round => [round.id, round.ordinal]));
      let previous = 0;
      if (item.splits.timeline.length !== item.roundsPlayed) throw new ApiClientError('INVALID_RESPONSE');
      for (const point of item.splits.timeline) {
        const ordinal = positions.get(point.roundId);
        if (ordinal === undefined || ordinal <= previous) throw new ApiClientError('INVALID_RESPONSE');
        previous = ordinal;
      }
    }
    players[item.playerId] = {
      analytics: item,
      ...emptyMetrics(), kills: item.kills, deaths: item.deaths, assists: item.assists,
      damage: item.enemyDamage, adr: item.adr, kast: item.kastPercent,
      openingKills: item.openingKills, openingDeaths: item.openingDeaths, trades: item.tradeKills,
      heDamage: item.grenades.heEnemyDamage, fireDamage: item.grenades.infernoEnemyDamage,
      enemiesFlashed: item.grenades.enemiesFlashed, enemyBlindSeconds: item.grenades.enemyBlindSeconds,
    };
  }
  return {
    source: 'm2', players, availability: source.availability, limitations: source.limitations,
    mvp: { state: 'unavailable' }, whoRuined: { state: 'unavailable' },
    moments: null, roundImpact: null, insights: null,
  };
}

/** Only legacy responses lack the MATCH projection. Never fall back for a null bucket. */
export function matchKillCounts(player?: PlayerMetrics) {
  const stats = player?.analytics;
  return stats?.matchMultiKills?.counts ?? stats?.multiKills;
}
