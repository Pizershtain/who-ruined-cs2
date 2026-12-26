import { describe, expect, it } from 'vitest';
import type { ReplayRoundArtifact } from '@who-ruined/contracts';
import { advanceReplayTick, clampReplayTick, countReplayEventsAtTick, elapsedReplaySeconds, eventFitsRound, eventReplayTick, initialReplayTick, latestReplayEvents, orderedReplayEvents, parseReplayTick, replayPath, resumeReplayTick, visibleReplayRange, type ReplayEvent } from './playback.js';

describe('replay pre-roll compatibility', () => {
  it('never steps behind the first snapshot or back across a floor boundary on a speed change', () => {
    expect(advanceReplayTick(0, -3.1, 64, 1, 500)).toBe(0);
    expect(advanceReplayTick(128, -2.5, 64, 4, 500)).toBe(128);
    expect(advanceReplayTick(128, 125, 64, 4, 500)).toBe(160);
    expect(advanceReplayTick(128, 1000, 64, 1, 500)).toBe(144);
    expect(advanceReplayTick(499, 125, 64, 1, 500)).toBe(500);
  });

  it('starts five seconds before a focused tick and clamps to round bounds', () => {
    expect(initialReplayTick(1_000, 9_000, 64, 2_000)).toBe(1_680);
    expect(initialReplayTick(1_000, 9_000, 64, 1_100)).toBe(1_000);
    expect(initialReplayTick(1_000, 9_000, 64, 10_000)).toBe(9_000);
    expect(initialReplayTick(1_000, 9_000, 64, null)).toBe(1_000);
  });

  it('uses the same five-second pre-roll for event navigation', () => {
    expect(eventReplayTick(1_000, 64, 2_000)).toBe(1_680);
    expect(eventReplayTick(1_000, 64, 1_100)).toBe(1_000);
  });

  it('encodes direct links and rejects invalid or out-of-round tick values', () => {
    expect(replayPath('match:1', { roundId: 'round:2', tick: 2000.9, playerId: 'player:3' }))
      .toBe('/matches/match%3A1/replay?round=round%3A2&tick=2000&player=player%3A3');
    for (const input of ['', '-1', '2.5', '1e4', '9007199254740993']) expect(parseReplayTick(input)).toBeNull();
    expect(parseReplayTick('2000')).toBe(2000);
    expect(eventFitsRound(2000, { startTick: 2000, endTick: 2500 })).toBe(true);
    expect(eventFitsRound(1999, { startTick: 2000, endTick: 2500 })).toBe(false);
    expect(eventFitsRound(2501, { startTick: 2000, endTick: 2500 })).toBe(false);
  });
});

describe('visible replay range for synthetic rounds', () => {
  it.each([1960, 1320, 1000, null, 999, 9000, 9001, 1024.5])('derives the start from freezeEndTick %s', freezeEndTick => {
    const range = visibleReplayRange({ startTick: 1000, freezeEndTick, endTick: 9000 });
    const expected = freezeEndTick === 1960 || freezeEndTick === 1320 ? freezeEndTick : 1000;
    expect(range).toEqual({ startTick: expected, endTick: 9000 });
    expect(initialReplayTick(range.startTick, range.endTick, 64, null)).toBe(expected);
  });

  it('clamps deep links and event pre-roll to the active phase and renders elapsed time', () => {
    const { startTick, endTick } = visibleReplayRange({ startTick: 1000, freezeEndTick: 1960, endTick: 9000 });
    expect(initialReplayTick(startTick, endTick, 64, 1960 + 3 * 64)).toBe(startTick);
    expect(initialReplayTick(startTick, endTick, 64, 1500)).toBe(startTick);
    expect(eventReplayTick(startTick, 64, 1960 + 3 * 64)).toBe(startTick);
    expect(elapsedReplaySeconds(startTick, startTick, 64)).toBe(0);
    expect(elapsedReplaySeconds(2600, startTick, 64)).toBe(10);
  });

  it('seeks and restarts at each selected round’s own visible start', () => {
    const rounds = [
      visibleReplayRange({ startTick: 1000, freezeEndTick: 1960, endTick: 9000 }),
      visibleReplayRange({ startTick: 9020, freezeEndTick: 9250, endTick: 12000 }),
    ];
    for (const { startTick, endTick } of rounds) {
      expect(clampReplayTick(startTick - 5 * 64, startTick, endTick)).toBe(startTick);
      expect(resumeReplayTick(endTick, startTick, endTick)).toBe(startTick);
      expect(resumeReplayTick(startTick + 64, startTick, endTick)).toBe(startTick + 64);
    }
  });
});

describe('synthetic replay feed', () => {
  const event = (id: string, tick: number, kind: ReplayEvent['kind'] = 'KILL'): ReplayEvent =>
    ({ id, kind, tick, actorId: null, targetId: null, assisterId: null });
  const round: ReplayRoundArtifact = {
    schemaVersion: 'm4.7-replay-round@1',
    binding: { matchId: 'synthetic-match', fileSha256: 'a'.repeat(64), parserVersion: 'synthetic', normalizerVersion: 'synthetic' },
    round: { id: 'round_1', ordinal: 1, startTick: 1000, endTick: 2000, freezeEndTick: null },
    tickRate: 64, sampleRateHz: 4, coverage: 'COMPLETE', frames: [], warnings: [],
    events: [event('plant', 1420, 'BOMB_PLANTED'), event('kill-2', 1350), event('kill-1', 1300),
      event('kill-2', 1350), event('defuse', 1460, 'BOMB_DEFUSED'), event('outside-round', 999)],
  };
  const events = orderedReplayEvents(round);
  const ids = (tick: number, capacity = 5) => latestReplayEvents(events, countReplayEventsAtTick(events, tick), capacity).map(item => item.id);

  it('shows only reached events, deduplicates and recreates the same window after seeking', () => {
    expect(ids(1299.99)).toEqual([]);
    expect(ids(1300)).toEqual(['kill-1']);
    expect(ids(1420)).toEqual(['plant', 'kill-2', 'kill-1']);
    expect(ids(1460)).toEqual(['defuse', 'plant', 'kill-2', 'kill-1']);
    expect(ids(1350)).toEqual(['kill-2', 'kill-1']);
    expect(ids(1420)).toEqual(['plant', 'kill-2', 'kill-1']);
    expect(ids(2000)).toEqual(['defuse', 'plant', 'kill-2', 'kill-1']);
  });

  it('evicts the oldest entry when capacity is reached and exposes more past entries when capacity grows', () => {
    const sameSecond = Array.from({ length: 8 }, (_, index) => event(String(index), 1064 + index));
    const visible = (tick: number, capacity: number) => latestReplayEvents(sameSecond, countReplayEventsAtTick(sameSecond, tick), capacity).map(item => item.id);
    expect(visible(1068, 3)).toEqual(['4', '3', '2']);
    expect(visible(1069, 3)).toEqual(['5', '4', '3']);
    expect(visible(1069, 6)).toEqual(['5', '4', '3', '2', '1', '0']);
    expect(visible(1069, 0)).toEqual([]);
  });

  it('reports elapsed round time', () => {
    expect(elapsedReplaySeconds(1460, 1000, 64)).toBe(7);
    expect(elapsedReplaySeconds(999, 1000, 64)).toBeNull();
    expect(elapsedReplaySeconds(1460, 1000, 0)).toBeNull();
  });
});
