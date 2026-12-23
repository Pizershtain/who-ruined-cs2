import type { ReplayMetadata, ReplayRoundWithVisuals } from '@who-ruined/contracts';
import { QueryClient, QueryObserver } from '@tanstack/react-query';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { getReplayRound } from './api.js';
import { playableRound, reportRounds, replayKeys, replayRoundOptions } from './queries.js';
import { replayLookahead, startReplayPrefetch } from './round-cache.js';

vi.mock('./api.js', () => ({ getReplayRound: vi.fn() }));

const matchId = 'match';
const rounds: ReplayMetadata['rounds'] = Array.from({ length: 10 }, (_, index) => ({
  id: 'r' + index, ordinal: index + 1, startTick: index * 64, freezeEndTick: index * 64, endTick: index * 64 + 63,
  sampleCount: 1, eventCount: 0, coverage: 'COMPLETE',
}));

function storedRound(id: string): ReplayRoundWithVisuals {
  return {
    schemaVersion: 'm4.7-replay-round@2',
    replay: {
      schemaVersion: 'm4.7-replay-round@1', binding: { matchId, fileSha256: '0'.repeat(64), parserVersion: 'test', normalizerVersion: 'test' },
      round: rounds.find(round => round.id === id)!, tickRate: 64, sampleRateHz: 4, coverage: 'COMPLETE',
      frames: [], events: [], warnings: [],
    },
    visuals: null,
  };
}

const fetchRound = vi.mocked(getReplayRound);

beforeEach(() => {
  fetchRound.mockReset();
  fetchRound.mockImplementation(async (_match, id) => storedRound(id));
});

