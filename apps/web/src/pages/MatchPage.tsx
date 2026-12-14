import { Link, useLocation, useNavigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { AnalyticsNotice, MatchReport, useAnalytics, useMatch } from '../features/match-report/index.js';
import { BanStatusFeedback, useMatchBanStatus } from '../features/match-bans/index.js';
import { RefreshStatus } from '../shared/ui/index.js';
import { ReportSkeleton } from '../shared/ui/Skeleton.js';
import { errorMessage } from '../shared/messages.js';
import { EvpAwards, ScoringNotice, presentParticipationRating, useEvpReport, useParticipationRating } from '../features/participation-rating/index.js';
import { useParticipationExplanation } from '../features/rating-explanation/index.js';
import { ReuseNotice } from '../features/upload-demo/index.js';
import { MatchPlayerComparison, readMatchComparisonSearch, writeMatchComparisonSearch } from '../features/player-comparison/index.js';
import { demoBuild } from '../shared/env.js';

export function MatchPage() {
  const { t } = useTranslation(['translation', 'match']);
  const { matchId = '' } = useParams();
  const location = useLocation();
  const navigate = useNavigate();
  const query = useMatch(matchId);
  const analytics = useAnalytics(query.data);
  const explanation = useParticipationExplanation(query.data);
  const rankedMatch = query.data?.quality === 'VALID' ? query.data : undefined;
  const rating = useParticipationRating(rankedMatch);
  const evp = useEvpReport(rankedMatch);
  const banMatchId = !demoBuild && query.data?.players.some(player => player.steamId) ? query.data.matchId : undefined;
  const bans = useMatchBanStatus(banMatchId);
  if (!query.data) return <div className={query.isError ? 'match-view' : undefined}>
    <ReuseNotice status="RESULT_READY"/>
    {query.isError ? <section role="alert" className="mr-panel mr-unavailable">
      <h1>{t('mr-error', { ns: 'match', defaultValue: 'Could not load the match report' })}</h1>
      <p className="mr-note">{errorMessage(query.error, t)}</p>
      <div className="mr-actions">
        <button type="button" className="button primary" disabled={query.isFetching} onClick={() => void query.refetch()}>{t('retry', 'Try again')}</button>
        <Link className="button secondary" to="/">{t('return-home', 'Back to home')}</Link>
      </div>
    </section> : <ReportSkeleton label={t('mr-loading', { ns: 'match', defaultValue: 'Loading the match report…' })}/>}
  </div>;
  const presentation = rating.data ? presentParticipationRating(query.data, analytics.data, rating.data) : analytics.data;
  const mvpPlayerId = rating.data?.awards.mvp.playerId ?? null;
  const canonicalVersion = rating.data?.schemaVersion === 'm4.3-participation-rating@2' ? 'match-result@2' : 'match-result@1';
  const evpPlayerIds = evp.data && rating.data && (
    evp.data.mvpPlayerId === mvpPlayerId && evp.data.binding.matchResultSchemaVersion === canonicalVersion
  )
    ? evp.data.awards.map(award => award.playerId) : [];
  const match = query.data;
  const search = new URLSearchParams(location.search);
  const comparison = (selectedId?: string) => <MatchPlayerComparison {...(selectedId ? { initialPlayerId: selectedId } : {})} match={match} analytics={analytics.data} rating={rating.data}
    loading={analytics.isPending || (!!rankedMatch && rating.isPending)} error={analytics.error ?? rating.error}
    pair={readMatchComparisonSearch(match.players.map(player => player.id), search)}
    onPairChange={next => {
      // ReportNav updates the browser fragment directly, so keep the current browser anchor.
      const hash = demoBuild ? location.hash : window.location.hash || '#statistics';
      void navigate({ search: writeMatchComparisonSearch(search, next).toString(), hash }, { replace: true, preventScrollReset: true });
    }}/>;
  const notice = <ScoringNotice loading={rating.isFetching} error={rating.error} {...(rating.data ? { report: rating.data } : {})} retry={() => void rating.refetch()}/>;
  return <><ReuseNotice status="RESULT_READY"/><RefreshStatus fetching={query.isFetching} error={query.error} retry={() => void query.refetch()}/>
    {(!rating.data || analytics.isError) && <AnalyticsNotice loading={analytics.isFetching} error={analytics.error} data={analytics.data} retry={() => void analytics.refetch()}/>}
    {rankedMatch && !rating.data && notice}
    <MatchReport ratingName={rating.data && (canonicalVersion === 'match-result@2' ? 'H3' : 'H2')} awardsPanel={rating.data && <EvpAwards match={match} query={evp} rating={rating.data}/>} scoreboardAwards={{ mvpPlayerId, evpPlayerIds }}
      key={match.matchId} match={match} base={`/matches/${encodeURIComponent(match.matchId)}`} ratingNotice={rating.data && notice}
      banStatus={bans.data} scoreboardNotice={banMatchId && <BanStatusFeedback query={bans} labelled/>}
      comparison={comparison} openStatistics={search.has('compareA') && search.has('compareB')}
      analyticsLoading={analytics.isPending || (!!rankedMatch && rating.isPending)} momentsLoading={explanation.isPending || explanation.isFetching}
      momentsError={explanation.error} momentsRetry={() => void explanation.refetch()}
      {...(explanation.data ? { explanation: explanation.data } : {})} {...(presentation ? { analytics: presentation } : {})}/>
  </>;
}
