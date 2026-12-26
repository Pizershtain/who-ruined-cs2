import { describe, expect, it } from 'vitest';
import type { ReplayMapCalibration, ReplayRoundArtifact } from '@who-ruined/contracts';
import { isOnRadarLayer, replayStatesAtTick, worldToRadar } from './geometry.js';
import { projectPlayerPortraits } from './replay-avatars.js';

const calibration: ReplayMapCalibration = {
  id: 'synthetic-copy-of-verified-metadata', map: 'de_dust2', imageWidth: 1024, imageHeight: 1024,
  posX: -2476, posY: 3239, scale: 4.4, rotate: 1, source: 'VALVE_OVERVIEW_METADATA', sourceVersion: 'synthetic test fixture', imageUrl: null
};

function round(states: ReplayRoundArtifact['frames']): ReplayRoundArtifact {
  return {
    schemaVersion: 'm4.7-replay-round@1',
    binding: { matchId: 'synthetic-match', fileSha256: 'a'.repeat(64), parserVersion: 'synthetic', normalizerVersion: 'synthetic' },
    round: { id: 'round_1', ordinal: 1, startTick: 100, freezeEndTick: 110, endTick: 200 },
    tickRate: 64, sampleRateHz: 4, coverage: 'COMPLETE', frames: states, events: [], warnings: []
  };
}

describe('shared 2D portrait layer', () => {
  const players = ['Alpha', 'Bravo', 'Charlie'].map((displayName, index) => ({
    id: 'player-' + index, displayName, teamId: 'team-' + index % 2,
  }));
  const avatars = players.map(player => ({ mark: player.displayName[0]!, side: null }));

  it.each([
    ['de_nuke', -495, -3453, 2887, 7],
    ['de_vertigo', 11700, -3168, 1762, 4],
  ] as const)('keeps both floors visible at every step through the %s boundary, including reverse seeks', (map, boundary, posX, posY, scale) => {
    const radar = { ...calibration, map, posX, posY, scale };
    const x = posX + 512 * scale, y = posY - 512 * scale;
    const replay = round([100, 116].map(tick => ({
      tick, states: [
        [0, x, y, boundary + (tick - 108) * 4, 90, 0, true],
        [1, x, y, boundary + 100, 180, 0, true],
        [2, x + 500, y, boundary - 100, 0, 0, false],
      ],
    })));
    for (const size of [320, 720]) {
      const positions = [100, 107.75, 108, 108.25, 116, 100].map(tick => {
        const states = replayStatesAtTick(replay, tick, true);
        const points = projectPlayerPortraits(states, players, avatars, radar, 'player-0', size);
        expect(points.map(pin => pin.player.id)).toEqual(players.map(player => player.id));
        const [a, b, c] = points;
        expect(a).toMatchObject({ selected: true, point: { x: .5, y: .5 }, state: { yaw: 90, z: boundary + (tick - 108) * 4 } });
        expect(b!.point).toEqual(a!.point);
        expect(Math.hypot(a!.center.x - b!.center.x, a!.center.y - b!.center.y)).toBeGreaterThan(a!.radius + b!.radius);
        expect(c!.state.alive).toBe(false);
        return points.map(pin => pin.center);
      });
      for (const centers of positions) expect(centers).toEqual(positions[0]);
    }
  });

  it('keeps valid XY without inventing a height or drawing missing and off-map positions on Dust2', () => {
    const states = replayStatesAtTick(round([{ tick: 100, states: [
      [0, 351.39, 2352.94, null, null, null, true],
      [1, null, 2352.94, 0, 0, 0, true],
      [2, 50000, 2352.94, 0, 0, 0, true],
    ] }]), 100, true);
    const pins = projectPlayerPortraits(states, players, avatars, calibration, null, 720);
    expect(pins).toHaveLength(1);
    const expected = worldToRadar(calibration, 351.39, 2352.94);
    expect(pins[0]).toMatchObject({ point: expected, state: { z: null }, center: { x: expected.x * 720, y: expected.y * 720 } });
  });
});

