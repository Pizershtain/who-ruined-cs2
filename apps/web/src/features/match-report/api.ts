import { matchAnalyticsResponseSchema, matchDataSchema, scoringReportSchema, type MatchData, type ScoringReport } from '@who-ruined/contracts';
import { ApiClientError, publishedRequest, requestWithHeaders } from '../../shared/api/transport.js';

export async function getMatch(id: string, signal: AbortSignal): Promise<MatchData & { publication?: string }> {
  const { data: result, headers } = await requestWithHeaders(`/api/v1/matches/${encodeURIComponent(id)}`, { signal }, matchDataSchema);
  if (result.matchId !== id) throw new ApiClientError('INVALID_RESPONSE');
  const publication = headers.get('X-Match-Publication');
  if (!publication || !/^[0-9a-f]{64}$/u.test(publication)) throw new ApiClientError('INVALID_RESPONSE');
  return { ...result, publication };
}

export async function getMatchAnalytics(id: string, signal: AbortSignal, publication?: string) {
  const result = await publishedRequest(`/api/v1/matches/${encodeURIComponent(id)}/analytics`, { signal }, matchAnalyticsResponseSchema, publication);
  if (result.matchId !== id) throw new ApiClientError('INVALID_RESPONSE');
  return result;
}

export async function getScoringReport(id: string, signal: AbortSignal, publication?: string): Promise<ScoringReport> {
  const result = await publishedRequest(`/api/v1/matches/${encodeURIComponent(id)}/report`, { signal }, scoringReportSchema, publication);
  if (result.matchId !== id) throw new ApiClientError('INVALID_RESPONSE');
  return result;
}
