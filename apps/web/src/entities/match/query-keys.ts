export const matchReportKeys = {
  match: (matchId: string) => ['match', matchId] as const,
  analytics: (matchId: string | undefined) => ['analytics', matchId] as const,
};
