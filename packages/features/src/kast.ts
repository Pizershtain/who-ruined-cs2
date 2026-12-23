import { playedRoundIds, eventHistoryComplete, isDeathState, type MatchData, type MatchEvent, type PlayerAnalytics } from '@who-ruined/contracts';
import { buildCanonicalTradeLinks, type CanonicalTradeLink } from './trades.js';

export interface PlayerRoundScope {
  played: ReadonlyMap<string, ReadonlySet<string>>;
  startedAlive: ReadonlyMap<string, ReadonlySet<string>>;
}

export function playerRoundScope(
  ...[profiles, starts]: Parameters<typeof playedRoundIds>
): PlayerRoundScope {
  const startedAlive = new Map<string, Set<string>>();
  const played = playedRoundIds(profiles, starts);
  for (const round of starts) {
    if (!round.boundaryComplete) continue;
    for (const player of round.players) {
      if (!player.counted || !player.startObserved || player.startAlive !== true) continue;
      const rounds = startedAlive.get(player.playerId) ?? new Set<string>();
      rounds.add(round.roundId);
      startedAlive.set(player.playerId, rounds);
    }
  }
  return { played, startedAlive };
}

export interface KastRound {
  roundId: string;
  kill: boolean;
  assist: boolean;
  survived: boolean | null;
  traded: boolean;
  value: boolean;
  incomplete: boolean;
}

export function summarizeKast(played: readonly KastRound[]) {
  const positive = played.filter(round => round.value).length;
  return {
    kastRounds: played.length ? positive : null,
    kastPercent: played.length ? 100 * positive / played.length : null,
  };
}

const lifecycleKinds = ['PLAYER_DISCONNECT', 'PLAYER_CONNECT_FULL', 'BOT_TAKEOVER', 'PLAYER_TEAM'];

export function isEnemyKill(event: MatchEvent, teams: ReadonlyMap<string, string>): boolean {
  const { actorId, targetId, attrs, reconstruction, recoveryAccepted } = event;
  return actorId !== null && targetId !== null && teams.has(actorId) && teams.has(targetId)
    && teams.get(actorId) !== teams.get(targetId) && attrs.friendlyFire !== true && attrs.suicide !== true
    && (reconstruction !== 'SERVER_ESTIMATED_ATTACKER' || recoveryAccepted === true);
}

/** Older statistics could store null when all played rounds were unresolved. */
export function storedKastRoundCount(player: Pick<PlayerAnalytics, 'kastRounds' | 'roundsPlayed' | 'recovery'>): number | null {
  const allUnresolved = player.roundsPlayed > 0 && player.recovery?.unresolvedKastRoundIds.length === player.roundsPlayed;
  return player.kastRounds ?? (allUnresolved ? 0 : null);
}

export function statisticsTrades(match: MatchData): ReturnType<typeof buildCanonicalTradeLinks> {
  return buildCanonicalTradeLinks({ ...match,
    events: match.events.filter(event => event.reconstruction !== 'SERVER_ESTIMATED_ATTACKER' || event.recoveryAccepted),
  }, { sameTickPolicy: 'SOURCE_EVENT_ORDERED' });
}

