import { describe, expect, it } from 'vitest';
import { bombAt, bombClock, bombHistory, observedFuseTicks } from './bomb-history.js';
import type { MatchData, MatchEvent, ReplayRadarCalibration, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { activeTacticalEvents, roundTacticalEvents, tacticalAppearance, tacticalMarks } from './tactical-events.js';
import { flightTrailAt, projectGrenadeVisuals, replayPlayerEvidence } from './visual-evidence.js';
import { inventoryBombCarrier, replayEquipmentItems } from './equipment-icons.js';
import { placeEquipmentChip, type ChipBounds } from './draw-replay-visuals.js';

const replay: ReplayRoundArtifact = {
  schemaVersion: 'm4.7-replay-round@1',
  binding: { matchId: 'synthetic', fileSha256: 'a'.repeat(64), parserVersion: 'synthetic', normalizerVersion: 'synthetic' },
  round: { id: 'synthetic-round', ordinal: 1, startTick: 100, freezeEndTick: 200, endTick: 700 },
  tickRate: 64, sampleRateHz: 4, coverage: 'COMPLETE', frames: [], events: [], warnings: [],
};

function event(id: string, fields: Partial<MatchEvent> = {}): MatchEvent {
  return {
    id, kind: 'HE_DETONATE', roundId: replay.round.id, tick: 260, actorId: null, targetId: null, assisterId: null,
    attrs: { x: 512, y: 512, z: 5 },
    context: {
      phase: 'LIVE', actorTeamId: null, targetTeamId: null, actorSide: null, targetSide: null, aliveByTeamId: null,
      secondsFromFreezeEnd: null, bombState: null, actorEquipmentValue: null, actorMoney: null,
    },
    source: { eventName: 'synthetic', rowIndex: 1 }, ...fields,
  };
}

describe('C4 replay timer', () => {
  const plant = event('p', { kind: 'BOMB_PLANTED', tick: 200 });
  const explosion = event('e', { kind: 'BOMB_EXPLODED', tick: 520 });
  const defuse = event('d', { kind: 'BOMB_DEFUSED', tick: 480 });

  it('uses the recorded deadline through defuse attempts, pauses and backward seeks', () => {
    const history = bombHistory([plant, event('b', { kind: 'BOMB_BEGIN_DEFUSE', tick: 260 }),
      event('a', { kind: 'BOMB_ABORT_DEFUSE', tick: 350 }), explosion], []);
    const at = (tick: number) => bombClock(bombAt(history, tick), tick, 64, 800);
    expect(at(199)).toBeNull();
    expect(at(200)).toEqual({ kind: 'recorded', seconds: 5 });
    expect(at(264)).toEqual({ kind: 'recorded', seconds: 4 });
    expect(at(519)).toEqual({ kind: 'recorded', seconds: 1 });
    expect(at(520)).toBeNull();
    expect(at(264)).toEqual({ kind: 'recorded', seconds: 4 });
  });

  it('labels an estimate, stops on defuse and uses elapsed time without a reliable interval', () => {
    const fuse = observedFuseTicks(match([plant, explosion]));
    expect(fuse).toBe(320);
    const history = bombHistory([plant, defuse], []);
    expect(bombClock(bombAt(history, 328), 328, 64, fuse)).toEqual({ kind: 'estimated', seconds: 3 });
    expect(bombClock(bombAt(history, 480), 480, 64, fuse)).toBeNull();
    expect(bombClock(bombAt(history, 328), 328, 64, null)).toEqual({ kind: 'elapsed', seconds: 2 });
    expect(bombClock(bombAt(history, 328), 328, 0, fuse)).toBeNull();
    expect(observedFuseTicks(match([plant, defuse]))).toBeNull();
    expect(observedFuseTicks(match([plant, { ...explosion, tick: 999 }]))).toBeNull();
    const conflict = bombHistory([plant, explosion, defuse], []);
    expect(bombClock(bombAt(conflict, 260), 260, 64, fuse)).toBeNull();
    const mixed = match([plant, explosion, { ...plant, roundId: 'other' }, { ...explosion, tick: 521, roundId: 'other' }]);
    mixed.rounds.push({ ...mixed.rounds[0]!, id: 'other' });
    expect(observedFuseTicks(mixed)).toBeNull();
  });
});

function match(events: MatchEvent[]): MatchData {
  return {
    schemaVersion: '1', matchId: replay.binding.matchId, fileSha256: replay.binding.fileSha256,
    map: 'de_vertigo', tickRate: replay.tickRate, teams: [], players: [], quality: 'VALID', qualityIssues: [],
    provenance: { parser: 'synthetic', parserVersion: 'synthetic', normalizedAt: '2026-01-01T00:00:00.000Z' },
    rounds: [{ ...replay.round, winnerTeamId: null, winnerSide: null, sideByTeamId: {}, scoreBefore: {}, scoreAfter: {}, isValid: true, issues: [] }],
    events,
  };
}

const upper = { id: 'default', minZ: 0, maxZ: 200, imageUrl: '/synthetic.png' };
const lower = { ...upper, id: 'lower', minZ: -200, maxZ: 0 };
const calibration: ReplayRadarCalibration = {
  id: 'synthetic', map: 'de_vertigo', imageWidth: 1024, imageHeight: 1024, posX: 0, posY: 1024,
  scale: 1, rotate: 0, source: 'VALVE_OVERVIEW_METADATA', sourceVersion: 'synthetic',
  imageUrl: upper.imageUrl, layers: [upper, lower],
};

describe('synthetic tactical replay events', () => {
  it.each(Object.keys(tacticalAppearance))('shows %s only after its tick and supports backward and repeated seek', kind => {
    const events = roundTacticalEvents(match([event(kind, { kind })]), replay);
    expect(activeTacticalEvents(events, 259.99, 64)).toEqual([]);
    expect(activeTacticalEvents(events, 260, 64)).toMatchObject([{ id: kind, tick: 260 }]);
    expect(activeTacticalEvents(events, 260, 64)).toEqual(events);
    expect(activeTacticalEvents(events, 340, 64)).toEqual([]);
    expect(activeTacticalEvents(events, 259, 64)).toEqual([]);
    expect(activeTacticalEvents(events, 260, 64)).toEqual(events);
  });

  it('binds the report, phase and tick to this replay round and filters out non-tactical events and duplicate IDs', () => {
    const source = match([
      event('late', { tick: 520 }),
      event('first'), event('first'),
      event('other-round', { roundId: 'other-round' }),
      event('freeze-time', { tick: 150 }),
      event('after-end', { tick: 701 }),
      event('post-round', { context: { ...event('base').context!, phase: 'POST_ROUND' } }),
      event('excluded', { attrs: { excludedFromLiveFeatures: true } }),
      event('kill', { kind: 'PLAYER_DEATH' }),
      event('plant', { kind: 'BOMB_PLANTED' }),
    ]);
    expect(roundTacticalEvents(source, replay).map(e => e.id)).toEqual(['first', 'post-round', 'excluded', 'late']);
    expect(roundTacticalEvents(undefined, replay)).toEqual([]);
    expect(roundTacticalEvents({ ...source, matchId: 'other' }, replay)).toEqual([]);
    expect(roundTacticalEvents({ ...source, fileSha256: 'b'.repeat(64) }, replay)).toEqual([]);
    expect(roundTacticalEvents({ ...source, tickRate: 128 }, replay)).toEqual([]);
    expect(roundTacticalEvents({ ...source, unifiedRecovery: { version: 'unified-recovery@1', replayRevision: 'b'.repeat(64) } }, replay)).toEqual([]);
    expect(roundTacticalEvents(source, { ...replay, round: { ...replay.round, endTick: 701 } })).toEqual([]);
  });

  it('keeps missing or invalid coordinates as text facts and projects only onto a verified floor', () => {
    const events = roundTacticalEvents(match([
      event('upper'),
      event('missing-height', { attrs: { x: 512, y: 512 } }),
      event('off-map', { attrs: { x: 4000, y: 512, z: 5 } }),
      event('bad-coordinate', { attrs: { x: '512', y: Infinity, z: 5 } }),
      event('bomb', { kind: 'BOMB_EXPLODED', attrs: {} }),
    ]), replay);
    expect(events).toHaveLength(5);
    expect(events[3]?.position).toBeNull();
    expect(events[4]?.position).toBeNull();
    expect(tacticalMarks(events, calibration, lower)).toEqual([]);
    expect(tacticalMarks(events, calibration, upper)).toEqual([{ kind: 'HE_DETONATE', point: { x: 0.5, y: 0.5 }, tick: 260 }]);
    expect(tacticalMarks(events, { ...calibration, layers: [upper] }, upper)).toHaveLength(2);
  });

  it('seeks without looking ahead and preserves unknown HP, confirmed zero and exact flash duration', () => {
    const players = [{ id: 'p1', displayName: 'Synthetic player', teamId: 'roster-one' }];
    const evidence = replayPlayerEvidence(match([
      event('hit', { tick: 265, kind: 'PLAYER_HURT', targetId: 'p1', attrs: { healthAfter: 50 } }),
      event('flash', { tick: 265, kind: 'PLAYER_BLIND', targetId: 'p1', attrs: { blindDuration: 2 } }),
      event('other-player', { tick: 266, kind: 'PLAYER_BLIND', targetId: 'p2', attrs: { blindDuration: 7 } }),
      event('unknown-blind', { tick: 268, kind: 'PLAYER_BLIND', targetId: 'p1', attrs: { blindDuration: null } }),
    ]), replay, players, { loadouts: [[260, 0, null, null, null], [280, 0, 0, ['AK-47'], 'AK-47']], effects: [], flights: [] });
    expect(evidence.playerAt(0, 264)).toEqual({ hp: null, inventory: null, active: null, blindRatio: 0 });
    expect(evidence.playerAt(0, 265)).toMatchObject({ hp: 50, blindRatio: 1 });
    expect(evidence.playerAt(0, 280)).toMatchObject({ hp: 0, active: 'AK-47' });
    expect(evidence.playerAt(0, 329)).toMatchObject({ hp: null, active: null, blindRatio: .5 });
    expect(evidence.playerAt(0, 393).blindRatio).toBe(0);
    expect(evidence.playerAt(0, 264).hp).toBeNull();
  });

  it('renders only the evidenced target of a recovered flash state', () => {
    const players = [{ id: 'p1', displayName: 'Player', teamId: 'roster-one' }];
    const evidence = replayPlayerEvidence(match([
      event('state', { tick: 265, actorId: null, targetId: 'p1', kind: 'PLAYER_FLASH_STATE', attrs: { blindDuration: 2 },
        recovery: { version: 'player-state-recovery@1', method: 'ADJACENT_FLASH_TICKS', beforeTick: 264, before: 0, after: 2 } }),
      event('accepted', { tick: 400, actorId: null, targetId: 'p1', kind: 'PLAYER_FLASH_STATE', attrs: { blindDuration: 2 } }),
    ]), replay, players, null);
    expect(evidence.playerAt(0, 265).blindRatio).toBe(1);
    expect(evidence.playerAt(0, 329).blindRatio).toBe(.5);
    expect(evidence.playerAt(0, 400).blindRatio).toBe(1);
  });

  it('uses the same life and equipment evidence across stale samples and a later spawn', () => {
    const players = [{ id: 'identity', displayName: 'Player', teamId: 'team-one' }];
    const death = event('death', { tick: 260, kind: 'PLAYER_DEATH_NONLIVE',
      context: { ...event('base').context!, phase: 'POST_ROUND' },
      localParticipants: { source: 'NATIVE_DEMO_EVENT', targetId: 'identity' } });
    const spawn = event('spawn', { tick: 300, kind: 'PLAYER_SPAWN', targetId: 'identity' });
    const evidence = replayPlayerEvidence(match([death, spawn]), replay, players, {
      effects: [], flights: [],
      loadouts: [[255, 0, 60, ['AK-47'], 'AK-47'], [264, 0, 60, ['AK-47'], 'AK-47']],
    });
    expect(evidence.observedLifeAt(0, 265, 264)).toBe(false);
    expect(evidence.playerAt(0, 265)).toEqual({ hp: 0, inventory: null, active: null, blindRatio: 0 });
    expect(evidence.observedLifeAt(0, 300, 296)).toBe(true);
    expect(evidence.playerAt(0, 300)).toEqual({ hp: null, inventory: null, active: null, blindRatio: 0 });
  });

  it('keeps each measured trail segment for three replay seconds without bridging floors', () => {
    const flights: ReplayRoundVisuals['flights'] = [{ kind: 'FLASH', points: [
      [260, 512, 512, 10], [264, 520, 512, 12], [268, 530, 512, -3], [272, 540, 512, 8],
    ] }];
    const [flight] = projectGrenadeVisuals(flights, [], calibration, upper).flights;
    expect(flightTrailAt(flight!, 263, 64)).toEqual([]);
    expect(flightTrailAt(flight!, 264, 64)).toMatchObject([{ alpha: 1 }]);
    expect(flightTrailAt(flight!, 360, 64)).toMatchObject([{ alpha: .5 }]);
    expect(flightTrailAt(flight!, 456, 64)).toEqual([]);
  });

  it('shows one active silhouette and retains distinct carried items and duplicate grenades', () => {
    expect(replayEquipmentItems({
      active: 'weapon_glock',
      inventory: ['Glock-18', 'Flashbang', 'Flashbang', 'Knife', 'unknown'],
    })).toEqual([
      { icon: 'glock', active: true }, { icon: 'flash', active: false },
      { icon: 'flash', active: false }, { icon: 'knife', active: false },
    ]);
    expect(replayEquipmentItems({ active: null, inventory: ['Smoke Grenade'] })).toEqual([{ icon: 'smoke', active: false }]);
  });

  it('identifies C4 Explosive before pickup events and refuses ambiguous ownership', () => {
    const loadout = { active: 'weapon_c4', inventory: ['knife_t', 'Glock-18', 'C4 Explosive'] };
    expect(replayEquipmentItems(loadout).filter(item => item.icon === 'bomb')).toEqual([{ icon: 'bomb', active: true }]);
    const samples = new Map([[0, { ...loadout, active: 'Glock-18' }]]);
    expect(inventoryBombCarrier(samples)).toBe(0);
    samples.set(1, loadout);
    expect(inventoryBombCarrier(samples)).toBeNull();
    expect(inventoryBombCarrier(new Map())).toBeNull();
  });

  it('finds space for equipment at the top of a crowded compact map', () => {
    const players = [{ x: 120, y: 29 }, { x: 136, y: 34 }, { x: 156, y: 31 }];
    const occupied: ChipBounds[] = players.map(({ x, y }) => ({ x: x - 9, y: y - 9, w: 18, h: 18 }));
    for (const point of players) {
      const box = placeEquipmentChip(point, occupied, 280, 50, false);
      expect(box).not.toBeNull();
      expect(box!.x).toBeGreaterThanOrEqual(2);
      expect(box!.x + box!.w).toBeLessThanOrEqual(278);
      expect(box!.y).toBeGreaterThanOrEqual(2);
      occupied.push(box!);
    }
    expect(occupied).toHaveLength(6);
  });

  it('shows legacy inventory only on its recorded freeze-end tick', () => {
    const players = [{ id: 'p1', displayName: 'Synthetic player', teamId: 'roster-one' }];
    const freeze = event('freeze', { kind: 'ECONOMY_SNAPSHOT', tick: 200, actorId: 'p1', attrs: { inventory: ['USP-S'] } });
    const evidence = replayPlayerEvidence(match([freeze]), replay, players, null);
    expect(evidence.playerAt(0, 200)).toMatchObject({ inventory: ['USP-S'], active: null });
    expect(evidence.playerAt(0, 200.1).inventory).toBeNull();
    const conflicting = replayPlayerEvidence(match([freeze, { ...freeze, id: 'conflict', attrs: { inventory: ['AWP'] } }]), replay, players, null);
    expect(conflicting.playerAt(0, 200).inventory).toBeNull();
  });
});
