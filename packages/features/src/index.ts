import { eventHistoryComplete, hasExternalDamageSource, isDeathState, type MatchAnalytics, type MatchData, type MatchEvent, type PlayerAnalytics } from '@who-ruined/contracts';

import type { PlayerRoundScope } from './kast.js';
import { prepareMatchStatistics } from './match-statistics.js';
import { TRADE_WINDOW_SECONDS } from './trades.js';
import { recordMultiKill } from './player-splits.js';

export { buildCanonicalTradeLinks, H2_E2_TRADE_CONTRACT_VERSION, TRADE_WINDOW_SECONDS,
  type CanonicalTradeLink, type CanonicalTradeResult, type SameTickPolicy } from './trades.js';
export { measureKastRounds, playerRoundScope, statisticsTrades, storedKastRoundCount, type PlayerRoundScope } from './kast.js';
export { healthDamage, measureEnemyDamage, numericAttribute, prepareDamageMeasurements } from './damage.js';
export { prepareMatchStatistics, type PreparedMatchStatistics } from './match-statistics.js';
export { withPlayerSplits } from './player-splits.js';

export const FEATURE_VERSION = 'm2-0.1.0' as const;

type Fact = PlayerAnalytics['facts'][number];
type MutableMetrics = Omit<PlayerAnalytics, 'facts'> & { facts: Fact[] };
type TeamRelation = 'ENEMY' | 'FRIENDLY' | 'UNKNOWN';

function teamRelation(
  teamByPlayer: ReadonlyMap<string, string>,
  actorId: string,
  targetId: string,
): TeamRelation {
  const actorTeam = teamByPlayer.get(actorId);
  const targetTeam = teamByPlayer.get(targetId);
  if (actorTeam === undefined || targetTeam === undefined) return 'UNKNOWN';
  return actorTeam === targetTeam ? 'FRIENDLY' : 'ENEMY';
}

