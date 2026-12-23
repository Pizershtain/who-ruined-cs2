import { useQuery } from '@tanstack/react-query';
import { matchBanStatusSchema, type MatchBanStatus, type MatchData } from '@who-ruined/contracts';
import { ApiClientError, request } from '../../shared/api/transport.js';

type Participant = Pick<MatchData['players'][number], 'id' | 'steamId'>;
type SourceRow = MatchBanStatus['players'][number];
type PlayerBans = SourceRow & { previous?: Partial<Pick<SourceRow, 'steam' | 'faceit'>> };

export function retainConfirmed(old: MatchBanStatus | undefined, next: MatchBanStatus): MatchBanStatus {
  if (!old || old.matchId !== next.matchId) return next;
  return { ...next, players: next.players.map((player): PlayerBans => {
    const prior: PlayerBans | undefined = old.players.find(item => item.steamId === player.steamId
      && item.playerIds.length === player.playerIds.length && item.playerIds.every(id =>
        player.playerIds.includes(id) && !old.unverifiedPlayerIds.includes(id) && !next.unverifiedPlayerIds.includes(id)));
    if (!prior) return player;
    const steam = prior.previous?.steam ?? prior.steam;
    const faceit = prior.previous?.faceit ?? prior.faceit;
    const keep = (before: SourceRow['steam' | 'faceit'], after: SourceRow['steam' | 'faceit']) =>
      (before.data !== null || before.status === 'ACCOUNT_NOT_FOUND') &&
      ((after.data === null && after.status !== 'ACCOUNT_NOT_FOUND') ||
        Date.parse(before.checkedAt!) > Date.parse(after.checkedAt!));
    return { ...player, previous: {
      ...(keep(steam, player.steam) ? { steam } : {}),
      ...(keep(faceit, player.faceit) ? { faceit } : {}),
    } };
  }) };
}

export async function getMatchBanStatus(matchId: string, signal: AbortSignal): Promise<MatchBanStatus> {
  const report = await request(`/api/v1/matches/${encodeURIComponent(matchId)}/ban-status`, { signal }, matchBanStatusSchema);
  if (report.matchId !== matchId) throw new ApiClientError('INVALID_RESPONSE');
  return report;
}

export function useMatchBanStatus(matchId: string | undefined) {
  return useQuery({
    queryKey: ['match-ban-status', matchId],
    enabled: Boolean(matchId),
    queryFn: async ({ signal, client, queryKey }) => {
      if (!matchId) throw new ApiClientError('INVALID_REQUEST');
      const next = await getMatchBanStatus(matchId, signal);
      return retainConfirmed(client.getQueryData<MatchBanStatus>(queryKey), next);
    },
    staleTime: 60_000,
    retry: false,
    retryOnMount: false,
  });
}

export function bansForPlayer(report: MatchBanStatus | undefined, player: Participant): PlayerBans | undefined {
  if (!player.steamId || report?.unverifiedPlayerIds.includes(player.id)) return undefined;
  return report?.players.find(row => row.steamId === player.steamId && row.playerIds.includes(player.id));
}

export function hasSanctions(player: PlayerBans | undefined): boolean {
  const steam = player?.previous?.steam ?? player?.steam;
  return (steam?.status === 'BANS_FOUND' &&
    (steam.data.vacBanned || steam.data.vacBanCount > 0 || steam.data.gameBanCount > 0))
    || Boolean((player?.previous?.faceit ?? player?.faceit)?.data?.sanctions.length);
}
