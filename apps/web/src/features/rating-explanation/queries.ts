import { useQuery } from '@tanstack/react-query';
import type { MatchData } from '@who-ruined/contracts';
import { getScoringReport } from '../match-report/index.js';
import { ApiClientError, publicationOf } from '../../shared/api/transport.js';
import { getParticipationExplanation } from './api.js';

export const ratingExplanationKeys = {
  evidence: (matchId: string | undefined) => ['evidence-report', matchId] as const,
  explanation: (matchId: string | undefined) => ['participation-explanation', matchId] as const,
};

function retryRating(count: number, error: unknown): boolean {
  return !(error instanceof ApiClientError && [404, 409, 422].includes(error.status)) && count < 1;
}

export function isReportPending(error: unknown): boolean {
  return error instanceof ApiClientError && error.status === 409 && error.code === 'REPORT_NOT_READY';
}

export function useEvidenceReport(match: MatchData | undefined) {
  return useQuery({
    queryKey: [...ratingExplanationKeys.evidence(match?.matchId), publicationOf(match)],
    enabled: !!match,
    queryFn: ({ signal }) => {
      if (!match) throw new Error('A match is required');
      return getScoringReport(match.matchId, signal, publicationOf(match));
    },
    staleTime: 60_000,
    retry: retryRating,
    refetchInterval: (query) => isReportPending(query.state.error) ? 2000 : false,
  });
}

export function useParticipationExplanation(match: MatchData | undefined) {
  return useQuery({
    queryKey: [...ratingExplanationKeys.explanation(match?.matchId), publicationOf(match)],
    enabled: !!match,
    queryFn: ({ signal }) => {
      if (!match) throw new Error('A match is required');
      return getParticipationExplanation(match.matchId, signal, publicationOf(match));
    },
    staleTime: 60_000,
    retry: retryRating,
    refetchInterval: (query) => isReportPending(query.state.error) ? 2000 : false,
  });
}
