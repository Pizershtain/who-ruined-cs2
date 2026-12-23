import type { ReplayMetadata, ReplayRoundWithVisuals } from '@who-ruined/contracts';
import type { QueryClient } from '@tanstack/react-query';
import { replayKeys, replayRoundOptions } from './queries.js';

const roundLimit = 5; // Selected round, one behind and three ahead.
const byteBudget = 24 * 1024 * 1024; // Conservative estimate of retained decoded data.

type Connection = { saveData?: boolean; effectiveType?: string };
type Device = Navigator & { connection?: Connection; deviceMemory?: number };

export function replayLookahead(device: Device): number {
  if (device.connection?.saveData) return 0;
  if (device.connection?.effectiveType?.endsWith('2g') || (device.deviceMemory ?? 4) <= 2) return 1;
  return 3;
}

function estimatedBytes(round: ReplayRoundWithVisuals): number {
  return round.replay.frames.reduce((bytes, frame) => bytes + 96 + frame.states.length * 144, 0)
    + round.replay.events.length * 384
    + (round.visuals?.loadouts.reduce((bytes, row) => bytes + 160 + (row[3]?.reduce((size, item) => size + 32 + item.length * 2, 0) ?? 0), 0) ?? 0)
    + (round.visuals?.flights.reduce((bytes, flight) => bytes + 128 + flight.points.length * 96, 0) ?? 0)
    + ((round.visuals?.effects.length ?? 0) + (round.visuals?.continuingEffects?.length ?? 0)) * 160;
}

export function startReplayPrefetch(client: QueryClient, matchId: string, rounds: ReplayMetadata['rounds'], index: number, lookahead: number, revision?: string | null, publication?: string) {
  const current = rounds[index];
  const next = rounds.slice(index + 1, index + 1 + lookahead);
  const previous = lookahead > 0 ? rounds[index - 1] : undefined;
  const priority = [...next, ...(previous ? [previous] : [])];
  const prefix = replayKeys.roundPrefix(matchId);
  let stop = false;
  let ownedKey: ReturnType<typeof replayKeys.round> | null = null;

  function prune(): number {
    const cached = client.getQueryCache().findAll({ queryKey: prefix }).flatMap(query => {
      const data = query.state.data as ReplayRoundWithVisuals | undefined;
      return data ? [{ query, id: data.replay.round.id, revision: data.replay.binding.revision, bytes: estimatedBytes(data) }] : [];
    });
    let count = cached.length;
    let bytes = cached.reduce((sum, item) => sum + item.bytes, 0);
    // Keep the immediate return path before older, unrelated entries.
    const rank = (id: string) => {
      if (id === previous?.id) return next.length;
      const position = next.findIndex(round => round.id === id);
      return position < 0 ? next.length + 1 : position;
    };
    cached.sort((a, b) => rank(b.id) - rank(a.id));
    for (const { query, id, revision: cachedRevision, bytes: size } of cached) {
      if (query.getObserversCount() > 0 || query.state.fetchStatus !== 'idle') continue;
      const currentRevision = (revision === undefined || (cachedRevision ?? null) === revision)
        && (!publication || query.queryKey.at(-1) === publication);
      if (currentRevision && (id === current?.id || (rank(id) <= next.length && count <= roundLimit && bytes <= byteBudget))) continue;
      client.removeQueries({ queryKey: query.queryKey, exact: true });
      count--;
      bytes -= size;
    }
    return bytes;
  }

  const done = (async () => {
    let bytes = prune();
    for (const round of priority) {
      if (stop || bytes >= byteBudget) break;
      // Estimate before requesting, then enforce the limit using the decoded response.
      if (bytes + round.sampleCount * 256 > byteBudget) continue;
      const options = replayRoundOptions(matchId, round.id, revision, publication);
      const state = client.getQueryState(options.queryKey);
      if (state && state.fetchStatus !== 'idle') continue;
      ownedKey = options.queryKey;
      await client.prefetchQuery({ ...options, retry: false });
      ownedKey = null;
      if (!stop) bytes = prune();
    }
  })();

  return {
    done,
    cancel() {
      stop = true;
      const key = ownedKey;
      // A new foreground observer can promote the in-flight response on this commit.
      if (key) queueMicrotask(() => { void client.cancelQueries({ queryKey: key, exact: true, type: 'inactive' }); });
    },
  };
}
