import { useParams } from 'react-router-dom';
import { MatchPlayerComparison } from '../features/player-comparison/index.js';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../shared/messages.js';
import { ErrorState, RefreshStatus, ReportSkeleton } from '../shared/ui/index.js';
import { AnalyticsNotice, useAnalytics, useMatch } from '../features/match-report/index.js';
import { AdaptiveRadar, PlayerReport } from '../features/player-report/index.js';
import { useParticipationExplanation } from '../features/rating-explanation/index.js';
import { ScoringNotice, presentParticipationRating, useParticipationRating } from '../features/participation-rating/index.js';

export function PlayerPage() {
  const { matchId = '', playerId = '' } = useParams();
  const { t } = useTranslation();
  const query = useMatch(matchId);
  const analytics = useAnalytics(query.data);
  const explanation = useParticipationExplanation(query.data);
  const ranked = query.data?.quality === 'VALID';
  const rating = useParticipationRating(ranked ? query.data : undefined);
  if (!query.data) return query.isError ? <ErrorState message={errorMessage(query.error, t)} busy={query.isFetching} retry={() => void query.refetch()}/> : <ReportSkeleton kind="player"/>;
  const presentation = rating.data ? presentParticipationRating(query.data, analytics.data, rating.data) : analytics.data;
  const match = query.data;
  return <div className="pr-page">
    <RefreshStatus fetching={query.isFetching} error={query.error} retry={() => void query.refetch()}/>
    {(!rating.data || analytics.isError) && <AnalyticsNotice loading={analytics.isFetching} error={analytics.error} data={analytics.data} retry={() => void analytics.refetch()}/>}
    <PlayerReport ratingNotice={ranked && <ScoringNotice loading={rating.isFetching} error={rating.error} {...(rating.data ? { report: rating.data } : {})} retry={() => void rating.refetch()}/>}
      radarPanel={<AdaptiveRadar rating={rating.data} match={match} playerId={playerId}/>}
      comparison={<MatchPlayerComparison playerReport key={playerId} match={match} initialPlayerId={playerId} analytics={analytics.data} rating={rating.data}
        loading={analytics.isPending || (ranked && rating.isPending)} error={analytics.error ?? rating.error}/>}
      key={match.matchId + playerId} match={match} playerId={playerId} base={`/matches/${encodeURIComponent(match.matchId)}`}
      analyticsLoading={analytics.isPending || (ranked && rating.isPending)} momentsLoading={explanation.isPending || explanation.isFetching}
      momentsError={explanation.error} momentsRetry={() => void explanation.refetch()}
      {...(explanation.data ? { explanation: explanation.data } : {})} {...(presentation ? { analytics: presentation } : {})}/>
  </div>;
}
