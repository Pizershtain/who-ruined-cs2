import { lazy, type ReactNode } from 'react';
import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { profileSteamIdSchema } from '@who-ruined/contracts';
import { playerProfilePath, steamProfileUrl } from '../../entities/match/player.js';
import material from '../../shared/ui/share-material.js';
import { mapCover } from '../../shared/map-art.js';
import { ApiClientError } from '../../shared/api/transport.js';
import { errorMessage } from '../../shared/messages.js';
import { ErrorState, RefreshStatus } from '../../shared/ui/index.js';
import { uniqueProfileMatches, usePlayerProfile, useProfileHistory } from './queries.js';
import { ProfileHistory } from './ProfileHistory.js';
import { ProfileSummary } from './ProfileSummary.js';
import { ProfileAvatar, ProfilePublicLink, ProfileSkeleton } from './ProfileSection.js';
import { useProfileSection } from './ProfileTabs.js';
import { Metric } from './metrics.js';

const PublicHistory = lazy(() => import('./analytics/PlayerAnalyticsPage.js').then(module => ({ default: module.History })));

export function PlayerProfilePage() {
  const { steamId } = useParams();
  const { t } = useTranslation('player');
  const validated = profileSteamIdSchema.safeParse(steamId);
  const [search] = useSearchParams();
  const block = search.get('share');
  if (validated.success && block?.startsWith('analysis-') && Object.hasOwn(material.keys, block)) {
    return <PublicHistory key={validated.data + search.toString()} steamId={validated.data}/>;
  }
  return validated.success ? (
    <PlayerProfileView key={validated.data + search.toString()} steamId={validated.data} personal={false} />
  ) : (
    <div className="ac-page">
      <ErrorState message={t('profile-invalid-steam-id', 'This link has an invalid SteamID64.')} />
      <Link className="button secondary" to="/">
        {t('profile-home', 'Go to home page')}
      </Link>
    </div>
  );
}

