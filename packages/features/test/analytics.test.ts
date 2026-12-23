import { describe, expect, it } from 'vitest';
import type { MatchEvent } from '@who-ruined/contracts';
import { syntheticValidMatch } from '@who-ruined/testkit';
import { computeMatchAnalytics, playerRoundScope, withPlayerSplits } from '../src/index.js';

function event(index: number, kind: string, tick: number, actorId: string | null, targetId: string | null, attrs: MatchEvent['attrs'] = {}): MatchEvent {
  const match = syntheticValidMatch();
  const actor = match.players.find((player) => player.id === actorId);
  const target = match.players.find((player) => player.id === targetId);
  return {
    id: `1:test:${index}`, kind, roundId: 'round_1', tick, actorId, targetId, assisterId: null, attrs,
    context: { phase: 'LIVE', actorTeamId: actor?.teamId ?? null, targetTeamId: target?.teamId ?? null, actorSide: actor ? match.rounds[0]?.sideByTeamId[actor.teamId] ?? null : null, targetSide: target ? match.rounds[0]?.sideByTeamId[target.teamId] ?? null : null, aliveByTeamId: { team_synthetic_a: 5, team_synthetic_b: 5 }, secondsFromFreezeEnd: (tick - 1100) / 64, bombState: 'NOT_PLANTED', actorEquipmentValue: null, actorMoney: null },
    source: { eventName: kind.toLowerCase(), rowIndex: index }
  };
}

