import { Suspense, useEffect } from 'react';
import { useQuery } from '@tanstack/react-query';
import { Link, Navigate } from 'react-router-dom';
import { authPlayerLinkSchema } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import { useAuth } from '../../auth/index.js';
import { ApiClientError, request } from '../../../shared/api/transport.js';
import { ErrorState, Skeleton } from '../../../shared/ui/index.js';
import { usePlayerProfile, useProfileHistory, uniqueProfileMatches } from '../queries.js';
import { playerProfilePath } from '../../../entities/match/player.js';
import { ProfilePublicLink } from '../ProfileSection.js';
import { useProfileSection } from '../ProfileTabs.js';
import { Dashboard } from './Dashboard.js';
import { AnalyticsSkeleton } from './AnalyticsSkeleton.js';
import { useAnalyticsText } from './locale.js';

export function PlayerAnalyticsPage() {
  return (
    <Suspense fallback={<AnalyticsSkeleton />}>
      <AccountAnalytics />
    </Suspense>
  );
}

function AccountAnalytics() {
  const { snapshot, session } = useAuth();
  const { t } = useTranslation();
  if (snapshot.state === 'CHECKING') return <AnalyticsSkeleton />;
  if (snapshot.state === 'UNAVAILABLE')
    return (
      <ErrorState
        message={t('auth-unavailable', 'Sign-in is temporarily unavailable.')}
        busy={snapshot.busy}
        retry={() => void (snapshot.logoutUnconfirmed ? session.logout() : session.restore())}
      />
    );
  if (!snapshot.user) return <Navigate replace to="/login" />;
  return <LinkedHistory key={snapshot.user.id} account={snapshot.user.id} />;
}

function LinkedHistory({ account }: { account: string }) {
  const { session } = useAuth();
  const { label } = useAnalyticsText();
  const { t } = useTranslation();
  const link = useQuery({
    queryKey: ['auth-player-link', account],
    gcTime: 0,
    retry: false,
    queryFn: ({ signal }) =>
      session.withAccess((token) =>
        request(
          '/api/v1/auth/player-link',
          {
            credentials: 'same-origin',
            cache: 'no-store',
            signal,
            headers: { Authorization: 'Bearer ' + token },
          },
          authPlayerLinkSchema,
        ),
      ),
  });
  if (link.error)
    return (
      <ErrorState
        message={t('auth-unavailable', 'Sign-in is temporarily unavailable.')}
        retry={() => void link.refetch()}
        busy={link.isFetching}
      />
    );
  if (!link.data) return <AnalyticsSkeleton />;
  if (link.data.state !== 'LINKED')
    return (
      <div className="pa-state">
        <h1>{label('title')}</h1>
        <p>{label('link')}</p>
        <Link className="button secondary" to="/profile?tab=about">
          {label('profile')}
        </Link>
      </div>
    );
  return <History key={link.data.steamId} steamId={link.data.steamId} />;
}
export function History({ steamId }: { steamId: string }) {
  const { label, number } = useAnalyticsText();
  const { t } = useTranslation('player');
  const summary = usePlayerProfile(steamId);
  const query = useProfileHistory(summary.isPending ? null : steamId, 20, 'analytics', summary.data?.snapshot);
  const { hasNextPage, fetchNextPage, isFetching, isError } = query;
  useEffect(() => {
    if (hasNextPage && !isFetching && !isError) void fetchNextPage({ cancelRefetch: false });
  }, [hasNextPage, isFetching, isError, fetchNextPage, query.data?.pages.length]);
  useProfileSection(!!query.data && (!hasNextPage || isError));
  if (!query.data)
    return query.error ? (
      <ErrorState message={label('error')} busy={query.isFetching} retry={() => void query.refetch()} />
    ) : (
      <AnalyticsSkeleton />
    );
  if (hasNextPage && !isError) return <p className="inline-alert" role="status">
    {t('profile-history-progress', 'Only loaded matches are included so far ({{loaded}}).', {
      loaded: number(query.data.pages.reduce((n, page) => n + page.matches.length, 0)),
    })}
  </p>;
  const rows = uniqueProfileMatches(query.data.pages);
  const code = summary.error instanceof ApiClientError ? summary.error.code : null;
  const stale = summary.data?.syncState !== 'CURRENT';
  if (!rows.length && !summary.data && !summary.error) return <AnalyticsSkeleton />;
  if (!rows.length && summary.error && code !== 'PROFILE_NOT_FOUND')
    return (
      <ErrorState
        message={
          code === 'PROFILE_NOT_READY'
            ? t('profile-not-ready', 'This profile is still being synchronized.')
            : label('error')
        }
        busy={query.isFetching || summary.isFetching}
        retry={() => {
          void summary.refetch();
          void query.refetch();
        }}
      />
    );
  return (
    <>
      {((summary.error && rows.length > 0) || (summary.data && stale)) && (
        <p role="status">
          {summary.data?.syncState === 'REBUILDING'
            ? t('profile-rebuilding', 'The profile is being rebuilt. Showing the last saved data.')
            : t('profile-stale', 'This profile may be out of date. Showing the last saved data.')}
        </p>
      )}
      {query.hasNextPage && <p className="inline-alert" role="status">
        {t('profile-history-progress', 'Only loaded matches are included so far ({{loaded}}).', { loaded: number(rows.length) })}
        {query.isFetchNextPageError && <button className="button secondary" disabled={query.isFetching}
          onClick={() => void query.fetchNextPage()}>{label('retry')}</button>}
      </p>}
      <ProfilePublicLink.Provider value={playerProfilePath(steamId)}>
        <Dashboard history={rows} publicName={summary.data?.profile.displayName} incomplete={query.hasNextPage} />
      </ProfilePublicLink.Provider>
      <footer className="pa-footer">
        <span>
          {label('loaded')} · {number(rows.length)}
          {summary.data ? (
            <> / {number(summary.data.profile.matchCount)}</>
          ) : (
            summary.isPending && <Skeleton className="skeleton-metric" />
          )}
        </span>
        {query.isError && <p role="alert">{label('error')}</p>}
        {query.isRefetchError && (
          <button className="button secondary" disabled={query.isFetching} onClick={() => void query.refetch()}>
            {label('retry')}
          </button>
        )}
      </footer>
      {query.isFetching && (
        <div className="pa-fetching" role="status">
          <span className="sr-only">{label('loading')}</span>
          <Skeleton className="pa-fetch-placeholder" />
        </div>
      )}
    </>
  );
}
