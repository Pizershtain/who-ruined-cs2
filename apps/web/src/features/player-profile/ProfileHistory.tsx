import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { playerPath } from '../../entities/match/presentation.js';
import { useFamilyLabels } from '../../entities/match/family-labels.js';
import { specializationAxis, useRadarLabels } from '../../entities/match/radar.js';
import { ErrorState, LoadingState, RefreshStatus } from '../../shared/ui/index.js';
import { errorMessage } from '../../shared/messages.js';
import { GroupedMetric, Metric, measurementValue } from './metrics.js';
import type { useProfileHistory } from './queries.js';
import type { Row } from './analytics/model.js';
import { MapCover, ProfileSection } from './ProfileSection.js';

export function ProfileHistory({
  query,
  matches,
  total,
}: {
  query: ReturnType<typeof useProfileHistory>;
  matches: readonly Row[];
  total: number | undefined;
}) {
  const { t, i18n } = useTranslation('player');
  const common = useTranslation().t;
  const { t: tm } = useTranslation('match');
  const { t: home } = useTranslation('home');
  const families = useFamilyLabels();
  const axes = useRadarLabels();
  const dates = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeZone: 'UTC' });
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  return (
    <ProfileSection
      title={t('profile-history', 'Match history')}
      id="ac-matches"
      subtitle={t('profile-history-help', 'Results are shown from the player’s perspective.')}
    >
      {!query.data ? (
        query.error ? (
          <ErrorState
            message={errorMessage(query.error, common)}
            retry={() => void query.refetch()}
            busy={query.isFetching}
          />
        ) : (
          <LoadingState />
        )
      ) : (
        <>
          <RefreshStatus
            fetching={query.isFetching && !query.isFetchingNextPage}
            error={query.isFetchNextPageError ? null : query.error}
            retry={() => void query.refetch()}
          />
          {!matches.length && (
            <p className="muted">{t('profile-empty-history', 'No matches in this profile yet.')}</p>
          )}
          <ul className="ac-matches">
            {matches.map((match) => {
              const { player } = match;
              const base = `/matches/${encodeURIComponent(match.matchId)}`;
              const stamp = match.playedAt ?? match.uploadedAt;
              const awardUnavailable =
                player.awards.mvp === null || player.awards.whoRuined === null || player.awards.evp === null;
              const outcome =
                player.outcome === 'WIN'
                  ? t('won', 'Victory')
                  : player.outcome === 'LOSS'
                    ? t('lost', 'Defeat')
                    : player.outcome === 'DRAW'
                      ? t('draw', 'Draw')
                      : t('unknown-result', 'Result unconfirmed');
              const measurements = player.measurements;
              const rounds = measurementValue(measurements.verifiedRounds);
              return (
                <li key={match.matchId}>
                  <div className="ac-match">
                    <MapCover map={match.map} />
                    <div>
                      <h3>
                        <Link className="ac-history-report" to={base}>
                          <bdi>{match.map ?? tm('unknown-map', 'Unknown map')}</bdi>
                        </Link>
                      </h3>
                      <small>
                        {t('profile-rounds', 'Rounds')} · {rounds === null ? '—' : number.format(rounds)}
                      </small>
                    </div>
                    <div className="ac-outcome">
                      <time dateTime={stamp}>{dates.format(new Date(stamp))}</time>
                      {match.playedAt === null && <small>{t('profile-upload-date', 'Upload date')}</small>}
                      <span className="ac-tag" data-result={player.outcome}>
                        {outcome}
                      </span>
                    </div>
                    <dl>
                      <GroupedMetric
                        label="K / D / A"
                        data={[measurements.kills, measurements.deaths, measurements.assists]}
                      />
                    </dl>
                    <div className="ac-actions">
                      <Link className="button secondary" to={base}>
                        {t('profile-match-report', 'Report')}
                      </Link>
                      {/^[A-Za-z0-9:_-]{1,160}$/u.test(player.playerId) && (
                        <Link className="button secondary" to={playerPath(base, player.playerId)}>
                          {t('profile-player', 'Player')}
                        </Link>
                      )}
                    </div>
                  </div>
                  <details>
                    <summary>{t('profile-match-data', 'Match details')}</summary>
                    <div className="ac-actions">
                      <bdi>{player.displayName || t('unnamed', 'Unnamed player')}</bdi>
                      {player.teamLabel && <bdi>{player.teamLabel}</bdi>}
                      {player.awards.mvp && <b className="ac-tag">MVP</b>}
                      {player.awards.whoRuined && <b className="ac-tag">{t('who-ruined', 'Who Ruined')}</b>}
                      {player.awards.evp?.map((id) => (
                        <b className="ac-tag" key={id}>
                          EVP · {axes[specializationAxis[id]]}
                        </b>
                      ))}
                      {awardUnavailable && (
                        <small>{t('profile-awards-incomplete', 'Some award data is unavailable.')}</small>
                      )}
                    </div>
                    <dl className="ac-facts">
                      <Metric label="H3" value={player.rating?.value ?? null} />
                      <Metric label="ADR" value={measurementValue(measurements.adr)} datum={measurements.adr} />
                      <Metric
                        label="KAST"
                        value={measurementValue(measurements.kast, 100)}
                        datum={measurements.kast}
                        percent
                      />
                    </dl>
                    {player.rating && (
                      <>
                        <h3>{t('rating-explanation-title', 'How the rating was formed')}</h3>
                        <dl className="ac-facts">
                          {player.rating.families.map((item) => (
                            <Metric
                              key={item.family}
                              label={families[item.family]}
                              value={item.finalAttribution}
                              signed
                            />
                          ))}
                        </dl>
                      </>
                    )}
                  </details>
                </li>
              );
            })}
          </ul>
          <div className="ac-pagination">
            <small>
              {t('profile-shown', 'Matches shown {{shown}} / {{total}}', {
                shown: number.format(matches.length),
                total: total === undefined ? '—' : number.format(total),
              })}
            </small>
            {query.isFetchNextPageError && (
              <p className="inline-alert" role="alert">
                {home('load-more-failed', 'Could not load more matches. Try again.')}
              </p>
            )}
            {query.hasNextPage && (
              <button
                className="button secondary"
                type="button"
                disabled={query.isFetching}
                onClick={() => void query.fetchNextPage()}
              >
                {query.isFetchingNextPage ? common('loading', 'Loading…') : home('load-more', 'Load more matches')}
              </button>
            )}
          </div>
        </>
      )}
    </ProfileSection>
  );
}
