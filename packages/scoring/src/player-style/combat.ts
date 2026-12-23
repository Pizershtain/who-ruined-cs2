import type { MatchEvent } from '@who-ruined/contracts';
import { measureMultiKillBuckets, type PreparedMatchStatistics } from '@who-ruined/features';
import { byRound, firstOrderedEvent, type ScopedEvidence } from './context.js';
import { median, opportunities, type Measurements } from './measurements.js';
import { styleWeaponClass, weaponClasses } from './registry.js';

type DeathHistory = Pick<PreparedMatchStatistics, 'deathsByRound' | 'enemyKillIds' | 'hasUnattributedEnemyDeath'>;

function killEvidence(c: ScopedEvidence, facts: DeathHistory) {
  const { playerId, teams, measured } = c;
  const deaths = measured.flatMap(round => facts.deathsByRound.get(round.id) ?? []).filter(event => !c.doubtful(event));
  const enemyDeaths = deaths.filter(event => facts.enemyKillIds.has(event.id));
  const validDeaths = c.withObserved('PLAYER_DEATH', event => !event.targetId || !teams.has(event.targetId)
    || (event.actorId === null && event.attrs.weapon == null)
    || (event.actorId !== null && !teams.has(event.actorId)));
  const kills = enemyDeaths.filter(event => event.actorId === playerId);
  return { deaths, enemyDeaths, validDeaths, kills };
}

export function projectMultiKills(out: Measurements, c: ScopedEvidence, facts: DeathHistory,
  { kills, validDeaths }: Pick<ReturnType<typeof killEvidence>, 'kills' | 'validDeaths'> = killEvidence(c, facts)) {
  const { measured, coverage, incomplete } = c;
  const killsByRound = byRound(kills);
  const closed = new Set(validDeaths.map(r => r.id));
  const sequences = measured.map(({ id }) => ({
    roundId: id, kills: killsByRound.get(id)?.length ?? 0,
    complete: closed.has(id) && !facts.hasUnattributedEnemyDeath(id, c.teamId),
  }));
  for (const { metricId, observed, matching, value } of measureMultiKillBuckets(sequences)) {
    const known = new Set(observed.map(round => round.roundId));
    const decided = measured.filter(round => known.has(round.id));
    if (value === null) out.unavailable(metricId, 'INCOMPLETE_OBSERVATIONS', coverage(decided));
    else out.sum(metricId, value, matching.flatMap(r => killsByRound.get(r.roundId) ?? []), coverage(decided), incomplete(decided));
  }
}

