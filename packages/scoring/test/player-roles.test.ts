import { expect, it } from 'vitest';
import { syntheticValidMatch } from '@who-ruined/testkit';
import { adaptivePlayerStyleSchema, playerStyleReportSchema, type MatchEvent, type PlayerStyleReport } from '@who-ruined/contracts';
import { playerRoundScope, prepareMatchStatistics } from '@who-ruined/features';
import { preparePlayerStyleProjection } from '../src/player-style/projection.js';
import { buildAdaptivePlayerStyles } from '../src/player-style/adaptive-radar.js';
import { observeReplayWeapons, type PlayerStyleReplayWeapon } from '../src/player-style/replay-weapon.js';
import { profileStyleSample } from '../src/player-style/profile-style.js';
import { prepareRoleSpace } from '../src/player-style/role-space.js';

function setup() {
  const match = syntheticValidMatch();
  const ids = match.players.map(row => row.id);
  const event = (index: number, kind: string, tick: number, actor: number, target: number, attrs: MatchEvent['attrs'] = {}) => {
    const round = match.rounds[index]!;
    match.events.push({
      id: 'action-' + match.events.length, roundId: round.id, kind, actorId: ids[actor]!, targetId: ids[target] ?? null,
      tick: round.freezeEndTick! + tick, attrs, assisterId: null, source: { rowIndex: match.events.length, eventName: kind },
      context: { phase: 'LIVE', actorTeamId: null, targetTeamId: null, actorSide: null, targetSide: null, aliveByTeamId: null,
        secondsFromFreezeEnd: null, bombState: null, actorEquipmentValue: null, actorMoney: null },
    });
  };
  function projection(replayWeapons?: PlayerStyleReplayWeapon) {
    const scope = playerRoundScope(ids.map(playerId => ({ playerId, countedRoundIds: match.rounds.map(r => r.id) })), []);
    return preparePlayerStyleProjection({ match, ...(replayWeapons && { replayWeapons }) }, prepareMatchStatistics(match, scope));
  }
  function opening(r: number, dies: boolean) {
    const gun = { weapon: 'ak47' };
    event(r, 'PLAYER_HURT', 10, dies ? 5 : 0, dies ? 0 : 5, gun);
    event(r, 'PLAYER_DEATH', 10, dies ? 5 : 0, dies ? 0 : 5, gun);
    event(r, 'WEAPON_FIRE', 40, 1, -1, gun);
    event(r, 'PLAYER_HURT', 41, 1, dies ? 5 : 6, gun);
  }
  function support(r: number) {
    event(r, 'PLAYER_BLIND', 1, 0, 5, { blindDuration: 2 });
    event(r, 'PLAYER_HURT', 50, 1, 5, { weapon: 'ak47' });
  }
  function tracks(rounds: number[], x: (sample: number) => number, height = 0,
    otherX: (player: number, sample: number) => number = j => j * 10, weapon = 'awp') {
    const result = new Map<string, NonNullable<ReturnType<PlayerStyleReplayWeapon['get']>>>();
    const space = prepareRoleSpace(match);
    for (const index of rounds) {
      const round = match.rounds[index]!;
      const ticks = Array.from({ length: 49 }, (_,i) => round.freezeEndTick! + i * 16);
      const data = observeReplayWeapons(match, { ...match, sampleRateHz: 4, rounds: [{ ...round, sampleCount: ticks.length,
        eventCount: 0, coverage: 'COMPLETE' }] }, {
        replay: { schemaVersion: 'm4.7-replay-round@1', round, tickRate: 64, sampleRateHz: 4, coverage: 'COMPLETE',
          binding: { matchId: match.matchId, fileSha256: match.fileSha256, parserVersion: 'test', normalizerVersion: 'test' },
          frames: ticks.map((tick,i) => ({ tick, states: ids.map((_,j) => [j, j ? otherX(j,i) : x(i), 0, j ? 0 : height, 0, 0, true]) })),
          events: [], warnings: [] },
        visuals: { flights: [], effects: [], loadouts: ticks.map(tick => [tick, 0, null, null, weapon]) },
      }, space);
      for (const [id, observations] of data) result.set(id, [...result.get(id) ?? [], ...observations]);
    }
    return result;
  }
  return { match, event, projection, opening, support, tracks, ids };
}
function names(report: PlayerStyleReport) {
  const roles = playerStyleReportSchema.parse(report).players[0]!.roles!;
  return roles.primary ? [roles.primary,...roles.additional].map(row => row.role) : [];
}