/** Play scope controls the denominator. The history supplies positive K/A/S/T observations. */
export function measureKastRounds(
  match: MatchData, scope?: PlayerRoundScope, trades: readonly CanonicalTradeLink[] = statisticsTrades(match).links,
  enemyKillIds?: ReadonlySet<string>,
): Map<string, KastRound[]> {
  const rounds = new Map(match.rounds.filter(round => round.isValid).map(round => [round.id, round]));
  const teamByPlayer = new Map(match.players.map(player => [player.id, player.teamId]));
  const enemy = (actor: string | null, victim: string | null): boolean =>
    actor !== null && victim !== null && teamByPlayer.has(actor) && teamByPlayer.has(victim)
    && teamByPlayer.get(actor) !== teamByPlayer.get(victim);
  const key = (roundId: string, playerId: string) => `${roundId}:${playerId}`;
  const kills = new Set<string>();
  const assists = new Set<string>();
  const dead = new Set<string>();
  const interrupted = new Set<string>();
  const contested = new Set<string>();
  const observedParticipants = new Set<string>();
  for (const event of match.events) {
    const round = rounds.get(event.roundId);
    if (!round || event.context?.phase !== 'LIVE') continue;
    if (['PLAYER_DEATH', 'PLAYER_HURT', 'WEAPON_FIRE', 'PLAYER_SPAWN', 'ITEM_EQUIP'].includes(event.kind)) {
      for (const id of [event.actorId, event.targetId]) if (id !== null) observedParticipants.add(key(round.id, id));
    }
    if (isDeathState(event.kind)
      || (event.kind === 'PLAYER_LIFE_STATE' && event.attrs.alive === false)) {
      if (event.targetId !== null) dead.add(key(round.id, event.targetId));
      else contested.add(round.id);
      if (event.kind !== 'PLAYER_DEATH' || event.targetId === null) continue;
      if (event.actorId !== null && (enemyKillIds?.has(event.id) ?? isEnemyKill(event, teamByPlayer))) {
        kills.add(key(round.id, event.actorId));
      }
      if (event.assisterId !== null && enemy(event.assisterId, event.targetId)) assists.add(key(round.id, event.assisterId));
    }
    if (event.tick < round.endTick && lifecycleKinds.includes(event.kind)) {
      for (const id of [event.actorId, event.targetId]) if (id !== null) interrupted.add(key(round.id, id));
      if (event.actorId === null && event.targetId === null) contested.add(round.id);
    }
  }

  const tradedDeaths = new Set(trades.map(trade => key(trade.roundId, trade.victimPlayerId)));
  const aliveAtEnd = new Map<string, boolean | null>();
  const roundsByEnd = new Map([...rounds.values()].map(round => [round.endTick, round.id]));
  for (const row of match.primaryEvidence?.terminalPlayers ?? []) {
    const roundId = roundsByEnd.get(row.tick);
    if (roundId === undefined) continue;
    const id = key(roundId, row.playerId);
    const previous = aliveAtEnd.get(id);
    aliveAtEnd.set(id, previous === undefined || previous === row.alive ? row.alive : null);
  }
  return new Map(match.players.map(player => {
    const played = scope?.played.get(player.id) ?? (scope === undefined
      ? [...rounds.values()].filter(round => !round.liveStartPlayerIds || round.liveStartPlayerIds.includes(player.id)
        || observedParticipants.has(key(round.id, player.id))).map(round => round.id) : []);
    const result: KastRound[] = [];
    for (const roundId of played) {
      if (!rounds.has(roundId)) continue;
      const id = key(roundId, player.id);
      const kill = kills.has(id);
      const assist = assists.has(id);
      const startPlayers = rounds.get(roundId)?.liveStartPlayerIds;
      const startedAlive = scope ? scope.startedAlive.get(player.id)?.has(roundId) === true
        : startPlayers?.includes(player.id) ?? match.quality === 'VALID';
      const observedTerminal = aliveAtEnd.get(id);
      const round = rounds.get(roundId);
      const historyClosed = eventHistoryComplete(round, 'PLAYER_DEATH') && !contested.has(roundId);
      const lifecycleClosed = lifecycleKinds.every(kind => eventHistoryComplete(round, kind));
      const survived = dead.has(id) || observedTerminal === false ? false
        : !interrupted.has(id) && observedTerminal === true ? true
          : !interrupted.has(id) && startedAlive && observedTerminal === undefined && historyClosed && lifecycleClosed ? true : null;
      const traded = tradedDeaths.has(id);
      const value = kill || assist || survived === true || traded;
      const incomplete = !value && (survived === null || !historyClosed);
      result.push({ roundId, kill, assist, survived, traded, value, incomplete });
    }
    return [player.id, result];
  }));
}
