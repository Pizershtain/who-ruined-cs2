import { storedParticipationRatingSchema, type StoredParticipationRating } from '@who-ruined/contracts';
import { ApiClientError, publishedRequest } from '../../shared/api/transport.js';

export async function getActiveParticipationRating(id: string, signal: AbortSignal, publication?: string): Promise<StoredParticipationRating> {
  const result = await publishedRequest(`/api/v1/matches/${encodeURIComponent(id)}/experimental-participation-rating`, { signal }, storedParticipationRatingSchema, publication);
  if (result.matchId !== id) throw new ApiClientError('INVALID_RESPONSE');
  return result;
}