it.each([true,false])('tracks entry and second entry independently of winning the opening (%s)', dies => {
  const { opening, projection, ids, tracks } = setup();
  opening(0,dies);
  opening(1,dies);
  const project = projection(dies ? undefined : tracks([0,1], () => 0));
  expect(names(project('T', ids[0]))).toEqual(['Entry Fragger']);
  expect(names(project('T', ids[1]))).toEqual(['Second Entry']);
  expect(names(project('CT', ids[0]))).toEqual([]);
});

it('does not combine unrelated opening fights or count a grenade toss as follow-up fire', () => {
  const { event, projection, ids } = setup();
  for (const r of [0,1]) {
    event(r,'PLAYER_HURT',10,0,5,{weapon:'ak47'});
    event(r,'WEAPON_FIRE',40,1,-1,{weapon:'ak47'});
    event(r,'PLAYER_HURT',41,1,6,{weapon:'ak47'});
  }
  expect(names(projection()('T',ids[0]))).toEqual([]);
  for (const r of [2,3]) {
    event(r,'PLAYER_HURT',10,0,5,{weapon:'ak47'});
    event(r,'WEAPON_FIRE',40,1,-1,{weapon:'flashbang'});
    event(r,'PLAYER_HURT',41,5,1,{weapon:'ak47'});
  }
  const next = projection()('T',ids[1]).players[0]!;
  expect(next.roles?.primary).toBeNull();
});

it('separates sides, changes of function, equipment and unknown sides', () => {
  const { match, event, projection, opening, support, tracks, ids } = setup();
  opening(0,true);
  opening(1,true);
  for (const r of [6,7]) {
    support(r);
    event(r,'WEAPON_FIRE',70,0,-1,{ weapon: 'awp' });
  }
  const sources = tracks([6,7], () => 0);
  const project = projection(sources);
  expect(names(project('T',ids[0]))).toEqual(['Entry Fragger']);
  expect(names(project('CT',ids[0]))).toEqual(['Support','AWPer']);
  expect(names(project('MATCH',ids[0])).sort()).toEqual(['AWPer','Entry Fragger','Flex','Support']);
  match.rounds[1]!.sideByTeamId = {};
  expect(names(projection(sources)('T',ids[0]))).toEqual([]);
  expect(names(projection(sources)('MATCH',ids[0]))).not.toContain('Entry Fragger');
});

it('uses the same measured neighbourhood for holds, respects altitude and separates response rotations', () => {
  const { event, projection, support, tracks, ids } = setup();
  for (const r of [0,1]) event(r,'BOMB_PLANTED',700,1,-1,{site:String(r), plantedX:r*1100, plantedY:0, plantedZ:0});
  for (const r of [6,7]) support(r);
  const project = (x: (i:number) => number, z = 0) => projection(tracks([6,7],x,z))('CT',ids[0]);
  const hold = project(() => 0);
  expect(names(hold)).toContain('Anchor');
  const reports = projection(tracks([6,7], () => 0));
  const all = reports('MATCH', ids[0]).players[0]!;
  const T = reports('T', ids[0]).players[0]!.exposure.verifiedRounds;
  const CT = hold.players[0]!.exposure.verifiedRounds;
  expect(all.exposure.verifiedRounds).toBeGreaterThan(CT!);
  expect(profileStyleSample(all, 'MATCH', { T, CT }).roles.Anchor)
    .toMatchObject({ observed: 2, expected: CT, episodes: 2 });
  expect(names(hold)).not.toContain('Rotator');
  expect(names(project(() => 0,250))).not.toContain('Anchor');
  const moved = project(i => Math.max(0, Math.min(1100, (i - 10) * 55)));
  expect(names(moved)).toContain('Rotator');
  expect(names(moved)).not.toContain('Anchor');
  expect(names(projection()('CT',ids[0]))).toEqual(['Support']);
  expect(hold.players[0]!.measurements.find(m => m.metricId === 'position.site.arrival.rank')?.rawValue).toBe(3);
});