describe('M2 factual analytics', () => {
  it('uses the player’s side each round for multi-kills and preserves known buckets through incomplete rounds', () => {
    const match = syntheticValidMatch();
    const actor = match.teams[0]!.playerIds[0]!;
    const opponents = match.teams[1]!.playerIds;
    const scope = playerRoundScope([{ playerId: actor, countedRoundIds: ['round_1', 'round_7'] }], []);
    match.events = [1, 2, 7].flatMap(round => opponents.slice(0, round === 7 ? 3 : 2).map((id, i) => ({
      ...event(round * 10 + i, 'PLAYER_DEATH', round * 1000 + 200 + i, actor, id, { headshot: false }),
      roundId: 'round_' + round,
    })));
    const project = () => {
      const analytics = computeMatchAnalytics(match, match.provenance.normalizedAt, scope);
      return withPlayerSplits(match, analytics, scope).players.find(row => row.playerId === actor);
    };
    const full = project();
    expect(full?.multiKills).toEqual({ two: 1, three: 1, four: 0, five: 0 });
    expect(full?.multiKillsBySide).toEqual({
      schemaVersion: 'side-multi-kills@1',
      T: { two: 1, three: 0, four: 0, five: 0 }, CT: { two: 0, three: 1, four: 0, five: 0 },
    });
    match.rounds[6]!.unresolvedEventKinds = ['PLAYER_DEATH'];
    const incomplete = project();
    expect(incomplete?.splits?.CT.kills).toBe(3);
    expect(incomplete?.multiKillsBySide).toEqual({
      schemaVersion: 'side-multi-kills@2',
      CT: { two: 0, three: null, four: null, five: null }, T: full!.multiKillsBySide!.T,
    });
  });
  it('keeps only established buckets when a different round is open, including a proven 5+ lower bound', () => {
    const match = syntheticValidMatch();
    const actor = match.teams[0]!.playerIds[0]!;
    const scope = playerRoundScope([{ playerId: actor, countedRoundIds: ['round_1', 'round_2', 'round_7'] }], []);
    match.events = [1, 2, 7].flatMap(round => match.teams[1]!.playerIds.slice(0, round === 7 ? 5 : 2).map((id, i) => ({
      ...event(round * 10 + i, 'PLAYER_DEATH', round * 1000 + 200 + i, actor, id),
      roundId: 'round_' + round,
    })));
    match.rounds[1]!.unresolvedEventKinds = ['PLAYER_DEATH'];
    match.rounds[6]!.unresolvedEventKinds = ['PLAYER_DEATH'];
    const project = () => withPlayerSplits(match, computeMatchAnalytics(match, match.provenance.normalizedAt, scope), scope)
      .players.find(p => p.playerId === actor)!.multiKillsBySide;
    expect(project()).toMatchObject({
      T: { two: 1, three: null, four: null, five: null },
      CT: { two: 0, three: 0, four: 0, five: 1 },
    });
    match.rounds[0]!.unresolvedEventKinds = ['PLAYER_DEATH'];
    expect(project()?.T).toBeNull();
  });
  it('distinguishes an unattributed enemy death from a known external cause in the same round', () => {
    const match = syntheticValidMatch();
    const actor = match.teams[0]!.playerIds[0]!;
    const opponents = match.teams[1]!.playerIds;
    const scope = playerRoundScope([{ playerId: actor, countedRoundIds: ['round_1'] }], []);
    const known = opponents.slice(0, 2).map((id, i) => event(i, 'PLAYER_DEATH', 1200 + i, actor, id));
    const project = (last: MatchEvent) => {
      match.events = [...known, last];
      const analytics = computeMatchAnalytics(match, match.provenance.normalizedAt, scope);
      return withPlayerSplits(match, analytics, scope).players.find(p => p.playerId === actor)!.multiKillsBySide?.T;
    };
    expect(project(event(2, 'PLAYER_DEATH_CONFIRMED_STATE', 1210, null, opponents[2]!))).toBeNull();
    expect(project(event(2, 'PLAYER_DEATH', 1210, null, opponents[2]!, { weapon: 'ak47' }))).toBeNull();
    expect(project(event(2, 'PLAYER_DEATH', 1210, null, opponents[2]!, { weapon: 'world' }))).toMatchObject({ two: 1 });
  });
  it('slices canonical KAST without stored Style, retaining survival, zero and unresolved played rounds', () => {
    const match = syntheticValidMatch();
    const actor = match.teams[0]!.playerIds[0]!;
    const opponent = match.teams[1]!.playerIds[0]!;
    const played = new Map([[actor, new Set(['round_1', 'round_2', 'round_7'])]]);
    const scope = { played, startedAlive: played };
    match.rounds[1]!.unresolvedEventKinds = ['PLAYER_DEATH'];
    match.events = [{ ...event(0, 'PLAYER_DEATH', 7200, opponent, actor), roundId: 'round_7' }];
    const analytics = computeMatchAnalytics(match, match.provenance.normalizedAt, scope);
    const row = withPlayerSplits(match, analytics, scope).players.find(p => p.playerId === actor)!;
    expect(row.splits?.T).toMatchObject({ kastRounds: 1, kastPercent: 50, roundsPlayed: 2, partial: true });
    expect(row.splits?.CT).toMatchObject({ kastRounds: 0, kastPercent: 0, roundsPlayed: 1 });
    expect(row.kastRounds).toBe(1);
  });
  it('slices played rounds by roster side and keeps confirmed damage with partial ADR', () => {
    const match = syntheticValidMatch();
    const actor = match.teams[0]!.playerIds[0]!;
    const victim = match.teams[1]!.playerIds[0]!;
    const scope = playerRoundScope([{ playerId: actor, countedRoundIds: ['round_1', 'round_7', 'round_8'] }], []);
    match.events = [
      event(0, 'PLAYER_HURT', 1200, actor, victim, { rawHealthDamage: 40, healthAfter: 60, weapon: 'hegrenade' }),
      event(1, 'PLAYER_DEATH', 1300, actor, victim, { headshot: true }),
      { ...event(2, 'PLAYER_DEATH', 2200, actor, victim), roundId: 'round_2' },
      { ...event(3, 'PLAYER_HURT', 7200, actor, victim, { rawHealthDamage: 20, healthAfter: 80, weapon: 'hegrenade' }), roundId: 'round_7' },
    ];
    const project = () => {
      const analytics = computeMatchAnalytics(match, match.provenance.normalizedAt, scope);
      return withPlayerSplits(match, analytics, scope).players.find(row => row.playerId === actor)?.splits;
    };
    const full = project();
    expect(full?.T).toMatchObject({ roundsPlayed: 1, kills: 1, headshots: 1, enemyDamage: 40, adr: 40 });
    expect(full?.CT).toMatchObject({ roundsPlayed: 2, kills: 0, enemyDamage: 20, adr: 10 });
    expect(full?.timeline.map(row => row.roundId)).toEqual(['round_1', 'round_7', 'round_8']);
    expect(full?.timeline.at(-1)).toMatchObject({ kills: 1, roundKills: 0, enemyDamage: 60, heDamage: 60, adr: 20 });
    match.rounds[6]!.unresolvedEventKinds = ['PLAYER_HURT'];
    const partial = project();
    expect(partial?.T).toEqual(full?.T);
    expect(partial?.CT).toMatchObject({ enemyDamage: 20, adr: 10, partial: true });
    expect(partial?.timeline.at(-1)).toMatchObject({ enemyDamage: 60, adr: 20, partial: true });
  });
  it('counts a victim-only death without substituting a server kill total for an event', () => {
    const match = syntheticValidMatch();
    const [actor] = match.teams[0]!.playerIds;
    const [victim] = match.teams[1]!.playerIds;
    const round = match.rounds[0]!;
    const observed = { kills: 0, deaths: 0, assists: 0, headshotKills: 0 };
    const counters = { ...observed, damage: null, utilityDamage: null, enemiesFlashed: null };
    const victimOfficial = { ...counters, deaths: 1 };
    const actorOfficial = { ...counters, kills: 1 };
    match.events = [
      event(0, 'PLAYER_DEATH_CONFIRMED_STATE', 1200, null, victim!),
      event(1, 'PLAYER_HURT', 1190, actor!, victim!, { rawHealthDamage: 43, healthAfter: 57 }),
    ];
    match.serverReconciliation = {
      version: 'server-reconciliation@1',
      rounds: [{
        roundId: round.id, ordinal: round.ordinal, beforeTick: round.freezeEndTick! - 1, throughTick: round.endTick,
        players: [
          { playerId: actor!, side: 2, official: actorOfficial, events: observed, afterRecovery: observed },
          { playerId: victim!, side: 3, official: victimOfficial, events: observed, afterRecovery: { ...observed, deaths: 1 } },
        ],
      }],
      totals: [{ playerId: actor!, displayName: null, official: actorOfficial,
        consecutiveRoundIds: match.rounds.map(row => row.id), scope: 'COMPLETE_MATCH' }],
      deaths: [], scenarios: [],
    };
    const analytics = computeMatchAnalytics(match);
    expect(analytics.players.find(player => player.playerId === victim)).toMatchObject({
      deaths: 1, survivedRounds: match.rounds.length - 1, deathsTraded: 0, untradedDeaths: 1, kastRounds: match.rounds.length - 1,
    });
    const attacker = analytics.players.find(player => player.playerId === actor);
    expect(attacker).toMatchObject({ kills: 0, enemyDamage: 43, adr: 43 / match.rounds.length });
    expect(attacker?.facts.some(fact => fact.kind === 'KILL')).toBe(false);
  });

  it('uses the verified HP loss of an existing hit and keeps target-only flash out of attacker metrics', () => {
    const match = syntheticValidMatch();
    match.rounds = match.rounds.slice(0, 1);
    match.unifiedRecovery = { version: 'unified-recovery@1' };
    const actor = match.teams[0]!.playerIds[0]!;
    const victim = match.teams[1]!.playerIds[0]!;
    match.events = [
      { ...event(0, 'PLAYER_HURT', 1200, actor, victim, { rawHealthDamage: 9, healthAfter: 90, weapon: 'hegrenade' }),
        recovery: { version: 'player-state-recovery@1', method: 'ADJACENT_HEALTH_TICKS', beforeTick: 1199, before: 100, after: 90 } },
      { ...event(1, 'PLAYER_FLASH_STATE', 1201, null, victim, { blindDuration: 2 }),
        recovery: { version: 'player-state-recovery@1', method: 'ADJACENT_FLASH_TICKS', beforeTick: 1200, before: 0, after: 2 } },
    ];
    const analytics = computeMatchAnalytics(match);
    expect(analytics.availability.flashes).toBe('UNAVAILABLE');
    expect(analytics.players.find(player => player.playerId === actor)).toMatchObject({
      enemyDamage: 10, grenades: { heEnemyDamage: 10, enemiesFlashed: null },
    });
    expect(match.events[0]!.attrs.rawHealthDamage).toBe(9);
  });

  it('divides independently observed enemy HP by all played rounds and reports the incomplete round separately', () => {
    const match = syntheticValidMatch();
    const [actor, victim] = [match.players[0]!, match.players[5]!];
    const played = match.rounds.slice(0, 2).map(round => round.id);
    match.capture = { version: 'demo-capture@1', listedEventNames: ['player_hurt'], serverCompletedRounds: null };
    match.events = [
      event(0, 'PLAYER_HURT', 1200, actor.id, victim.id, { rawHealthDamage: 37, healthAfter: 63 }),
      event(1, 'PLAYER_HURT', 1201, null, victim.id, { rawHealthDamage: 10, healthAfter: 53 }),
    ];
    const result = computeMatchAnalytics(match, undefined, { played: new Map([[actor.id, new Set(played)]]), startedAlive: new Map() });
    expect(result.players[0]).toMatchObject({ roundsPlayed: 2, enemyDamage: 37, adr: 18.5,
      recovery: { unresolvedAdrRoundIds: [played[0]] } });
  });

  it('uses canonical coverage and counts accepted combat and utility facts even when their source streams failed', () => {
    const match = syntheticValidMatch();
    const [actor] = match.teams[0]!.playerIds;
    const [victim] = match.teams[1]!.playerIds;
    match.rounds = [{ ...match.rounds[0]!, unresolvedEventKinds: ['PLAYER_DEATH', 'SMOKE_DETONATE', 'BOMB_PLANTED'] }];
    match.events = [
      event(0, 'PLAYER_HURT', 1200, actor!, victim!, { rawHealthDamage: 37, healthAfter: 63 }),
      { ...event(1, 'PLAYER_DEATH', 1300, actor!, victim!), reconstruction: 'SERVER_ESTIMATED_ATTACKER', recoveryAccepted: true },
      event(2, 'SMOKE_DETONATE', 1400, actor!, null),
      event(3, 'BOMB_PLANTED', 1500, actor!, null),
    ];
    const time = '2026-10-16T00:00:00.0Z';
    const analytics = computeMatchAnalytics(match, time);
    match.provenance.unreadEventNames = ['player_death', 'player_hurt', 'smokegrenade_detonate', 'bomb_planted'];
    expect(computeMatchAnalytics(match, time)).toEqual(analytics);
    expect(analytics.players.find(player => player.playerId === actor)).toMatchObject({
      kills: 1, deaths: null, assists: null, survivedRounds: null, kastRounds: 1, kastPercent: 100,
      enemyDamage: 37, grenades: { smokesThrown: 1, heThrown: 0 }, bomb: { plants: 1 },
    });
    expect(analytics.players.find(player => player.playerId === victim)).toMatchObject({
      deaths: 1, kastRounds: 0, kastPercent: 0, grenades: { smokesThrown: null, heThrown: 0 },
    });
  });

  it('caps overkill damage and matches one trade death to one later revenge kill', () => {
    const match = syntheticValidMatch();
    const [a1, a2] = match.teams[0]!.playerIds;
    const [b1, b2] = match.teams[1]!.playerIds;
    match.events = [
      event(0, 'PLAYER_HURT', 1200, a1!, b1!, { rawHealthDamage: 90, healthAfter: 10, weapon: 'ak47', friendlyFire: false }),
      event(1, 'PLAYER_HURT', 1210, a1!, b1!, { rawHealthDamage: 40, healthAfter: 0, weapon: 'ak47', friendlyFire: false }),
      event(2, 'PLAYER_DEATH', 1210, a1!, b1!, { friendlyFire: false, suicide: false }),
      event(3, 'PLAYER_DEATH', 1400, b2!, a1!, { friendlyFire: false, suicide: false }),
      event(4, 'PLAYER_DEATH', 1410, a2!, b2!, { friendlyFire: false, suicide: false })
    ];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    const attacker = analytics.players.find((player) => player.playerId === a1)!;
    const firstVictim = analytics.players.find((player) => player.playerId === b1)!;
    const revenge = analytics.players.find((player) => player.playerId === b2)!;
    expect(attacker.enemyDamage).toBe(100);
    expect(firstVictim.deathsTraded).toBe(1);
    expect(revenge.tradeKills).toBe(1);
    expect(analytics.players.reduce((sum, player) => sum + (player.deathsTraded ?? 0), 0)).toBe(2);
  });

  it('does not use a future kill outside the five-second trade window', () => {
    const match = syntheticValidMatch();
    const a1 = match.teams[0]!.playerIds[0]!; const b1 = match.teams[1]!.playerIds[0]!; const b2 = match.teams[1]!.playerIds[1]!;
    match.events = [event(0, 'PLAYER_DEATH', 1200, a1, b1, { friendlyFire: false, suicide: false }), event(1, 'PLAYER_DEATH', 1200 + 64 * 5 + 1, b2, a1, { friendlyFire: false, suicide: false })];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === b1)?.deathsTraded).toBe(0);
  });

  it('includes a revenge kill exactly on the five-second boundary', () => {
    const match = syntheticValidMatch();
    const a1 = match.teams[0]!.playerIds[0]!; const b1 = match.teams[1]!.playerIds[0]!; const b2 = match.teams[1]!.playerIds[1]!;
    match.events = [event(0, 'PLAYER_DEATH', 1200, a1, b1, { friendlyFire: false, suicide: false }), event(1, 'PLAYER_DEATH', 1200 + 64 * 5, b2, a1, { friendlyFire: false, suicide: false })];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === b1)?.deathsTraded).toBe(1);
    expect(analytics.players.find((player) => player.playerId === b2)?.tradeKills).toBe(1);
  });

  it('does not link a one-second revenge kill across round boundaries', () => {
    const match = syntheticValidMatch();
    const a1 = match.teams[0]!.playerIds[0]!;
    const b1 = match.teams[1]!.playerIds[0]!;
    const b2 = match.teams[1]!.playerIds[1]!;
    const original = event(0, 'PLAYER_DEATH', 1_800, a1, b1, { friendlyFire: false, suicide: false });
    const nextRound = event(1, 'PLAYER_DEATH', 1_864, b2, a1, { friendlyFire: false, suicide: false });
    nextRound.roundId = 'round_2';
    match.events = [original, nextRound];

    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === b1)).toMatchObject({
      deathsTraded: 0,
      kastRounds: 12,
    });
    expect(analytics.players.find((player) => player.playerId === b2)?.tradeKills).toBe(0);
  });

  it('assigns one death to only the first of two possible revenge kills', () => {
    const match = syntheticValidMatch();
    const a1 = match.teams[0]!.playerIds[0]!;
    const [b1, b2, b3] = match.teams[1]!.playerIds;
    match.events = [
      event(0, 'PLAYER_DEATH', 1_200, a1, b1!, { friendlyFire: false, suicide: false }),
      event(1, 'PLAYER_DEATH', 1_250, b2!, a1, { friendlyFire: false, suicide: false }),
      event(2, 'PLAYER_DEATH', 1_260, b3!, a1, { friendlyFire: false, suicide: false }),
    ];

    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === b1)?.deathsTraded).toBe(1);
    expect(analytics.players.reduce((sum, player) => sum + (player.tradeKills ?? 0), 0)).toBe(1);
    expect(analytics.players.find((player) => player.playerId === b2)?.tradeKills).toBe(1);
    expect(analytics.players.find((player) => player.playerId === b3)?.tradeKills).toBe(0);
  });

  it('does not classify an unknown player team as enemy or friendly', () => {
    const match = syntheticValidMatch();
    const actorId = match.teams[0]!.playerIds[0]!;
    match.events = [
      event(0, 'PLAYER_DEATH', 1_200, actorId, 'unknown-player', { friendlyFire: false, suicide: false }),
      event(1, 'PLAYER_HURT', 1_210, actorId, 'unknown-player', { rawHealthDamage: 25, healthAfter: 75, weapon: 'hegrenade' }),
      event(2, 'PLAYER_BLIND', 1_220, actorId, 'unknown-player', { blindDuration: 2 }),
    ];

    const player = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z')
      .players.find((candidate) => candidate.playerId === actorId)!;
    expect(player).toMatchObject({ kills: 0, enemyDamage: 0, teamDamage: 0, tradeKills: 0 });
    expect(player.grenades).toMatchObject({
      enemiesFlashed: 0,
      teammatesFlashed: 0,
      heEnemyDamage: 0,
      heTeamDamage: 0,
    });
  });

  it('keeps unsupported parser fields unavailable instead of inventing zeroes', () => {
    const match = syntheticValidMatch();
    match.rounds = match.rounds.map(round => ({ ...round, unresolvedEventKinds: ['PLAYER_HURT', 'PLAYER_BLIND'] }));
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.availability).toEqual({ damage: 'UNAVAILABLE', flashes: 'UNAVAILABLE', economy: 'UNAVAILABLE', aliveContext: 'UNAVAILABLE' });
    expect(analytics.players[0]?.adr).toBeNull();
    expect(analytics.players[0]?.grenades.smokeEffectiveness).toBeNull();
    expect(analytics.players[0]?.economy.money).toBeNull();
  });

  it('classifies team damage and suicide as errors but ordinary deaths as neutral facts', () => {
    const match = syntheticValidMatch();
    const [a1, a2] = match.teams[0]!.playerIds;
    match.events = [event(0, 'PLAYER_HURT', 1200, a1!, a2!, { rawHealthDamage: 20, healthAfter: 80, weapon: 'hegrenade', friendlyFire: true }), event(1, 'PLAYER_DEATH', 1300, a2!, a2!, { friendlyFire: false, suicide: true })];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === a1)?.facts.map((fact) => fact.kind)).toContain('TEAM_DAMAGE');
    expect(analytics.players.find((player) => player.playerId === a2)?.facts).toEqual(expect.arrayContaining([expect.objectContaining({ kind: 'DEATH', category: 'NEUTRAL' }), expect.objectContaining({ kind: 'SUICIDE', category: 'ERROR' })]));
  });

  it('uses parser row order for simultaneous events and never trades backwards in time', () => {
    const match = syntheticValidMatch();
    const a1 = match.teams[0]!.playerIds[0]!; const b1 = match.teams[1]!.playerIds[0]!; const b2 = match.teams[1]!.playerIds[1]!;
    match.events = [event(1, 'PLAYER_DEATH', 1200, a1, b1, { friendlyFire: false, suicide: false }), event(0, 'PLAYER_DEATH', 1200, b2, a1, { friendlyFire: false, suicide: false })];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === b1)?.deathsTraded).toBe(0);
    expect(analytics.players.find((player) => player.playerId === b2)?.tradeKills).toBe(0);
  });

  it('counts team kills and world deaths without crediting an enemy kill', () => {
    const match = syntheticValidMatch(); const [a1, a2] = match.teams[0]!.playerIds; const b1 = match.teams[1]!.playerIds[0]!;
    match.events = [event(0, 'PLAYER_DEATH', 1200, a1!, a2!, { friendlyFire: true, suicide: false }), event(1, 'PLAYER_DEATH', 1300, null, b1, { friendlyFire: false, suicide: false, weapon: 'world' })];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.find((player) => player.playerId === a1)?.teamKills).toBe(1);
    expect(analytics.players.reduce((sum, player) => sum + (player.kills ?? 0), 0)).toBe(0);
    expect(analytics.players.reduce((sum, player) => sum + (player.deaths ?? 0), 0)).toBe(2);
  });

  it('detects a won 1v5 clutch and an exact five-kill round without double counting', () => {
    const match = syntheticValidMatch(); const a = match.teams[0]!.playerIds; const b = match.teams[1]!.playerIds;
    match.events = [
      ...a.slice(1).map((target, index) => event(index, 'PLAYER_DEATH', 1200 + index, b[0]!, target, { friendlyFire: false, suicide: false })),
      ...b.map((target, index) => event(10 + index, 'PLAYER_DEATH', 1300 + index, a[0]!, target, { friendlyFire: false, suicide: false }))
    ];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z'); const survivor = analytics.players.find((player) => player.playerId === a[0])!;
    expect(survivor.clutches).toEqual({ '1v5': 1 });
    expect(survivor.multiKills.five).toBe(1);
    expect(survivor.kills).toBe(5);
    expect(survivor.kastRounds).toBe(13);
  });

  it('aggregates flash assists, blind time, utility damage and freeze equipment exactly once', () => {
    const match = syntheticValidMatch(); const [a1, a2] = match.teams[0]!.playerIds; const [b1] = match.teams[1]!.playerIds;
    const flashDeath = event(2, 'PLAYER_DEATH', 1300, a2!, b1!, { friendlyFire: false, suicide: false, assistedFlash: true }); flashDeath.assisterId = a1!;
    match.events = [
      event(0, 'PLAYER_BLIND', 1200, a1!, b1!, { blindDuration: 2.5 }), event(1, 'PLAYER_BLIND', 1210, a1!, a2!, { blindDuration: 1.25 }), flashDeath,
      event(3, 'PLAYER_HURT', 1220, a1!, b1!, { rawHealthDamage: 30, healthAfter: 70, weapon: 'hegrenade' }),
      event(4, 'PLAYER_HURT', 1230, a1!, a2!, { rawHealthDamage: 10, healthAfter: 90, weapon: 'inferno' }),
      event(5, 'ECONOMY_SNAPSHOT', 1100, a1!, null, { equipmentValue: 4200, money: null, inventory: ['ak47'] })
    ];
    const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z'); const player = analytics.players.find((item) => item.playerId === a1)!;
    expect(player.assists).toBe(1);
    expect(player.facts.filter((fact) => fact.kind === 'FLASH_ASSIST')).toHaveLength(1);
    expect(player.grenades.enemyBlindSeconds).toBe(2.5); expect(player.grenades.teamBlindSeconds).toBe(1.25);
    expect(player.grenades.heEnemyDamage).toBe(30); expect(player.grenades.infernoTeamDamage).toBe(10);
    expect(player.economy.freezeEquipmentValueTotal).toBe(4200); expect(player.economy.freezeRoundsObserved).toBe(1); expect(player.economy.money).toBeNull();
  });

  it('excludes explicitly pre-freeze and post-round deaths from every live metric', () => {
    const match = syntheticValidMatch(); const a1 = match.teams[0]!.playerIds[0]!; const b1 = match.teams[1]!.playerIds[0]!;
    const before = event(0, 'PLAYER_DEATH_NONLIVE', 1050, a1, b1, { friendlyFire: false, suicide: false }); before.context = { ...before.context!, phase: 'PRE_FREEZE' };
    const after = event(1, 'PLAYER_DEATH_NONLIVE', 1950, a1, b1, { friendlyFire: false, suicide: false }); after.context = { ...after.context!, phase: 'POST_ROUND' };
    match.events = [before, after]; const analytics = computeMatchAnalytics(match, '2026-10-16T00:00:00.000Z');
    expect(analytics.players.reduce((sum, player) => sum + (player.kills ?? 0) + (player.deaths ?? 0) + (player.assists ?? 0), 0)).toBe(0);
    expect(analytics.players.reduce((sum, player) => sum + player.facts.length, 0)).toBe(0);
  });
});

