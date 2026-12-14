import { useQuery } from '@tanstack/react-query';
import type { PlayerSplit } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../shared/ui/index.js';
import type { Row } from './analytics/model.js';
import { Metric } from './metrics.js';

type Side = 'CT' | 'T';

// A side is an explicit drill-down, limited to a single history page. No background crawl.
async function readSplits(matches: readonly Row[], signal: AbortSignal) {
  const { getMatchAnalytics } = await import('../match-report/index.js');
  const rows = [];
  for (let i = 0; i < matches.length; i += 3) {
    signal.throwIfAborted();
    const batch = await Promise.allSettled(
      matches.slice(i, i + 3).map(async (match) => {
        const result = await getMatchAnalytics(match.matchId, signal);
        const identities = result.players.filter((player) => player.playerId === match.player.playerId);
        const player = identities[0];
        if (identities.length !== 1 || !player || player.teamId !== match.player.teamId || !player.splits)
          return null;
        return { CT: player.splits.CT, T: player.splits.T };
      }),
    );
    rows.push(...batch);
  }
  return rows;
}

function measuredTotals(rows: PlayerSplit[], key: 'kills' | 'deaths' | 'assists' | 'roundsPlayed' | 'enemyDamage') {
  const values = rows.flatMap((row) => (row[key] === null ? [] : [row[key]]));
  return values.length ? values.reduce((a, b) => a + b, 0) : null;
}

export function SideStatistics({ side, matches, total }: { side: Side; matches: readonly Row[]; total: number }) {
  const { t, i18n } = useTranslation('player');
  const common = useTranslation().t;
  const page = matches.slice(0, 20);
  const result = useQuery({
    queryKey: [
      'profile-sides',
      page.map((row) => [row.matchId, row.player.playerId, row.player.teamId, row.fileSha256]),
    ],
    queryFn: ({ signal }) => readSplits(page, signal),
    enabled: page.length > 0,
    retry: false,
    staleTime: 60_000,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
  });
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage);
  const rows =
    result.data?.flatMap((row) => (row.status === 'fulfilled' && row.value ? [row.value[side]] : [])) ?? [];
  const adrRows = rows.filter((row) => row.adr !== null && row.enemyDamage !== null && row.roundsPlayed > 0);
  const rounds = measuredTotals(adrRows, 'roundsPlayed');
  const damage = measuredTotals(adrRows, 'enemyDamage');
  const kda = ['kills', 'deaths', 'assists'] as const;
  const partial = rows.some((row) => row.partial) || kda.some((key) => rows.some((row) => row[key] === null));
  const failed = result.isError || result.data?.some((row) => row.status === 'rejected');
  if (result.isFetching && !result.data)
    return (
      <div role="status" aria-busy="true">
        <span className="sr-only">{common('loading', 'Loading…')}</span>
        <Skeleton className="ac-placeholder" />
      </div>
    );
  return (
    <div className="ac-side" aria-live="polite">
      <dl className="ac-stats">
        <div>
          <dt>{t('profile-kda', 'Kills / deaths / assists')}</dt>
          <dd>
            <bdi dir="ltr">
              {kda
                .map((key) => {
                  const value = measuredTotals(rows, key);
                  return value === null ? '—' : fmt.format(value);
                })
                .join(' / ')}
            </bdi>
          </dd>
          {partial && <dd className="ac-note">{t('partial', { ns: 'match', defaultValue: 'Partial data' })}</dd>}
        </div>
        <Metric
          label="ADR"
          value={rounds && damage !== null ? damage / rounds : null}
          precision={1}
          hint={
            rounds && damage !== null ? (
              <bdi>
                {fmt.format(damage)} / {fmt.format(rounds)}
              </bdi>
            ) : undefined
          }
        />
        <Metric label={t('profile-rounds', 'Rounds')} value={measuredTotals(rows, 'roundsPlayed')} />
        <Metric label="KAST" value={null} hint={t('profile-no-side', 'No breakdown by side')} />
      </dl>
      <div className="ac-actions">
        <small>
          {t(
            'profile-side-scope',
            '{{side}} · Measured in {{observed}} of the latest {{page}} matches · {{total}} in total',
            {
              side,
              observed: fmt.format(rows.length),
              page: fmt.format(page.length),
              total: fmt.format(total),
            },
          )}
        </small>
        {failed && (
          <button
            className="button secondary"
            type="button"
            disabled={result.isFetching}
            onClick={() => void result.refetch()}
          >
            {common('retry', 'Try again')}
          </button>
        )}
      </div>
    </div>
  );
}