it('binds a rotation to a prior allied loss, never to the loss alone', () => {
  const { event, projection, tracks, ids } = setup();
  for (const r of [0,1]) event(r,'BOMB_PLANTED',700,1,-1,{site:String(r), plantedX:r*1100, plantedY:0, plantedZ:0});
  const move = (i: number) => i <= 10 ? 0 : 1100;
  const roles = (x: typeof move) => names(projection(tracks([6,7],x))('CT',ids[0]));
  expect(roles(move)).not.toContain('Rotator');
  for (const r of [6,7]) event(r,'PLAYER_DEATH',80,5,1);
  expect(roles(move)).toContain('Rotator');
  expect(roles(() => 0)).not.toContain('Rotator');
});

it('requires sustained repeated separation followed by rejoining a group after contact', () => {
  const { event, projection, tracks, ids } = setup();
  for (const r of [0,1]) event(r,'PLAYER_HURT',64,1,5,{weapon:'ak47'});
  const route = (i: number) => Math.min(950, Math.max(0, (40-i)*60));
  expect(names(projection(tracks([0,1],route))('T',ids[0]))).toContain('Lurker');
  expect(names(projection(tracks([0],route))('T',ids[0]))).toEqual([]);
  expect(names(projection(tracks([0,1],i => i < 2 ? 950 : 0))('T',ids[0]))).toEqual([]);
});

it('reuses compatible historical measurements with no score, award, geometry or radar inputs', () => {
  const { support, projection, ids } = setup();
  support(0);
  support(1);
  const report = projection()('MATCH',ids[0]);
  const player = report.players[0]!;
  const expected = player.roles;
  delete player.roles;
  delete player.roleRoundIds;
  player.measurements = player.measurements.filter(m => !['EVP','H3_RATING','FIXED_RADAR'].includes(m.source));
  const result = () => buildAdaptivePlayerStyles(report, { compare: () => null }, new Map())[0]!;
  expect(adaptivePlayerStyleSchema.parse(result()).roles).toEqual(expected);
  expect(result().axes).toEqual([]);
  expect(result()).toEqual(result());
  expect(player.roles).toBeUndefined();
  player.measurements = [];
  expect(result().roles).toMatchObject({ availability: 'INSUFFICIENT_DATA', primary: null, additional: [] });
});

it('supports old weapon measurements without new markers and ignores performance and role hints', () => {
  const { projection, ids, tracks } = setup();
  const report = projection(tracks([0,1], () => 0))('T',ids[0]);
  const player = report.players[0]!;
  delete player.roles;
  delete player.roleRoundIds;
  player.measurements = player.measurements.filter(row => row.metricId.startsWith('weapon.active.'));
  const template = player.measurements[0]!;
  player.measurements.push({ ...template, source: 'H3_SEED', formulaVersion: '2', unit: 'PERCENT',
    metricId: 'weapon.freeze.share.awp', numerator: 2, denominator: 2, rawValue: 100 });
  const prior = buildAdaptivePlayerStyles(report)[0]!.roles;
  expect(prior?.primary?.role).toBe('AWPer');
  for (const id of ['rating.h3','rating.h3.family.combat','evp.strength','open.duel.winrate','kills.m2']) {
    player.measurements.push({ ...template, metricId: id, rawValue: 10000 });
  }
  const hints = new Map([[ids[0]!, new Set(['open.duel.winrate'])]]);
  expect(buildAdaptivePlayerStyles(report, undefined, hints)[0]!.roles).toEqual(prior);
  player.measurements.find(row => row.metricId === 'weapon.freeze.share.awp')!.formulaVersion = '1';
  expect(buildAdaptivePlayerStyles(report)[0]!.roles?.primary).toBeNull();
});

it('does not infer Support from many flashes alone or force roles from isolated evidence', () => {
  const { event, projection, ids, opening } = setup();
  opening(0,true);
  for (let r = 0; r < 5; r++) event(r,'FLASH_DETONATE',100,0,-1);
  expect(names(projection()('T',ids[0]))).toEqual([]);
});