function numberAttr(event: MatchEvent, key: string): number | null {
  const value = event.attrs[key];
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function boolAttr(event: MatchEvent, key: string): boolean | null {
  const value = event.attrs[key];
  return typeof value === 'boolean' ? value : null;
}

function weapon(event: MatchEvent): string | null {
  const value = event.attrs.weapon;
  return typeof value === 'string' ? value : null;
}

function addFact(metrics: MutableMetrics, category: Fact['category'], kind: string, event: MatchEvent, value: number | null = null): void {
  metrics.facts.push({ category, kind, roundId: event.roundId, eventId: event.id, value });
}

function addObserved(value: number | null, amount = 1): number {
  return (value ?? 0) + amount;
}

export function computeMatchAnalytics(
  match: MatchData, generatedAt = new Date().toISOString(), scope?: PlayerRoundScope,
  prepared = prepareMatchStatistics(match, scope),
): MatchAnalytics {
  const rounds = new Map(match.rounds.map(round => [round.id, round]));
  const teamByPlayer = new Map(match.players.map((player) => [player.id, player.teamId]));
  const { live: liveEvents, deaths, hp: { hurts, actualHpByEvent }, kast: kastByPlayer } = prepared;
  const deathStates = liveEvents.filter(event => isDeathState(event.kind)).sort((a, b) => a.tick - b.tick || a.source.rowIndex - b.source.rowIndex);
  const blinds = liveEvents.filter((event) => event.kind === 'PLAYER_BLIND');
  const economyEvents = match.events.filter((event) => event.kind === 'ECONOMY_SNAPSHOT');
  const deathGaps = new Set(deaths.filter(event => !event.targetId || !teamByPlayer.has(event.targetId)
    || (!event.actorId && event.attrs.weapon == null)).map(event => event.roundId));
  const blindTargets = new Set(blinds.map(event => `${event.roundId}:${event.tick}:${event.targetId}`));
  const flashGaps = new Set(liveEvents.filter(event => event.kind === 'PLAYER_FLASH_STATE'
    && !blindTargets.has(`${event.roundId}:${event.tick}:${event.targetId}`)).map(event => event.roundId));
  for (const event of blinds) {
    if (!event.actorId || !teamByPlayer.has(event.actorId) || !event.targetId || !teamByPlayer.has(event.targetId)) {
      flashGaps.add(event.roundId);
    }
  }
  const openActionRounds = new Map<string, Set<string>>();
  for (const event of liveEvents) if (!event.actorId && !event.localParticipants?.actorId) {
    const disputed = openActionRounds.get(event.kind) ?? new Set<string>();
    disputed.add(event.roundId);
    openActionRounds.set(event.kind, disputed);
  }
  const observed = (kind: string, rows: readonly MatchEvent[], usable: (event: MatchEvent) => boolean, gaps = new Set<string>()): MatchAnalytics['availability']['damage'] => {
    const incomplete = new Set(gaps);
    for (const event of rows) if (!usable(event)) incomplete.add(event.roundId);
    const closed = match.rounds.filter(round => eventHistoryComplete(round, kind) && !incomplete.has(round.id)).length;
    if (closed === 0 && !rows.some(usable)) return 'UNAVAILABLE';
    return closed === match.rounds.length ? 'AVAILABLE' : 'PARTIAL';
  };
  const damageAvailability = observed('PLAYER_HURT', hurts, event => actualHpByEvent.get(event.id) != null
    && (hasExternalDamageSource(event) || (!!event.actorId && !!event.targetId && teamByPlayer.has(event.actorId) && teamByPlayer.has(event.targetId))));
  const flashAvailability = observed('PLAYER_BLIND', blinds, event => numberAttr(event, 'blindDuration') !== null
    && !!event.actorId && !!event.targetId && teamByPlayer.has(event.actorId) && teamByPlayer.has(event.targetId), flashGaps);
  const knownEquipment = economyEvents.filter(event => event.actorId && numberAttr(event, 'equipmentValue') !== null);
  const economyAvailability = knownEquipment.length === 0 ? 'UNAVAILABLE'
    : knownEquipment.length === economyEvents.length ? 'AVAILABLE' : 'PARTIAL';
  const aliveAvailability = deaths.length === 0 ? 'UNAVAILABLE' : deaths.every((event) => event.context?.aliveByTeamId !== null && event.context?.aliveByTeamId !== undefined) ? 'AVAILABLE' : 'PARTIAL';

  const { links: trades } = prepared.trades;
  const roundComplete = (id: string, kind: string) => eventHistoryComplete(rounds.get(id), kind)
    && (kind === 'PLAYER_DEATH' ? !deathGaps.has(id) : kind === 'PLAYER_BLIND' ? !flashGaps.has(id) && !openActionRounds.get(kind)?.has(id)
      : !openActionRounds.get(kind)?.has(id));
  const knownZero = (playerId: string, kind: string) => kastByPlayer.get(playerId)?.some(row => roundComplete(row.roundId, kind)) ? 0 : null;
  const uncertainFriendlyDamage = new Map<string, MatchEvent[]>();
  for (const event of hurts) {
    if (hasExternalDamageSource(event) || event.actorId === event.targetId && event.actorId !== null) continue;
    const actorTeam = event.actorId ? teamByPlayer.get(event.actorId) : undefined;
    const targetTeam = event.targetId ? teamByPlayer.get(event.targetId) : undefined;
    if (actorTeam && targetTeam && actorTeam !== targetTeam) continue;
    if (actorTeam && targetTeam && weapon(event) !== null && actualHpByEvent.get(event.id) != null) continue;
    const pending = uncertainFriendlyDamage.get(event.roundId) ?? [];
    pending.push(event);
    uncertainFriendlyDamage.set(event.roundId, pending);
  }
  const knownFriendlyZero = (playerId: string, channel?: string) => kastByPlayer.get(playerId)?.some(({ roundId }) =>
    eventHistoryComplete(rounds.get(roundId), 'PLAYER_HURT') && !uncertainFriendlyDamage.get(roundId)?.some(event => {
      if (event.actorId && teamByPlayer.has(event.actorId) && event.actorId !== playerId) return false;
      if (event.targetId && teamByPlayer.has(event.targetId) && teamByPlayer.get(event.targetId) !== teamByPlayer.get(playerId)) return false;
      const source = weapon(event);
      return channel ? source === null || source === channel : actualHpByEvent.get(event.id) == null
        || !event.targetId || !teamByPlayer.has(event.targetId) || !event.actorId || !teamByPlayer.has(event.actorId);
    })) ? 0 : null;
  const combatCount = (playerId: string) => knownZero(playerId, 'PLAYER_DEATH');
  const bombScenario = match.map?.toLowerCase().startsWith('de_') ?? false;
  const objectiveCount = (playerId: string, kind: string) => bombScenario ? knownZero(playerId, kind) : null;

  const metrics = new Map<string, MutableMetrics>(match.players.map((player) => [player.id, {
    playerId: player.id, teamId: player.teamId, roundsPlayed: kastByPlayer.get(player.id)?.length ?? 0,
    kills: combatCount(player.id), deaths: combatCount(player.id), assists: combatCount(player.id), kdaRatio: null,
    enemyDamage: null, teamDamage: knownFriendlyZero(player.id), adr: null,
    kastRounds: null, kastPercent: null, survivedRounds: null,
    openingKills: combatCount(player.id), openingDeaths: combatCount(player.id),
    tradeKills: match.tickRate !== null ? combatCount(player.id) : null, deathsTraded: match.tickRate !== null ? combatCount(player.id) : null,
    untradedDeaths: null, tradeParticipation: null,
    multiKills: { two: 0, three: 0, four: 0, five: 0 }, clutches: {}, killsWithAdvantage: aliveAvailability === 'UNAVAILABLE' ? null : 0, killsAtDisadvantage: aliveAvailability === 'UNAVAILABLE' ? null : 0,
    teamKills: combatCount(player.id), suicides: combatCount(player.id),
    bomb: { plants: objectiveCount(player.id, 'BOMB_PLANTED'), defuses: objectiveCount(player.id, 'BOMB_DEFUSED'), explosions: objectiveCount(player.id, 'BOMB_EXPLODED') },
    grenades: {
      flashesThrown: knownZero(player.id, 'FLASH_DETONATE'), enemiesFlashed: knownZero(player.id, 'PLAYER_BLIND'),
      teammatesFlashed: knownZero(player.id, 'PLAYER_BLIND'), enemyBlindSeconds: null, teamBlindSeconds: null,
      heThrown: knownZero(player.id, 'HE_DETONATE'), heEnemyDamage: null, heTeamDamage: knownFriendlyZero(player.id, 'hegrenade'),
      infernosStarted: knownZero(player.id, 'INFERNO_START'), infernoEnemyDamage: null, infernoTeamDamage: knownFriendlyZero(player.id, 'inferno'),
      smokesThrown: knownZero(player.id, 'SMOKE_DETONATE'), smokeEffectiveness: null
    },
    economy: { availability: 'UNAVAILABLE', freezeEquipmentValueTotal: null, freezeRoundsObserved: null, money: null },
    facts: []
  }]));
  const duringPlay = (playerId: string | null, roundId: string) => playerId !== null
    && (!scope || scope.played.get(playerId)?.has(roundId)) ? metrics.get(playerId) : undefined;

  const enemyDeath = (event: MatchEvent) => prepared.enemyKillIds.has(event.id);
  const usedTradeKills = new Set(trades.map(trade => trade.revengeDeathEventId));
  const tradedDeaths = new Set(trades.map(trade => trade.originalDeathEventId));

  const killsByRoundPlayer = new Map<string, number>();
  for (const event of deaths) {
    const actor = duringPlay(event.actorId, event.roundId);
    const target = duringPlay(event.targetId, event.roundId);
    if (target) { target.deaths = addObserved(target.deaths); addFact(target, 'NEUTRAL', 'DEATH', event); }
    if (boolAttr(event, 'suicide') === true && actor) { actor.suicides = addObserved(actor.suicides); addFact(actor, 'ERROR', 'SUICIDE', event); }
    else if (boolAttr(event, 'friendlyFire') === true && actor) { actor.teamKills = addObserved(actor.teamKills); addFact(actor, 'ERROR', 'TEAM_KILL', event); }
    else if (enemyDeath(event) && actor) {
      actor.kills = addObserved(actor.kills); addFact(actor, 'POSITIVE_CONTRIBUTION', 'KILL', event);
      const key = `${event.roundId}:${actor.playerId}`; killsByRoundPlayer.set(key, (killsByRoundPlayer.get(key) ?? 0) + 1);
      const ownAlive = event.context?.aliveByTeamId?.[actor.teamId];
      const enemyTeam = match.teams.find((team) => team.id !== actor.teamId)?.id;
      const enemyAlive = enemyTeam ? event.context?.aliveByTeamId?.[enemyTeam] : undefined;
      if (ownAlive !== undefined && enemyAlive !== undefined) {
        if (ownAlive > enemyAlive) actor.killsWithAdvantage = addObserved(actor.killsWithAdvantage);
        if (ownAlive < enemyAlive) actor.killsAtDisadvantage = addObserved(actor.killsAtDisadvantage);
      }
    }
    if (event.assisterId) {
      const assister = duringPlay(event.assisterId, event.roundId);
      if (assister) { assister.assists = addObserved(assister.assists); addFact(assister, 'POSITIVE_CONTRIBUTION', boolAttr(event, 'assistedFlash') ? 'FLASH_ASSIST' : 'ASSIST', event); }
    }
    if (usedTradeKills.has(event.id) && actor) { actor.tradeKills = addObserved(actor.tradeKills); addFact(actor, 'POSITIVE_CONTRIBUTION', 'TRADE_KILL', event); }
    if (tradedDeaths.has(event.id) && target) { target.deathsTraded = addObserved(target.deathsTraded); }
  }

  for (const event of liveEvents) {
    if (event.kind !== 'PLAYER_DEATH_CONFIRMED_STATE' || !event.targetId) continue;
    const target = duringPlay(event.targetId, event.roundId);
    if (!target) continue;
    target.deaths = addObserved(target.deaths);
    addFact(target, 'NEUTRAL', 'DEATH', event);
  }

  for (const round of match.rounds) {
    const opening = prepared.deathsByRound.get(round.id)?.find(enemyDeath);
    const firstAttacker = duringPlay(opening?.actorId ?? null, round.id);
    const firstVictim = duringPlay(opening?.targetId ?? null, round.id);
    if (firstAttacker) firstAttacker.openingKills = addObserved(firstAttacker.openingKills);
    if (firstVictim) firstVictim.openingDeaths = addObserved(firstVictim.openingDeaths);
    const starters = round.liveStartPlayerIds && new Set(round.liveStartPlayerIds);
    const alive = new Map(match.teams.map(team => [team.id, new Set(team.playerIds.filter(id => !starters || starters.has(id)))]));
    const clutchCandidate = new Map<string, number>();
    for (const death of deathStates.filter((event) => event.roundId === round.id)) {
      if (death.targetId) alive.get(teamByPlayer.get(death.targetId) ?? '')?.delete(death.targetId);
      for (const team of match.teams) {
        const survivors = alive.get(team.id);
        const enemy = match.teams.find((candidate) => candidate.id !== team.id);
        const enemyCount = enemy ? alive.get(enemy.id)?.size ?? 0 : 0;
        if (survivors?.size === 1 && enemyCount > 0) clutchCandidate.set([...survivors][0]!, Math.max(clutchCandidate.get([...survivors][0]!) ?? 0, enemyCount));
      }
    }
    for (const [playerId, opponents] of clutchCandidate) {
      if (round.winnerTeamId === teamByPlayer.get(playerId) && alive.get(teamByPlayer.get(playerId) ?? '')?.has(playerId)) {
        const current = duringPlay(playerId, round.id);
        const key = `1v${opponents}`;
        if (current) current.clutches[key] = (current.clutches[key] ?? 0) + 1;
      }
    }
  }

  for (const event of hurts) {
    const actual = actualHpByEvent.get(event.id);
    if (actual == null || !event.targetId || !event.actorId || event.actorId === event.targetId || hasExternalDamageSource(event)) continue;
    const current = duringPlay(event.actorId, event.roundId); if (!current) continue;
    const relation = teamRelation(teamByPlayer, event.actorId, event.targetId);
    if (relation === 'FRIENDLY') { current.teamDamage = addObserved(current.teamDamage, actual); addFact(current, 'ERROR', 'TEAM_DAMAGE', event, actual); }
    if (weapon(event) === 'hegrenade') {
      if (relation === 'FRIENDLY') current.grenades.heTeamDamage = addObserved(current.grenades.heTeamDamage, actual);
    }
    if (weapon(event) === 'inferno') {
      if (relation === 'FRIENDLY') current.grenades.infernoTeamDamage = addObserved(current.grenades.infernoTeamDamage, actual);
    }
  }

  for (const event of liveEvents) {
    const current = duringPlay(event.actorId, event.roundId);
    if (!current) continue;
    if (event.kind === 'FLASH_DETONATE') current.grenades.flashesThrown = addObserved(current.grenades.flashesThrown);
    if (event.kind === 'HE_DETONATE') current.grenades.heThrown = addObserved(current.grenades.heThrown);
    if (event.kind === 'INFERNO_START') current.grenades.infernosStarted = addObserved(current.grenades.infernosStarted);
    if (event.kind === 'SMOKE_DETONATE') current.grenades.smokesThrown = addObserved(current.grenades.smokesThrown);
    if (event.kind === 'BOMB_PLANTED') { current.bomb.plants = addObserved(current.bomb.plants); addFact(current, 'POSITIVE_CONTRIBUTION', 'BOMB_PLANT', event); }
    if (event.kind === 'BOMB_DEFUSED') { current.bomb.defuses = addObserved(current.bomb.defuses); addFact(current, 'POSITIVE_CONTRIBUTION', 'BOMB_DEFUSE', event); }
    if (event.kind === 'BOMB_EXPLODED') current.bomb.explosions = addObserved(current.bomb.explosions);
  }
  for (const event of blinds) {
    if (!event.actorId || !event.targetId || event.actorId === event.targetId) continue;
    const current = duringPlay(event.actorId, event.roundId); if (!current) continue;
    const duration = numberAttr(event, 'blindDuration');
    const relation = teamRelation(teamByPlayer, event.actorId, event.targetId);
    if (relation === 'FRIENDLY') {
      current.grenades.teammatesFlashed = addObserved(current.grenades.teammatesFlashed);
      if (duration !== null) current.grenades.teamBlindSeconds = addObserved(current.grenades.teamBlindSeconds, duration);
      addFact(current, 'ERROR', 'TEAM_FLASH', event, duration);
    } else if (relation === 'ENEMY') {
      current.grenades.enemiesFlashed = addObserved(current.grenades.enemiesFlashed);
      if (duration !== null) current.grenades.enemyBlindSeconds = addObserved(current.grenades.enemyBlindSeconds, duration);
    }
  }
  const economyRounds = new Map<string, Set<string>>();
  for (const event of economyEvents) {
    if (!event.actorId) continue;
    const current = duringPlay(event.actorId, event.roundId); const value = numberAttr(event, 'equipmentValue');
    if (!current || value === null) continue;
    current.economy.freezeEquipmentValueTotal = addObserved(current.economy.freezeEquipmentValueTotal, value);
    const seen = economyRounds.get(event.actorId) ?? new Set<string>(); seen.add(event.roundId); economyRounds.set(event.actorId, seen);
  }

  for (const current of metrics.values()) {
    current.untradedDeaths = current.deaths === null || current.deathsTraded === null ? null : current.deaths - current.deathsTraded;
    current.tradeParticipation = current.tradeKills === null || current.deathsTraded === null ? null : current.tradeKills + current.deathsTraded;
    const played = kastByPlayer.get(current.playerId) ?? [];
    const kastRounds = played.filter(round => round.value).length;
    current.kastRounds = played.length ? kastRounds : null;
    current.kastPercent = played.length ? 100 * kastRounds / played.length : null;
    current.survivedRounds = played.some(round => round.survived !== null) ? played.filter(round => round.survived === true).length : null;
    if (current.grenades.enemiesFlashed === 0) current.grenades.enemyBlindSeconds = 0;
    if (current.grenades.teammatesFlashed === 0) current.grenades.teamBlindSeconds = 0;
    if (current.roundsPlayed > 0) {
      const damage = prepared.damage(current.playerId, new Set(played.map(round => round.roundId)));
      current.enemyDamage = damage.some(round => round.complete || round.hits > 0)
        ? damage.reduce((total, round) => total + round.damage, 0) : null;
      current.adr = current.enemyDamage === null ? null : current.enemyDamage / current.roundsPlayed;
      current.grenades.heEnemyDamage = damage.some(round => round.heComplete || round.heHits > 0)
        ? damage.reduce((total, round) => total + round.he, 0) : null;
      current.grenades.infernoEnemyDamage = damage.some(round => round.fireComplete || round.fireHits > 0)
        ? damage.reduce((total, round) => total + round.fire, 0) : null;
      const incomplete = damage.filter(round => !round.complete).map(round => round.roundId);
      const incompleteKast = played.filter(round => round.incomplete).map(round => round.roundId);
      if (scope && (incomplete.length || incompleteKast.length)) {
        current.recovery = { estimatedAdrRoundIds: [], unresolvedAdrRoundIds: incomplete, unresolvedKastRoundIds: incompleteKast };
      }
    }
    current.kdaRatio = current.deaths && current.kills !== null && current.assists !== null ? (current.kills + current.assists) / current.deaths : null;
    current.economy.freezeRoundsObserved = economyRounds.get(current.playerId)?.size ?? null;
    current.economy.availability = current.economy.freezeRoundsObserved === null ? 'UNAVAILABLE'
      : current.economy.freezeRoundsObserved === current.roundsPlayed ? 'AVAILABLE' : 'PARTIAL';
    for (const round of match.rounds) {
      const count = killsByRoundPlayer.get(`${round.id}:${current.playerId}`) ?? 0;
      recordMultiKill(current.multiKills, count);
    }
  }

  return {
    schemaVersion: 'm2-1', featureVersion: FEATURE_VERSION, matchId: match.matchId, generatedAt, tradeWindowSeconds: TRADE_WINDOW_SECONDS,
    ...(scope ? { roundScope: 'PARTICIPATION' as const, factBasis: 'CANONICAL_HISTORY' as const } : {}),
    availability: { damage: damageAvailability, flashes: flashAvailability, economy: economyAvailability, aliveContext: aliveAvailability },
    players: [...metrics.values()],
    limitations: [
      'Обычная смерть является фактом, но не тактической ошибкой.',
      'Cash недоступен в demoparser2 0.42.0; money остаётся null.',
      'Molotov и Incendiary объединены как inferno: надёжного различения нет.',
      'Эффективность smoke без пространственной модели недоступна.',
      'Trade — детерминированное one-to-one событие в окне 5 секунд, не вывод о намерении.'
    ]
  };
}
