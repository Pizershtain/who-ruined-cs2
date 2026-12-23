import { bombAt, bombCarrier, bombHistory } from '../bomb-history.js';
import { firstDuel } from '../ReplayDetails.js';
import type { MatchEvent, ReplayMetadata, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { describe, expect, it } from 'vitest';
import { replayMotion } from './replay-actors.js';
import { recordedEventPosition, sceneEvidence } from './replay-effects.js';

const players: ReplayMetadata['players'] = [{ id: 'p1', displayName: 'Player', teamId: 'team' }];
const replay: ReplayRoundArtifact = {
  schemaVersion: 'm4.7-replay-round@1', binding: { matchId: 'match', fileSha256: '0'.repeat(64), parserVersion: 'test', normalizerVersion: 'test' },
  round: { id: 'r1', ordinal: 1, startTick: 0, freezeEndTick: 0, endTick: 64 }, tickRate: 64, sampleRateHz: 4, coverage: 'PARTIAL',
  frames: [
    { tick: 0, states: [[0, 10, 5, 0, 0, 0, true]] },
    { tick: 16, states: [[0, 35, 5, 0, 0, 0, true]] },
    { tick: 32, states: [[0, 35, 5, 0, 0, 0, false]] },
  ], events: [], warnings: [],
};
const transform = { origin: [0, 0, 0] as [number, number, number], scale: 1, yawDegrees: 0 };
function event(kind: string, tick: number, attrs: MatchEvent['attrs'] = {}): MatchEvent {
  return { id: kind, kind, roundId: 'r1', tick, actorId: 'p1', targetId: 'p1', assisterId: null, attrs,
    source: { eventName: kind, rowIndex: 0 } };
}

describe('3D evidence', () => {
  it('locates recorded events only with direct coordinates or corroborating participant snapshots', () => {
    expect(recordedEventPosition(event('PLAYER_DEATH', 32), replay, players)).toEqual([35, 5, 0]);
    expect(recordedEventPosition(event('PLAYER_DEATH', 31), replay, players)).toEqual([35, 5, 0]);
    expect(recordedEventPosition(event('PLAYER_DEATH', 8), replay, players)).toBeNull();
    expect(recordedEventPosition(event('PLAYER_HURT', 8), replay, players)).toBeNull();
    expect(recordedEventPosition(event('HE_DETONATE', 16), replay, players)).toBeNull();
    expect(recordedEventPosition(event('HE_DETONATE', 17, { x: 1, y: 2, z: 3 }), replay, players)).toEqual([1, 2, 3]);
  });

  it('closes a bomb marker on the recorded event and preserves grenade kinds and confirmed times', () => {
    const visuals: ReplayRoundVisuals = {
      flights: [{ kind: 'DECOY', points: [[5, 1, 2, 3], [8, 3, 3, 3]] }],
      effects: [{ kind: 'SMOKE', start: [7, 0, 0, 0], endTick: 53 }], loadouts: [],
    };
    const evidence = sceneEvidence(replay, players,
      [event('BOMB_PLANTED', 9, { x: 1, y: 2, z: 3 }), event('BOMB_EXPLODED', 55)], visuals, visuals.effects, transform);
    expect(evidence.flights[0]).toMatchObject({ kind: 'DECOY', points: [{ tick: 5 }, { tick: 8 }] });
    expect(evidence.markers.map(({ kind, at, until }) => [kind, at, until])).toEqual([
      ['SMOKE', 7, 53], ['BOMB', 9, 55], ['EXPLOSION', 55, 55 + 1.15 * 64],
    ]);
    expect(evidence.eventLocations.get('BOMB_EXPLODED')).toEqual(evidence.eventLocations.get('BOMB_PLANTED'));
  });

  it('does not animate a stride across a death or a missing sample', () => {
    expect(replayMotion(replay, 8).get(0)).toEqual({ speed: 100, turn: 0 });
    expect(replayMotion(replay, 20).has(0)).toBe(false);
    const gap = { ...replay, frames: [replay.frames[0]!, { ...replay.frames[1]!, tick: 63 }] };
    expect(replayMotion(gap, 8).has(0)).toBe(false);
  });
});

it('projects inventory, transitions and confirmed positions, without guessing a timer or reopening a completed C4', () => {
  const history = bombHistory([event('BOMB_PICKUP', 1), event('BOMB_DROPPED', 2, { x: 0, y: 1 }),
    event('BOMB_PICKUP', 3), event('BOMB_BEGIN_PLANT', 4), event('BOMB_ABORT_PLANT', 5),
    event('BOMB_PLANTED', 6, { plantedX: 2, plantedY: 3, plantedZ: 4 }), event('BOMB_BEGIN_DEFUSE', 7),
    event('BOMB_ABORT_DEFUSE', 8), event('BOMB_DEFUSED', 9), event('BOMB_PLANTED', 11)], []);
  expect(history.map(h => h.phase)).toEqual(['carried', 'dropped', 'carried', 'planting', 'carried', 'active',
    'defusing', 'active', 'defused']);
  expect(history.map(bombCarrier)).toEqual(['p1', null, 'p1', 'p1', 'p1', null, null, null, null]);
  expect(bombAt(history, 2)?.position).toEqual({ x: 0, y: 1, z: null });
  expect(bombAt(history, 7)).toMatchObject({ position: { x: 2, y: 3, z: 4 }, deadline: null });
  expect(bombAt(history, 12)?.phase).toBe('defused');
});

it('does not display active markers after conflicting C4 terminals or infer a detonation', () => {
  const facts = [event('BOMB_PLANTED', 2, { x: 1, y: 2, z: 3 }), event('BOMB_PLANTED', 3),
    event('BOMB_DEFUSED', 10), event('BOMB_EXPLODED', 12)];
  const history = bombHistory(facts, []);
  expect(bombAt(history, 8)?.deadline).toBeNull();
  expect(bombAt(history, 12)?.phase).toBe('conflict');
  const evidence = sceneEvidence(replay, players, facts, null, [], transform);
  expect(evidence.markers.some(m => m.kind === 'EXPLOSION' || m.until > 10)).toBe(false);
  expect(bombAt(bombHistory([event('BOMB_PLANTED', 1, { plantedEntityGeneration: 1 }),
    event('BOMB_DEFUSED', 2, { plantedEntityGeneration: 2 })], []), 2)?.phase).toBe('conflict');
});

it('retains the first enemy duel tick between snapshots even without map data', () => {
  const kill = { id: 'k', actorId: 'p1', targetId: 'p2', assisterId: null, tick: 9, kind: 'KILL' as const };
  expect(firstDuel([{ ...kill, targetId: 'p1', tick: 1 }, kill],
    [...players, { id: 'p2', teamId: 'other', displayName: 'Second' }])?.tick).toBe(9);
});