it('requires a common area when the follow-up duel has a new opponent', () => {
  const { opening, projection, ids, tracks } = setup();
  for (const r of [0,1]) opening(r,false);
  const check = (samples?: PlayerStyleReplayWeapon) => {
    const read = projection(samples);
    return [names(read('T',ids[0])), names(read('T',ids[1]))];
  };
  expect(check()).toEqual([[],[]]);
  expect(check(tracks([0,1], () => 1200))).toEqual([[],[]]);
  expect(check(tracks([0,1], () => 0,200))).toEqual([[],[]]);
  expect(check(tracks([0,1], () => 0,0,(j,i) => j === 1 && i > 0 ? 1400 : j * 10))).toEqual([[],[]]);
  expect(check(tracks([0,1], () => 0,0,j => j === 6 ? 1500 : j * 10))).toEqual([[],[]]);
  expect(check(tracks([0,1], () => 0))).toEqual([['Entry Fragger'],['Second Entry']]);
});

it.each([['awp','AWPer'],['ak47','Rifler']] as const)('counts late tactical, %s and Flex observations beyond the diagnostic cap', (weapon, role) => {
  const { match, event, support, opening, tracks, ids, projection } = setup();
  const first = match.rounds[0]!;
  match.rounds = Array.from({length: 70}, (_,i) => ({
    ...first, id: 'played_' + String(i).padStart(3,'0'), ordinal: i + 1,
  }));
  match.events = [];
  const all = match.rounds.map((_,i) => i);
  for (const i of all) {
    if (i < 68) support(i);
    if (i >= 66) opening(i,true);
    if (i >= 68) event(i,'WEAPON_FIRE',70,0,-1,{weapon});
  }
  const report = playerStyleReportSchema.parse(projection(tracks(all, () => 0, 0, undefined, weapon))('T',ids[0]));
  const player = report.players[0]!;
  expect(player.measurements.find(m => m.metricId === 'role.support')!.evidence.roundIds).toHaveLength(64);
  const expected = player.roles!;
  const assignments = [expected.primary!, ...expected.additional];
  const rounds = (role: string) => assignments.find(a => a.role === role)?.rounds;
  expect(rounds('Support')).toHaveLength(68);
  expect(rounds('Entry Fragger')).toHaveLength(4);
  expect(rounds('Flex')).toHaveLength(70);
  const projected = profileStyleSample(player, 'T');
  expect(projected.roles.Flex?.episodes).toBe(70);
  expect(projected.roles.Support?.episodes).toBe(68);
  expect(projected.roles[role]?.episodes).toBe(2);
  expect(rounds(role)).toEqual(['played_068','played_069']);
  expect(assignments.find(a => a.role === role)?.strength).toBe(2/70);
  expect(assignments.find(a => a.role === 'Support')?.strength).toBe(68/70);
  expect(assignments.find(a => a.role === 'Flex')?.strength).toBe(1);
  delete player.roles;
  for (const row of player.measurements) row.evidence = {kind:'NONE',eventIds:[],roundIds:[],truncated:true};
  expect(buildAdaptivePlayerStyles(report)[0]!.roles).toEqual(expected);
  delete player.roleRoundIds;
  expect(buildAdaptivePlayerStyles(report)[0]!.roles?.primary).toBeNull();
  // Even an old report can establish every active round when the positive
  // count equals full coverage. Never use a partial diagnostic prefix.
  const key = weapon === 'awp' ? 'awp' : 'rifle';
  const active = player.measurements.find(row => row.metricId === 'weapon.active.rounds.' + key)!;
  const freeze = player.measurements.find(row => row.metricId === 'weapon.freeze.share.' + key)!;
  Object.assign(freeze, {availability:'AVAILABLE', reason:null, rawValue:100, numerator:70, denominator:70});
  const old = () => buildAdaptivePlayerStyles(report)[0]!.roles?.primary;
  expect(old()?.role).toBe(role);
  expect(old()?.rounds).toHaveLength(70);
  active.rawValue = active.numerator = 69;
  active.evidence = {kind:'ROUNDS', roundIds:match.rounds.slice(0,64).map(r => r.id), eventIds:[], truncated:true};
  expect(old()).toBeNull();
});

