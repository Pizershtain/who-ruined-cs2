import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiClientError } from '../../shared/api/transport.js';
import { getReplayMetadata, getReplayRound } from './api.js';

export const replayKeys = {
  metadata: (matchId: string | undefined) => ['replay-metadata', matchId] as const,
  roundPrefix: (matchId: string) => ['replay-round', matchId] as const,
  round: (matchId: string | undefined, roundId: string | null, revision?: string | null) =>
    ['replay-round', matchId, roundId, ...(revision === undefined ? [] : [revision])] as const,
};

function retryReplay(count: number, error: unknown): boolean {
  return !(error instanceof ApiClientError && [404, 409, 422].includes(error.status)) && count < 1;
}

export function useReplayMetadata(matchId: string | undefined) {
  return useQuery({
    queryKey: replayKeys.metadata(matchId),
    enabled: !!matchId,
    queryFn: ({ signal }) => {
      if (!matchId) throw new Error('A match is required');
      return getReplayMetadata(matchId, signal);
    },
    staleTime: 5 * 60_000,
    retry: retryReplay,
  });
}

export function useReportRounds(matchId: string | undefined) {
  const { data } = useReplayMetadata(matchId);
  return data?.availability === 'AVAILABLE' ? data.rounds.filter(round =>
    (round.sampleCount > 0 || round.eventCount > 0) && round.endTick >= round.startTick) : [];
}

export function replayRoundOptions(matchId: string | undefined, roundId: string | null, revision?: string | null) {
  return queryOptions({
    queryKey: replayKeys.round(matchId, roundId, revision),
    enabled: !!matchId && !!roundId,
    queryFn: async ({ signal }) => {
      if (!matchId || !roundId) throw new Error('A match and round are required');
      const round = await getReplayRound(matchId, roundId, signal);
      if (revision !== undefined && (round.replay.binding.revision ?? null) !== revision) throw new ApiClientError('INVALID_RESPONSE');
      return round;
    },
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    retry: retryReplay,
  });
}

export function useReplayRound(matchId: string | undefined, roundId: string | null, revision?: string | null) {
  return useQuery(replayRoundOptions(matchId, roundId, revision));
}
