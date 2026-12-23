import { replayMetadataSchema, replayRoundArtifactSchema, versionedReplayRoundSchema, type ReplayMetadata, type ReplayRoundWithVisuals } from '@who-ruined/contracts';
import { ApiClientError, publishedRequest } from '../../shared/api/transport.js';

export async function getReplayMetadata(id: string, signal: AbortSignal, publication?: string): Promise<ReplayMetadata> {
  const result = await publishedRequest(`/api/v1/matches/${encodeURIComponent(id)}/replay?version=2`, { signal }, replayMetadataSchema, publication);
  if (result.matchId !== id) throw new ApiClientError('INVALID_RESPONSE');
  return result;
}

export async function getReplayRound(id: string, roundId: string, signal: AbortSignal, publication?: string): Promise<ReplayRoundWithVisuals> {
  const url = `/api/v1/matches/${encodeURIComponent(id)}/replay/rounds/${encodeURIComponent(roundId)}`;
  const decoded = await publishedRequest(url + '?version=2', { signal }, versionedReplayRoundSchema, publication).catch(error => {
    if (!(error instanceof ApiClientError) || error.code !== 'INVALID_QUERY') throw error;
    return publishedRequest(url, { signal }, replayRoundArtifactSchema, publication);
  });
  const result: ReplayRoundWithVisuals = decoded.schemaVersion === 'm4.7-replay-round@2' ? decoded
    : { schemaVersion: 'm4.7-replay-round@2', replay: decoded, visuals: null };
  if (result.replay.binding.matchId !== id || result.replay.round.id !== roundId) throw new ApiClientError('INVALID_RESPONSE');
  return result;
}