it('does not count observed equipment as positive fire with zero shots of that class', () => {
  const { projection, ids, tracks, event } = setup();
  for (const i of [0,1]) event(i,'WEAPON_FIRE',70,0,-1,{weapon:'glock'});
  const report = projection(tracks([0,1], () => 0))('T',ids[0]);
  const player = report.players[0]!;
  expect(player.roleRoundIds?.['weapon.active.rounds.awp']).toHaveLength(2);
  expect(player.roleRoundIds?.['role.shots.awp']).toEqual([]);
  expect(player.roles?.primary).toBeNull();
});

it('publishes the same bound episodes with or without saved roles and skips incompatible or missing signals', () => {
  const { opening, projection, ids } = setup();
  opening(0,true);
  opening(1,true);
  const player = projection()('T', ids[0]).players[0]!;
  const source = profileStyleSample(player, 'T');
  expect(source.roles['Entry Fragger']?.episodes).toEqual(2);
  expect(source.roles.Anchor).toBeUndefined();
  expect(source.roles.AWPer).toBeUndefined();
  expect(source.traits['open.contact.participation']?.numerator).toBe(2);
  expect(source.traits['position.site.dwell']).toBeUndefined();
  delete player.roles;
  expect(profileStyleSample(player, 'T')).toEqual(source);
  player.measurements.find(r => r.metricId === 'open.contact.participation')!.formulaVersion = '1';
  const legacy = profileStyleSample(player, 'T');
  expect(legacy.roles['Entry Fragger']).toBeUndefined();
  expect(legacy.traits['open.contact.participation']).toBeUndefined();
});

// Controlled coverage sets over real registry definitions, independent of positive evidence IDs.
function observedPlayer(scope: 'T' | 'CT') {
  const { projection, ids } = setup();
  const player = projection()(scope, ids[0]).players[0]!;
  delete player.roles;
  const rounds = Array.from({ length: player.exposure.verifiedRounds! }, (_,i) => 'round-' + i);
  const observe = (id: string, covered = rounds) => {
    const row = player.measurements.find(r => r.metricId === id)!;
    Object.assign(row, { rawValue: 0, numerator: 0, availability: 'AVAILABLE', reason: null,
      coverage: { unit: 'ROUNDS', expected: rounds.length, observed: covered.length, roundIds: covered } });
    return row;
  };
  return { observe, rounds, roles: () => profileStyleSample(player, scope).roles };
}

it('requires a common round set for negative roles, including weapon corroboration', () => {
  const { observe, rounds, roles } = observedPlayer('T');
  const unrelated = rounds.map(id => 'other-' + id);
  observe('role.entry');
  observe('open.contact.participation', unrelated);
  expect(roles()['Entry Fragger']).toBeUndefined();
  observe('open.contact.participation', rounds.slice(1));
  expect(roles()['Entry Fragger']).toBeUndefined();
  observe('open.contact.participation');
  expect(roles()['Entry Fragger']?.episodes).toBe(0);
  observe('role.entry').availability = 'PARTIAL';
  expect(roles()['Entry Fragger']).toBeUndefined();

  observe('weapon.active.rounds.awp');
  const share = observe('weapon.active.share.awp');
  share.coverage = { unit: 'OPPORTUNITIES', observed: 30, expected: 30, roundIds: null };
  observe('role.shots.awp', unrelated);
  expect(roles().AWPer).toBeUndefined();
  observe('role.shots.awp');
  expect(roles().AWPer?.episodes).toBe(0);
  share.availability = 'PARTIAL';
  expect(roles().AWPer).toBeUndefined();
});

it('does not rule out Flex from two measured functions when the remaining function is unknown', () => {
  const { observe, roles, rounds } = observedPlayer('CT');
  for (const id of ['role.support','role.flash.cover','role.hold','position.site.dwell']) observe(id);
  expect(roles().Support?.episodes).toBe(0);
  expect(roles().Anchor?.episodes).toBe(0);
  expect(roles().Flex).toBeUndefined();
  observe('role.rotation.response');
  observe('position.rotation.observed', rounds.map(id => id + '-other'));
  expect(roles().Flex).toBeUndefined();
  observe('position.rotation.observed');
  expect(roles().Flex).toEqual({ episodes: 0, observed: rounds.length, expected: rounds.length });
});