it('keeps 130 played rounds, including interrupted participation, and isolates one incompatible historical field', () => {
  const match = syntheticValidMatch();
  const actor = match.players[0]!.id;
  match.rounds = Array.from({ length: 130 }, (_, i) => ({
    ...match.rounds[i % 12]!, id: 'round_' + (i + 1), ordinal: i + 1,
  }));
  match.events = [];
  const scope = playerRoundScope([{ playerId: actor, countedRoundIds: match.rounds.slice(1).map(r => r.id) }], [{
    roundId: 'round_1', boundaryComplete: true, players: [{
      playerId: actor, counted: false, classification: 'INTERRUPTED_PARTIAL_ROUND', startObserved: true, startAlive: true,
    }],
  }]);
  const m2 = computeMatchAnalytics(match, match.provenance.normalizedAt, scope);
  const player = m2.players.find(row => row.playerId === actor)!;
  player.grenades.heEnemyDamage = 10;
  const splits = withPlayerSplits(match, m2, scope).players.find(row => row.playerId === actor)!.splits!;
  const one = playerRoundScope([{ playerId: actor, countedRoundIds: ['round_130'] }], []);
  const single = computeMatchAnalytics(match, match.provenance.normalizedAt, one);
  expect(withPlayerSplits(match, single, one).players.find(row => row.playerId === actor)?.splits?.timeline)
    .toMatchObject([{ roundId: 'round_130', roundsPlayed: 1 }]);
  expect(splits.timeline).toHaveLength(130);
  expect(splits.timeline.at(-1)).toMatchObject({ kills: 0, adr: 0, heDamage: null, partial: true });
  expect(splits.CT.roundsPlayed + splits.T.roundsPlayed).toBe(130);
});