describe('synthetic replay presentation math', () => {
  it('keeps floors disjoint and does not guess the floor for missing altitude', () => {
    const upper = { id: 'default', imageUrl: '/synthetic.png', minZ: -495, maxZ: 10000 };
    const lower = { ...upper, id: 'lower', minZ: -10000, maxZ: -495 };
    expect(isOnRadarLayer(-495, upper, true)).toBe(true);
    expect(isOnRadarLayer(-495, lower, true)).toBe(false);
    expect(isOnRadarLayer(null, upper, true)).toBe(false);
    expect(isOnRadarLayer(null, upper, false)).toBe(true);
  });
  it('maps verified Dust2 CT/T spawn coordinates near overview spawn markers', () => {
    const ct = worldToRadar(calibration, 351.39, 2352.94);
    const t = worldToRadar(calibration, -720, -861);
    expect(ct.x).toBeCloseTo(.628, 3); expect(ct.y).toBeCloseTo(.197, 3);
    expect(t.x).toBeCloseTo(.39, 2); expect(t.y).toBeCloseTo(.91, 2);
  });

  it('interpolates only adjacent alive samples and never across death', () => {
    const alive = round([{ tick: 100, states: [[0, 0, 0, 0, 350, 0, true]] }, { tick: 116, states: [[0, 16, 8, 0, 10, 0, true]] }]);
    expect(replayStatesAtTick(alive, 108, true)[0]).toMatchObject({ x: 8, y: 4, yaw: 350, alive: true });
    const death = round([{ tick: 100, states: [[0, 0, 0, 0, 0, 0, true]] }, { tick: 116, states: [[0, 16, 8, 0, 0, 0, false]] }]);
    expect(replayStatesAtTick(death, 108, true)[0]).toMatchObject({ x: 0, y: 0, alive: true });
  });

  it('moves continuously and settles aim over 80ms along the shortest arc', () => {
    const moving = round([{ tick: 100, states: [[0, 0, 0, 0, 350, 5, true]] }, { tick: 116, states: [[0, 16, 8, 0, 10, -5, true]] }]);
    for (const tick of [100, 100.5, 108, 115.5]) {
      expect(replayStatesAtTick(moving, tick, true)[0]).toMatchObject({ x: tick - 100, y: (tick - 100) / 2, yaw: 350, pitch: 5 });
    }
    expect(replayStatesAtTick(moving, 116, true)[0]).toMatchObject({ x: 16, yaw: 350, pitch: 5 });
    expect(replayStatesAtTick(moving, 118.56, true)[0]?.yaw).toBeCloseTo(360);
    expect(replayStatesAtTick(moving, 118.56, true)[0]?.pitch).toBeCloseTo(0);
    expect(replayStatesAtTick(moving, 121.12, true)[0]?.yaw).toBeCloseTo(10);
    expect(replayStatesAtTick(moving, 121.12, true)[0]?.pitch).toBeCloseTo(-5);
    expect(replayStatesAtTick(moving, 102, true)[0]).toMatchObject({ x: 2, yaw: 350, pitch: 5 });
    expect(replayStatesAtTick(moving, 108, false)[0]).toMatchObject({ x: 0, yaw: 350 });
  });

  it('does not interpolate across missing samples or large gaps', () => {
    const missing = round([{ tick: 100, states: [[0, null, null, null, null, null, true]] }, { tick: 116, states: [[0, 16, 8, 0, 0, 0, true]] }]);
    expect(replayStatesAtTick(missing, 108, true)[0]?.x).toBeNull();
    const gap = round([{ tick: 100, states: [[0, 0, 0, 0, 0, 0, true]] }, { tick: 200, states: [[0, 100, 100, 0, 0, 0, true]] }]);
    expect(replayStatesAtTick(gap, 150, true)).toEqual([]);
  });

  it('uses spatial interpolation only when both adjacent samples have recorded height', () => {
    const valid = round([{ tick: 100, states: [[0, 0, 0, 0, 0, 0, true]] }, { tick: 116, states: [[0, 16, 8, 24, 0, 0, true]] }]);
    expect(replayStatesAtTick(valid, 108, true, true)[0]).toMatchObject({ x: 8, y: 4, z: 12, alive: true });
    const missing = round([{ tick: 100, states: valid.frames[0]!.states }, { tick: 116, states: [[0, 16, 8, null, 0, 0, true]] }]);
    expect(replayStatesAtTick(missing, 100, true, true)).toHaveLength(1);
    expect(replayStatesAtTick(missing, 108, true, true)).toEqual([]);
    expect(replayStatesAtTick(missing, 116, true, true)).toEqual([]);
    const gap = round([valid.frames[0]!, { tick: 180, states: valid.frames[1]!.states }]);
    expect(replayStatesAtTick(gap, 135, true, true)).toEqual([]);
    const vanished = round([valid.frames[0]!, { tick: 116, states: [] }]);
    expect(replayStatesAtTick(vanished, 108, true, true)).toEqual([]);
    expect(replayStatesAtTick(vanished, 116, true, true)).toEqual([]);
    const death = round([valid.frames[0]!, { tick: 116, states: [[0, 16, 8, 24, 0, 0, false]] }]);
    expect(replayStatesAtTick(death, 108, true, true)[0]).toMatchObject({ x: 0, alive: true });
    expect(replayStatesAtTick(death, 116, true, true)[0]).toMatchObject({ x: 16, alive: false });
  });

  it('waits until the first real observation before showing a player', () => {
    const replay = round([
      { tick: 104, states: [[0, 0, 0, 0, 0, 0, true]] },
      { tick: 120, states: [[0, 16, 16, 0, 0, 0, true], [1, 90, 90, 0, 0, 0, true]] },
    ]);
    expect(replayStatesAtTick(replay, 103.99, true)).toEqual([]);
    expect(replayStatesAtTick(replay, 119.99, true).map(state => state.playerIndex)).toEqual([0]);
    expect(replayStatesAtTick(replay, 119, false).map(state => state.playerIndex)).toEqual([0]);
    expect(replayStatesAtTick(replay, 120, true)[1]).toMatchObject({ playerIndex: 1, x: 90, y: 90 });
  });
});
