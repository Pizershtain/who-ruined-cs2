import { useInfiniteQuery, useQuery } from '@tanstack/react-query';
import { ApiClientError } from '../../shared/api/transport.js';
import { getProfile, getProfileHistory, type PlayerProfileHistory } from './api.js';

export function usePlayerProfile(steamId: string | null) {
  return useQuery({
    queryKey: ['player-profile', steamId],
    enabled: steamId !== null,
    queryFn: ({ signal }) => getProfile(steamId!, signal),
    retry: (failures, error) =>
      failures < 1 && !(error instanceof ApiClientError && [404, 422].includes(error.status)),
  });
}

export function useProfileHistory(steamId: string | null, limit: 3 | 20, scope: 'list' | 'analytics' = 'list', snapshot?: string) {
  return useInfiniteQuery({
    queryKey: ['player-profile-matches', steamId, limit, scope, snapshot],
    staleTime: 30_000,
    enabled: steamId !== null,
    initialPageParam: null as string | null,
    queryFn: async ({ pageParam, signal, client }) => {
      const page = await getProfileHistory(steamId!, pageParam, signal, limit);
      if (snapshot && page.snapshot !== snapshot) {
        void client.invalidateQueries({ queryKey: ['player-profile', steamId] });
        throw new ApiClientError('INVALID_RESPONSE', 409);
      }
      return page;
    },
    getNextPageParam: (last, _pages, _lastParam, params) =>
      limit === 20 && last.nextCursor && !params.includes(last.nextCursor) ? last.nextCursor : undefined,
  });
}

export function uniqueProfileMatches(pages: readonly PlayerProfileHistory[]): PlayerProfileHistory['matches'] {
  if (pages.some(page => page.snapshot !== pages[0]?.snapshot || page.steamId !== pages[0]?.steamId)) return [];
  const seen = new Set<string>();
  const hashes = new Set<string>();
  return pages.flatMap((page) =>
    page.matches.filter((match) => {
      if (seen.has(match.matchId) || hashes.has(match.fileSha256)) return false;
      hashes.add(match.fileSha256);
      seen.add(match.matchId);
      return true;
    }),
  );
}
