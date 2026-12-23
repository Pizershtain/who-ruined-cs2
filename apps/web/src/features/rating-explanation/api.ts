import { storedParticipationExplanationSchema, type StoredParticipationExplanation } from '@who-ruined/contracts';
import { ApiClientError, publishedRequest } from '../../shared/api/transport.js';

export async function getParticipationExplanation(id: string, signal: AbortSignal, publication?: string): Promise<StoredParticipationExplanation> {
  const result = await publishedRequest(`/api/v1/matches/${encodeURIComponent(id)}/experimental-participation-explanation`, { signal }, storedParticipationExplanationSchema, publication);
  if (result.matchId !== id) throw new ApiClientError('INVALID_RESPONSE');
  return result;
}