export function PlayerProfileView({
  steamId,
  nickname,
  personal,
  logout,
  about,
}: {
  steamId: string | null;
  nickname?: string;
  personal: boolean;
  logout?: ReactNode;
  about?: ReactNode;
}) {
  const { t } = useTranslation('player');
  const common = useTranslation().t;
  const query = usePlayerProfile(steamId);
  const history = useProfileHistory(query.isPending ? null : steamId, 20, 'list', query.data?.snapshot);
  const matches = history.data ? uniqueProfileMatches(history.data.pages) : [];
  const profile = query.data?.profile;
  const syncState = query.data?.syncState;
  const retry = () => void query.refetch();
  const code = query.error instanceof ApiClientError ? query.error.code : null;
  const steam = steamId ? steamProfileUrl(steamId) : null;
  const publicPath = playerProfilePath(steamId);
  const cover = mapCover(matches[0]?.map);
  // The account's linked nickname can default to its private login.
  const publicName = profile?.displayName || matches[0]?.player.displayName || t('unnamed', 'Unnamed player');
  const name = personal && nickname ? nickname : publicName;
  useProfileSection(!steamId || (!query.isPending && !history.isPending));
  if (steamId && (query.isPending || (history.isPending && !query.data))) return <ProfileSkeleton />;
  const empty = !matches.length && (profile?.matchCount === 0 || code === 'PROFILE_NOT_FOUND');
  const unavailable =
    code === 'PROFILE_NOT_READY'
      ? t('profile-not-ready', 'This profile is still being synchronized.')
      : code === 'PROFILE_NOT_FOUND'
        ? t('profile-not-found', 'No saved profile was found for this player.')
        : code === 'UPSTREAM_UNAVAILABLE' || code === 'UPSTREAM_TIMEOUT'
          ? t('profile-service-unavailable', 'Player profiles are temporarily unavailable.')
          : query.error
            ? errorMessage(query.error, common)
            : null;
  if (!personal && !profile && !matches.length && unavailable)
    return (
      <div className="ac-page">
        <ErrorState message={unavailable} retry={retry} busy={query.isFetching} />
        <Link className="button secondary" to="/">
          {t('profile-home', 'Go to home page')}
        </Link>
      </div>
    );

  return (
    <article className="ac-page" data-profile-revision={query.data?.revision ?? undefined}>
      <header className={personal ? 'ac-hero' : 'ac-hero ac-public'} id="ac-stats" tabIndex={-1}>
        {!personal && cover && <img alt="" src={cover} />}
        <div>
          <div className="ac-identity">
            <ProfileAvatar nickname={name} />
            <div>
              <p className="ac-eyebrow">
                {personal ? t('profile-personal', 'My profile') : t('profile-public', 'Public profile')}
              </p>
              <h1>
                <bdi>{name}</bdi>
              </h1>
              {personal ? (
                steamId && (
                  <p>
                    {t('profile-link-nickname', 'In-game nickname')} ·{' '}
                    <a href="#ac-about">{t('profile-steam', 'Steam link')}</a>
                  </p>
                )
              ) : (
                <p>
                  {t('profile-statistics', 'Player statistics')} · <bdi>{steamId}</bdi>
                </p>
              )}
            </div>
          </div>
          <div className="ac-actions">
            {personal && publicPath && (
              <>
                <Link className="button primary" to="/profile/analytics">
                  {t('profile-my-analytics', 'My analytics')}
                </Link>
                <Link className="button secondary" to={publicPath}>
                  {t('profile-public', 'Public profile')}
                </Link>
                {!empty && (
                  <a className="button secondary" href="#ac-matches">
                    {t('profile-history', 'Match history')}
                  </a>
                )}
              </>
            )}
            {!personal && steam && (
              <a className="button secondary" href={steam} target="_blank" rel="noreferrer">
                {t('steam', 'Steam profile')} ↗
              </a>
            )}
            {personal && logout}
          </div>
        </div>
        {personal && profile && (
          <dl className="ac-stats ac-pair">
            <Metric label={t('profile-unique-matches', 'Unique matches')} value={profile.matchCount} />
            <Metric
              label={t('profile-win-rate', 'Win rate')}
              value={profile.results.winRate.value}
              datum={profile.results.winRate}
              percent
            />
          </dl>
        )}
      </header>
      {profile && (
        <>
          <RefreshStatus fetching={query.isFetching} error={query.error} retry={retry} />
          {syncState !== 'CURRENT' && (
            <div className="inline-alert" role="status">
              <span>
                {syncState === 'REBUILDING'
                  ? t('profile-rebuilding', 'The profile is being rebuilt. Showing the last saved data.')
                  : t('profile-stale', 'This profile may be out of date. Showing the last saved data.')}
              </span>
              {!query.error && (
                <button type="button" className="button secondary" disabled={query.isFetching} onClick={retry}>
                  {common('retry', 'Try again')}
                </button>
              )}
            </div>
          )}
          {!empty && (
            <ProfilePublicLink.Provider value={publicPath}>
              <ProfileSummary profile={profile} nickname={publicName} matches={matches} />
            </ProfilePublicLink.Provider>
          )}
        </>
      )}
      {steamId &&
        (empty ? (
          <div className="ac-panel ac-empty">
            <h2>{t('profile-link-no-matches', 'No analyzed matches for this SteamID yet.')}</h2>
            <dl className="ac-stats">
              <Metric label={t('profile-unique-matches', 'Unique matches')} value={0} />
              {['ADR', 'K/D', 'KAST'].map((label) => (
                <Metric key={label} label={label} value={null} />
              ))}
            </dl>
            {personal && (
              <Link className="button primary" to="/analyze">
                {t('profile-add-match', 'Add a match')}
              </Link>
            )}
          </div>
        ) : (
          <>
            {!profile && unavailable && <ErrorState message={unavailable} retry={retry} busy={query.isFetching} />}
            <ProfileHistory query={history} matches={matches} total={profile?.matchCount} />
          </>
        ))}
      {personal && about}
    </article>
  );
}
