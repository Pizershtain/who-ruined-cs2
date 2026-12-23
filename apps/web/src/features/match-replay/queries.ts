import type { MatchData, ReplayMetadata } from '@who-ruined/contracts';
import { queryOptions, useQuery } from '@tanstack/react-query';
import { ApiClientError, publicationOf } from '../../shared/api/transport.js';
import { getReplayMetadata, getReplayRound } from './api.js';

export const replayKeys = {
  metadata: (matchId: string | undefined, publication?: string) => ['replay-metadata', matchId, ...(publication ? [publication] : [])] as const,
  roundPrefix: (matchId: string) => ['replay-round', matchId] as const,
  round: (matchId: string | undefined, roundId: string | null, revision?: string | null, publication?: string) =>
    ['replay-round', matchId, roundId, ...(revision === undefined ? [] : [revision]), ...(publication ? [publication] : [])] as const,
};

function retryReplay(count: number, error: unknown): boolean {
  return !(error instanceof ApiClientError && [404, 409, 422].includes(error.status)) && count < 1;
}

export function useReplayMetadata(matchId: string | undefined, publication?: string) {
  return useQuery({
    queryKey: replayKeys.metadata(matchId, publication),
    enabled: !!matchId,
    queryFn: ({ signal }) => {
      if (!matchId) throw new Error('A match is required');
      return getReplayMetadata(matchId, signal, publication);
    },
    staleTime: 5 * 60_000,
    retry: retryReplay,
  });
}

export function playableRound(round: Pick<ReplayMetadata['rounds'][number], 'sampleCount' | 'eventCount' | 'startTick' | 'endTick'>) {
  return (round.sampleCount > 0 || round.eventCount > 0) && round.endTick >= round.startTick;
}

export function reportRounds(match: Pick<MatchData, 'matchId' | 'unifiedRecovery'> & {
  rounds: Pick<MatchData['rounds'][number], 'id' | 'ordinal' | 'startTick' | 'freezeEndTick' | 'endTick'>[];
}, data: Pick<ReplayMetadata, 'matchId' | 'availability' | 'rounds' | 'schemaVersion'> & { replayRevision?: string | null | undefined }) {
  const revision = data.schemaVersion === 'm4.7-replay-metadata@2' ? data.replayRevision ?? null : null;
  if (data.availability === 'REPLAY_UNAVAILABLE' || match.matchId !== data.matchId
    || (match.unifiedRecovery?.replayRevision ?? null) !== revision) return [];
  const byId = new Map(match.rounds.map(round => [round.id, round]));
  return data.rounds.filter(row => {
    const round = byId.get(row.id);
    return playableRound(row) && round?.ordinal === row.ordinal && round.startTick === row.startTick
      && round.freezeEndTick === row.freezeEndTick && round.endTick === row.endTick;
  });
}

export function useReportRounds(match: MatchData | undefined) {
  const { data } = useReplayMetadata(match?.matchId, publicationOf(match));
  return match && data ? reportRounds(match, data) : [];
}

export function replayRoundOptions(matchId: string | undefined, roundId: string | null, revision?: string | null, publication?: string) {
  return queryOptions({
    queryKey: replayKeys.round(matchId, roundId, revision, publication),
    enabled: !!matchId && !!roundId,
    queryFn: async ({ signal }) => {
      if (!matchId || !roundId) throw new Error('A match and round are required');
      const round = await getReplayRound(matchId, roundId, signal, publication);
      if (revision !== undefined && (round.replay.binding.revision ?? null) !== revision) throw new ApiClientError('INVALID_RESPONSE');
      return round;
    },
    staleTime: 5 * 60_000,
    gcTime: 5 * 60_000,
    retry: retryReplay,
  });
}

export function useReplayRound(matchId: string | undefined, roundId: string | null, revision?: string | null, publication?: string) {
  return useQuery(replayRoundOptions(matchId, roundId, revision, publication));
}
