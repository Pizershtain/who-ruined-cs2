import { hasExternalDamageSource, isDeathState, type MatchData, type MatchEvent } from '@who-ruined/contracts';
import { measureEnemyDamage, prepareDamageMeasurements } from './damage.js';
import { isEnemyKill, measureKastRounds, statisticsTrades, type PlayerRoundScope } from './kast.js';

/** Historical MATCH bucket reads need only deaths, never HP, KAST or trade preparation. */
export function prepareDeathHistory(match: MatchData, live: readonly MatchEvent[]) {
  const deaths: MatchEvent[] = [];
  const teams = new Map(match.players.map(player => [player.id, player.teamId]));
  // A victim-only observation leaves the opposing team's kill sequence open.
  const unattributed = new Map<string, Set<string | undefined>>();
  for (const event of live) {
    if (!isDeathState(event.kind)) continue;
    if (event.kind === 'PLAYER_DEATH') deaths.push(event);
    if (hasExternalDamageSource(event) || event.attrs.suicide === true || event.attrs.friendlyFire === true) continue;
    if (event.actorId && teams.has(event.actorId)
      && (event.reconstruction !== 'SERVER_ESTIMATED_ATTACKER' || event.recoveryAccepted)) continue;
    const victims = unattributed.get(event.roundId) ?? new Set<string | undefined>();
    victims.add(event.targetId ? teams.get(event.targetId) : undefined);
    unattributed.set(event.roundId, victims);
  }
  deaths.sort((a, b) => a.tick - b.tick || a.source.rowIndex - b.source.rowIndex);
  const enemyKillIds = new Set(deaths.filter(event => isEnemyKill(event, teams)).map(event => event.id));
  const deathsByRound = new Map<string, MatchEvent[]>();
  for (const event of deaths) {
    const round = deathsByRound.get(event.roundId);
    if (round) round.push(event);
    else deathsByRound.set(event.roundId, [event]);
  }
  return {
    deaths, deathsByRound, enemyKillIds,
    hasUnattributedEnemyDeath(roundId: string, teamId: string) {
      const victims = unattributed.get(roundId);
      return !!victims && (victims.size > 1 || !victims.has(teamId));
    },
  };
}

/** Reuse the same round facts when consumers slice the match into different scopes. */
export function prepareMatchStatistics(match: MatchData, participation?: PlayerRoundScope) {
  const validRoundIds = new Set(match.rounds.filter(round => round.isValid).map(round => round.id));
  const hp = prepareDamageMeasurements(match, validRoundIds);
  const trades = statisticsTrades(match);
  type Hit = Parameters<NonNullable<Parameters<typeof measureEnemyDamage>[3]>>;
  const damageByPlayer = new Map<string, { rounds: ReturnType<typeof measureEnemyDamage>; hits: Hit[] }>();
  const live = match.events.filter(event => validRoundIds.has(event.roundId) && event.context?.phase === 'LIVE'
    && event.kind !== 'PLAYER_DEATH_NONLIVE');
  const history = prepareDeathHistory(match, live);
  const kast = measureKastRounds(match, participation, trades.links, history.enemyKillIds);
  return {
    participation, hp, live, ...history, trades, kast,
    damage(playerId: string, roundIds: ReadonlySet<string>, observe?: (...hit: Hit) => void) {
      let prepared = damageByPlayer.get(playerId);
      if (!prepared) {
        const hits: Hit[] = [];
        const rounds = measureEnemyDamage(match, playerId, validRoundIds, (...hit) => hits.push(hit), hp);
        prepared = { rounds, hits };
        damageByPlayer.set(playerId, prepared);
      }
      if (observe) for (const hit of prepared.hits) if (roundIds.has(hit[0].roundId)) observe(...hit);
      return prepared.rounds.filter(round => roundIds.has(round.roundId));
    },
  };
}

export type PreparedMatchStatistics = ReturnType<typeof prepareMatchStatistics>;