describe('shared replay round cache', () => {
  it('fetches three upcoming rounds before the missing previous one and reuses a fresh result', async () => {
    const client = new QueryClient();
    await client.fetchQuery(replayRoundOptions(matchId, 'r2'));
    await startReplayPrefetch(client, matchId, rounds, 2, 3).done;
    expect(fetchRound.mock.calls.map(([, id]) => id)).toEqual(['r2', 'r3', 'r4', 'r5', 'r1']);
    await client.fetchQuery(replayRoundOptions(matchId, 'r3'));
    expect(fetchRound).toHaveBeenCalledTimes(5);

    await startReplayPrefetch(client, matchId, rounds, 3, 3).done;
    expect(fetchRound.mock.calls.map(([, id]) => id)).toEqual(['r2', 'r3', 'r4', 'r5', 'r1', 'r6']);
    expect(client.getQueryState(replayKeys.round(matchId, 'r1'))).toBeUndefined();
    expect(client.getQueryCache().findAll({ queryKey: replayKeys.roundPrefix(matchId) })).toHaveLength(5);
    client.clear();
  });

  it('does not replace the foreground when a speculative request fails', async () => {
    fetchRound.mockImplementationOnce(async () => { throw new Error('Temporary error'); });
    const client = new QueryClient();
    await startReplayPrefetch(client, matchId, rounds, 0, 3).done;
    expect(fetchRound.mock.calls.map(([, id]) => id)).toEqual(['r1', 'r2', 'r3']);
    expect(client.getQueryData(replayKeys.round(matchId, 'r1'))).toBeUndefined();
    await expect(client.fetchQuery(replayRoundOptions(matchId, 'r1'))).resolves.toEqual(storedRound('r1'));
    client.clear();
  });

  it('does not reuse or store a round from another replay revision', async () => {
    const client = new QueryClient();
    const revision = 'a'.repeat(64);
    await client.fetchQuery(replayRoundOptions(matchId, 'r2', null));
    const options = replayRoundOptions(matchId, 'r2', revision);
    await expect(client.fetchQuery({ ...options, retry: false })).rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
    expect(client.getQueryData(options.queryKey)).toBeUndefined();
    fetchRound.mockImplementation(async (_match, id) => {
      const current = storedRound(id);
      current.replay.binding.revision = revision;
      return current;
    });
    await client.fetchQuery(options);
    await startReplayPrefetch(client, matchId, rounds, 2, 1, revision).done;
    expect(client.getQueryData(replayKeys.round(matchId, 'r2', null))).toBeUndefined();
    await client.fetchQuery(replayRoundOptions(matchId, 'r3', revision));
    expect(fetchRound.mock.calls.map(([, id]) => id)).toEqual(['r2', 'r2', 'r2', 'r3', 'r1']);
    client.clear();
  });

  it('cancels its own unfinished fetch and skips remaining work after leaving', async () => {
    fetchRound.mockImplementationOnce((_match, _id, signal) =>
      new Promise((_resolve, reject) => signal.addEventListener('abort', () => reject(signal.reason), { once: true })));
    const client = new QueryClient();
    const priority = startReplayPrefetch(client, matchId, rounds, 0, 3);
    const signal = fetchRound.mock.calls[0]![2];
    priority.cancel();
    await priority.done;
    expect(signal.aborted).toBe(true);
    expect(fetchRound).toHaveBeenCalledTimes(1);
    client.clear();
  });

  it('does not abort a prefetched request promoted to an observed round', async () => {
    let finish!: (value: ReplayRoundWithVisuals) => void;
    fetchRound.mockImplementationOnce(() => new Promise(resolve => { finish = resolve; }));
    const client = new QueryClient();
    const priority = startReplayPrefetch(client, matchId, rounds, 0, 3);
    const observer = new QueryObserver(client, replayRoundOptions(matchId, 'r1'));
    const unsubscribe = observer.subscribe(() => {});
    priority.cancel();
    await Promise.resolve();
    expect(fetchRound.mock.calls[0]![2].aborted).toBe(false);
    finish(storedRound('r1'));
    await priority.done;
    expect(observer.getCurrentResult().data?.replay.round.id).toBe('r1');
    expect(fetchRound).toHaveBeenCalledTimes(1);
    unsubscribe();
    client.clear();
  });

  it('reduces the lookahead for constrained devices and honors data saving', () => {
    expect(replayLookahead({} as Navigator)).toBe(3);
    expect(replayLookahead(Object.assign({} as Navigator, { deviceMemory: 2 }))).toBe(1);
    expect(replayLookahead(Object.assign({} as Navigator, { connection: { effectiveType: '2g' } }))).toBe(1);
    expect(replayLookahead(Object.assign({} as Navigator, { connection: { saveData: true } }))).toBe(0);
  });

  it('keeps the active oversized round and stops filling the cache past its budget', async () => {
    const client = new QueryClient();
    const current = storedRound('r2');
    current.visuals = {
      effects: [], flights: [],
      loadouts: Array.from({ length: 10_000 }, () => [0, 0, null, Array(32).fill('X'.repeat(64)), null]),
    };
    client.setQueryData(replayKeys.round(matchId, 'r2'), current);
    await startReplayPrefetch(client, matchId, rounds, 2, 3).done;
    expect(fetchRound).not.toHaveBeenCalled();
    expect(client.getQueryData(replayKeys.round(matchId, 'r2'))).toBe(current);
    client.clear();
  });
});

it('retains event-only rounds and partitions rounds even when the replay revision is reused', () => {
  const events = { ...rounds[0]!, sampleCount: 0, eventCount: 2 };
  expect(playableRound(events)).toBe(true);
  expect(playableRound({ ...events, eventCount: 0 })).toBe(false);
  expect(playableRound({ ...events, endTick: events.startTick - 1 })).toBe(false);
  expect(replayKeys.round(matchId, events.id, 'same', 'old')).not.toEqual(replayKeys.round(matchId, events.id, 'same', 'new'));
});

it('allows event playback without a radar but rejects mismatched round windows and publications', () => {
  const match = { matchId, rounds };
  const events = { ...rounds[0]!, sampleCount: 0, eventCount: 2 };
  const metadata = { matchId, availability: 'UNSUPPORTED_MAP' as const, schemaVersion: 'm4.7-replay-metadata@2' as const,
    rounds: [events, { ...rounds[1]!, ordinal: 99 }, { ...rounds[2]!, startTick: 0 }] };
  expect(reportRounds(match, metadata)).toEqual([events]);
  expect(reportRounds(match, { ...metadata, replayRevision: 'other' })).toEqual([]);
});