export function projectCombat(out: Measurements, c: ScopedEvidence, facts: PreparedMatchStatistics) {
  const { playerId, teams, live, measured, coverage, incomplete, related } = c;
  const { deaths, enemyDeaths, validDeaths, kills } = killEvidence(c, facts);
  const tradeResult = facts.trades;
  const deathCoverage = coverage(validDeaths);
  const fallen = [...deaths, ...live.filter(event => event.kind === 'PLAYER_DEATH_CONFIRMED_STATE')].filter(event => event.targetId === playerId);
  const assists = enemyDeaths.filter(event => event.assisterId === playerId && event.actorId !== playerId
    && event.actorId !== null && teams.get(event.actorId) === c.teamId);
  const pairedCounts = { kills, fallen, assists };
  if (c.scope !== 'MATCH') {
    const m2Assists = deaths.filter(event => event.assisterId === playerId);
    for (const [id, actions] of [['kills.m2', kills], ['deaths.m2', fallen], ['assists.m2', m2Assists]] as const) {
      out.sum(id, actions.length, actions, deathCoverage, incomplete(validDeaths));
    }
    out.rate('kda.m2', kills.length + m2Assists.length, fallen.length, 1, deathCoverage, [...kills, ...m2Assists, ...fallen], incomplete(validDeaths));
  }
  for (const [part, id] of [['kills', 'kpr'], ['fallen', 'dpr'], ['assists', 'apr']] as const) {
    const actions = pairedCounts[part];
    if (c.counted && (actions.length || validDeaths.length)) {
      out.rate('combat.' + id + '.verified', actions.length, measured.length, 1, deathCoverage, actions, incomplete(validDeaths));
    }
  }
  if (c.counted) out.rate('kd.verified', kills.length, fallen.length, 1, deathCoverage, [...kills, ...fallen], incomplete(validDeaths));
  const attributeComplete = (known: readonly MatchEvent[]) => known.length === kills.length && !incomplete(validDeaths);
  const coveredAttribute = (known: readonly MatchEvent[]) => known.length === 0 && kills.length === 0
    ? deathCoverage : opportunities(known.length, kills.length);
  const hsKnown = kills.filter(event => typeof event.attrs.headshot === 'boolean');
  const hs = hsKnown.filter(event => event.attrs.headshot === true);
  if (hsKnown.length || kills.length === 0) out.sum('combat.headshot.kills', hs.length, hs, coveredAttribute(hsKnown), !attributeComplete(hsKnown));
  if (hsKnown.length || kills.length === 0) {
    out.rate('combat.headshot.share', hs.length, kills.length, 100, opportunities(hsKnown.length, kills.length), hs, !attributeComplete(hsKnown));
  }
  const weapons = kills.map(event => ({ event, weapon: styleWeaponClass(event.attrs.weapon) })).filter(row => row.weapon !== null);
  const knownWeapons = weapons.map(row => row.event);
  for (const weapon of weaponClasses) {
    const tagged = weapons.filter(row => row.weapon === weapon).map(row => row.event);
    if (weapons.length || kills.length === 0) out.sum('combat.weapon.kills.' + weapon, tagged.length, tagged,
      coveredAttribute(knownWeapons), !attributeComplete(knownWeapons));
    if (weapons.length || kills.length === 0) out.rate('combat.weapon.killshare.' + weapon, tagged.length, kills.length, 100,
      opportunities(weapons.length, kills.length), tagged, !attributeComplete(knownWeapons));
  }
  const enemyByRound = byRound(enemyDeaths);
  const first = measured.flatMap(round => enemyByRound.get(round.id)?.slice(0, 1) ?? []);
  out.sum('open.kills.m2', first.filter(e => e.actorId === playerId).length, first.filter(e => e.actorId === playerId), deathCoverage, incomplete(validDeaths));
  out.sum('open.deaths.m2', first.filter(e => e.targetId === playerId).length, first.filter(e => e.targetId === playerId), deathCoverage, incomplete(validDeaths));
  const uniqueOpening = [...enemyByRound.values()].flatMap(events => firstOrderedEvent(events) ?? []);
  const duels = uniqueOpening.filter(event => event.actorId === playerId || event.targetId === playerId);
  const wins = duels.filter(event => event.actorId === playerId);
  const ambiguousOpening = uniqueOpening.length !== enemyByRound.size;
  if (c.counted && (uniqueOpening.length || validDeaths.length)) out.rate('open.duel.participation', duels.length, measured.length, 100,
    deathCoverage, duels, incomplete(validDeaths) || ambiguousOpening);
  out.rate('open.duel.winrate', wins.length, duels.length, 100, opportunities(duels.length, duels.length), duels,
    incomplete(validDeaths) || ambiguousOpening);

  projectMultiKills(out, c, facts, { kills, validDeaths });
  for (const [key, sign] of [['lead', 1], ['deficit', -1]] as const) {
    const otherTeam = c.match.teams.find(team => team.id !== c.teamId)?.id;
    const known = kills.filter(e => otherTeam !== undefined && e.context?.aliveByTeamId?.[c.teamId] !== undefined
      && e.context.aliveByTeamId[otherTeam] !== undefined);
    const matches = known.filter(event => {
      const counts = event.context!.aliveByTeamId!;
      return Math.sign(counts[c.teamId]! - counts[otherTeam!]!) === sign;
    });
    if (known.length || kills.length === 0) out.sum('kill.context.' + key + '.m2', matches.length, matches, coveredAttribute(known), !attributeComplete(known));
  }
  for (const [id, entries] of [
    ['teamkills.m2', deaths.filter(event => event.actorId === playerId && related(event) === 'FRIENDLY' && event.attrs.friendlyFire === true)],
    ['suicides.m2', deaths.filter(event => event.actorId === playerId && event.attrs.suicide === true)],
    ['assists.flash.m2', assists.filter(event => event.attrs.assistedFlash === true)],
  ] as const) {
    const unknownFlag = id === 'assists.flash.m2' && assists.some(event => typeof event.attrs.assistedFlash !== 'boolean');
    if (!unknownFlag || entries.length) out.sum(id, entries.length, entries, deathCoverage, incomplete(validDeaths) || unknownFlag);
  }

  const links = tradeResult.links.filter(link => c.measuredIds.has(link.roundId));
  const byId = new Map(deaths.map(event => [event.id, event]));
  const evidence = (selected: typeof links): MatchEvent[] =>
    selected.flatMap(link => link.evidence.eventIds.flatMap(id => byId.get(id) ?? []));
  if (tradeResult.availability.status === 'AVAILABLE') {
    const tradeRounds = validDeaths;
    const tradeCoverage = coverage(tradeRounds);
    const ownTrades = links.filter(link => link.traderPlayerId === playerId);
    const fast = ownTrades.filter(link => link.delaySeconds <= 1);
    const delay = median(ownTrades.map(link => link.delaySeconds));
    out.sum('trade.kills.canonical', ownTrades.length, evidence(ownTrades), tradeCoverage, incomplete(tradeRounds));
    out.sum('trade.fast.canonical', fast.length, evidence(fast), tradeCoverage, incomplete(tradeRounds));
    if (delay !== null) out.put('trade.delay.canonical', { numerator: delay, coverage: opportunities(ownTrades.length, ownTrades.length),
      events: evidence(ownTrades), status: incomplete(tradeRounds) ? 'PARTIAL' : 'AVAILABLE' });
    else out.unavailable('trade.delay.canonical', 'NO_OPPORTUNITIES', tradeCoverage);
    const possibleDeaths = enemyDeaths.filter(event => event.targetId === playerId);
    const deathsInScope = new Set(possibleDeaths.map(event => event.id));
    const traded = links.filter(link => link.victimPlayerId === playerId && deathsInScope.has(link.originalDeathEventId));
    out.rate('death.traded.rate.canonical', traded.length, possibleDeaths.length, 100, tradeCoverage, evidence(traded), incomplete(tradeRounds));
  }
  const freezeByRound = new Map(measured.map(round => [round.id, round.freezeEndTick]));
  const timed = fallen.flatMap(event => {
    const freeze = freezeByRound.get(event.roundId);
    return freeze == null || !c.match.tickRate || event.tick < freeze ? [] : [{ event, seconds: (event.tick - freeze) / c.match.tickRate }];
  });
  const time = median(timed.map(row => row.seconds));
  if (time !== null) out.put('death.time.median', { numerator: time, coverage: opportunities(timed.length, fallen.length),
    events: timed.map(row => row.event), status: !incomplete(validDeaths) && timed.length === fallen.length ? 'AVAILABLE' : 'PARTIAL' });
  return { kills, fallen, assists, enemyDeaths, validDeaths, links };
}

export type CombatEvidence = ReturnType<typeof projectCombat>;
