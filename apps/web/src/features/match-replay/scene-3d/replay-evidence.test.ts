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
    expect(replayMotion(replay, 8).get(0)).toBe(100);
    expect(replayMotion(replay, 20).has(0)).toBe(false);
    const gap = { ...replay, frames: [replay.frames[0]!, { ...replay.frames[1]!, tick: 63 }] };
    expect(replayMotion(gap, 8).has(0)).toBe(false);
  });
});
