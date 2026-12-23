import type { JobDto } from '@who-ruined/contracts';
import { useEffect } from 'react';
import { useInfiniteQuery, useQueries, useQuery, queryOptions } from '@tanstack/react-query';
import { getJob, getMatches } from './api.js';
import { uploadQueue } from './upload-queue.js';

export const uploadDemoKeys = {
  matches: ['matches'] as const,
  job: (jobId: string) => ['job', jobId] as const,
};

export function useRecentMatches() {
  return useInfiniteQuery({
    queryKey: uploadDemoKeys.matches,
    initialPageParam: undefined as string | undefined,
    queryFn: ({ signal, pageParam }) => getMatches(signal, pageParam),
    getNextPageParam: (last) => last.nextCursor,
    refetchInterval: (query) => query.state.data?.pages.some((page) => page.items.some((item) => !['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(item.status))) ? 4000 : false,
  });
}

function jobOptions(jobId: string, enabled = true) {
  return queryOptions({
    queryKey: uploadDemoKeys.job(jobId),
    enabled,
    queryFn: ({ signal }) => getJob(jobId, signal),
    refetchOnWindowFocus: true,
    refetchInterval: (state) => {
      if (state.state.error) return false;
      return state.state.data && ['COMPLETED', 'PARTIAL', 'FAILED', 'CANCELLED'].includes(state.state.data.status) ? false : 2000;
    },
  });
}

export function useRestoredJobs() {
  const saved = uploadQueue.restored;
  const jobs = useQueries({ queries: saved.map(row => jobOptions(row.jobId)) });
  return jobs.flatMap(({ data }, i) => restoredJob(saved[i]!, data));
}

export function restoredJob(receipt: { jobId: string; matchId: string }, data: JobDto | undefined) {
  if (!data || data.id !== receipt.jobId || data.matchId !== receipt.matchId ||
    data.status === 'COMPLETED' || data.status === 'PARTIAL') return [];
  return [{ id: data.matchId, status: data.status, createdAt: data.createdAt, map: null, quality: null }];
}

export function useAnalysisJob(jobId: string, enabled = true) {
  const query = useQuery(jobOptions(jobId, enabled));
  useEffect(() => {
    if (query.data) uploadQueue.finish(query.data);
  }, [query.data]);
  return query;
}
