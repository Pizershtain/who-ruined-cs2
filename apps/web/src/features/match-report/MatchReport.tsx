import { useState, type ReactNode } from 'react';
import { useReportRounds } from '../match-replay/index.js';
import { ReportView, useReportView } from './ReportView.js';
import { demoBuild } from '../../shared/env.js';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchBanStatus, MatchData, StoredParticipationExplanation } from '@who-ruined/contracts';
import type { MatchAnalytics } from '../../entities/match/types.js';
import { Awards } from '../participation-rating/index.js';
import { Scoreboard, type ScoreboardAwards } from './Scoreboard.js';
import { RoundHistory } from './RoundHistory.js';
import { Charts } from './Charts.js';
import { ImportantMoments } from '../important-moments/index.js';
import { ReportNav } from './ReportNav.js';
import { Sheet } from '../../shared/ui/Story.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { DetailsSkeleton } from '../../shared/ui/Skeleton.js';
import { mapCover } from '../../shared/map-art.js';
import { PlayerCard, PlayerDetails, Discipline } from './PlayerDetails.js';
import { ReportFields, reportTitle } from './ReportFields.js';
import './match-report.css';
import { MatchCover } from './MatchCover.js';
import { RecoveryNotice } from './RecoveryNotice.js';

export function MatchReport({ ratingNotice, ratingName, awardsPanel, scoreboardAwards, banStatus, scoreboardNotice, match, analytics, explanation, base, comparison, openStatistics = false, analyticsLoading = false, momentsLoading = false, momentsError, momentsRetry }: {
  ratingNotice?: ReactNode;
  ratingName?: string | undefined; awardsPanel?: ReactNode; scoreboardAwards?: ScoreboardAwards; match: MatchData; analytics?: MatchAnalytics;
  banStatus?: MatchBanStatus | undefined; scoreboardNotice?: ReactNode;
  explanation?: StoredParticipationExplanation; base: string; comparison?: (selectedId?: string) => ReactNode; openStatistics?: boolean;
  analyticsLoading?: boolean; momentsLoading?: boolean; momentsError?: unknown; momentsRetry?: () => void;
}) {
  const { t, i18n } = useTranslation('match');
  const [dialog, setDialog] = useState<'player' | 'bans' | 'fields' | null>(null);
  const view = useReportView();
  const location = useLocation();
  const replayRounds = useReportRounds(!demoBuild && base.startsWith('/matches/') ? match.matchId : undefined);
  const replayAvailable = replayRounds.length > 0;
  const [selectedId, select] = useState(() => {
    const id = new URLSearchParams(location.search).get('focusPlayer');
    return match.players.find(player => player.id === id)?.id;
  });
  const selected = match.players.find(player => player.id === (selectedId ?? scoreboardAwards?.mvpPlayerId)) ?? match.players[0];
  const metrics = selected && analytics?.players[selected.id];
  const rating = ratingName ?? t('rating', 'Rating');
  const { name, context } = reportTitle(match, i18n.resolvedLanguage, t('unknown-map', 'Unknown map'));
  const close = () => setDialog(null);
  const openPlayer = (id: string, sanctions = false) => {
    select(id);
    setDialog(sanctions ? 'bans' : 'player');
  };
  const fields = <ReportFields rating={match.quality === 'VALID' ? rating : null} player={selected?.displayName} metrics={metrics}/>;
  const showAwards = match.quality === 'VALID';
  const awards = t('awards-label', 'Match results');
  return <div className="match-view" {...view.bindings}>
    <div className="mr-crumb"><Link to="/analyze">{t('mr-reports', 'Reports')}</Link><span>/</span><bdi>{name}</bdi></div>
    <MatchCover replayAvailable={replayAvailable} match={match} name={name} context={context}/>
    <RecoveryNotice match={match} analytics={analytics} base={base}/>
    {showAwards && <section className="mr-section" id="awards">
      <div className="mr-heading"><div><h2>{awards}</h2><p>{t('mr-rating-hint', 'Participation rating for this match. The rating does not establish intent or blame.')}</p></div>
        <ShareButton context={context} title={awards} label={t('mr-share-results', 'Share results')} image={mapCover(match.map)}/>
      </div>
      {analyticsLoading && !analytics?.activeRating ? <DetailsSkeleton/> : <div className="mr-grid mr-awards">
        <Awards rating={rating} match={match} {...(analytics ? { analytics } : {})} base={base}/>{awardsPanel}
      </div>}
      {ratingNotice && <details className="mr-charts" data-share-exclude=""><summary>{t('rating-coverage', 'Rating coverage')}</summary>{ratingNotice}</details>}
    </section>}
    <ReportView view={view}>
      <button type="button" className="mr-link" aria-haspopup="dialog" onClick={() => setDialog('fields')}>
        <img alt="" src="/who-ruined/ui/info.svg"/>{t('metric-guide', 'What do these metrics mean?')}
      </button>
    </ReportView>
    {!view.carousel && <ReportNav initialSection={openStatistics ? 'statistics' : undefined} ready={!analyticsLoading && !momentsLoading} sections={[
      ['overview', t('nav-overview', 'Overview'), t('report', 'Match report')],
      showAwards && ['awards', t('nav-results', 'Results'), awards],
      ['scoreboard', t('nav-table', 'Table'), t('scoreboard', 'Player scoreboard')],
      ['rounds', t('round-history-short', 'Rounds')],
      selected && ['progress', t('nav-progress', 'Progress'), t('mr-progress', '{{name}}’s game', { name: selected.displayName || t('unnamed-player', 'Unnamed player') })],
      selected && ['metrics', t('statistics', 'Statistics'), t('mr-stats', 'Player stats')],
      ['discipline', t('mr-discipline', 'Discipline')],
      comparison ? ['statistics', t('nav-comparison', 'Comparison'), t('comparison', 'Player comparison')] : ['statistics', t('statistics', 'Statistics')],
      ['moments', t('nav-moments', 'Moments'), t('moments', 'Key moments')],
      ['fields', t('mr-fields', 'Report fields')],
    ]}/>}
    <Scoreboard selectPlayer={select} selectedPlayerId={selected?.id} match={match} loading={analyticsLoading} analytics={analytics} awards={showAwards ? scoreboardAwards : undefined} base={base} banStatus={banStatus} notice={scoreboardNotice}
      context={context} rating={rating} openPlayer={openPlayer} openFields={() => setDialog('fields')}/>
    <section className="mr-section" id="rounds">
      <div className="mr-heading"><div><h2>{t('round-history-short', 'Rounds')}</h2>{replayAvailable && <p>{t('mr-rounds-hint', 'Select a round to see the score and open the replay.')}</p>}</div></div>
      <RoundHistory match={match} replayRounds={!view.carousel || view.slide === 1 ? replayRounds : undefined}/>
    </section>
    {selected && <PlayerDetails replayAvailable={replayAvailable} rating={rating} match={match} player={selected} metrics={metrics} loading={analyticsLoading} select={select} open={openPlayer}/>}
    <Discipline match={match} analytics={analytics} loading={analyticsLoading} open={openPlayer}/>
    <section className="mr-section" id="statistics">
      {comparison?.(selectedId ?? (openStatistics ? undefined : selected?.id))}
      <details className="mr-charts"><summary>{t('statistics', 'Statistics')}</summary>
        <Charts match={match} loading={analyticsLoading} {...(analytics ? { analytics } : {})}/>
      </details>
    </section>
    <section className="mr-section" id="moments">
      <div className="mr-heading"><div><h2>{t('moments', 'Key moments')}</h2>{replayAvailable && <p>{t('mr-moments-hint', 'Select a timestamp to replay the event.')}</p>}</div></div>
      <ImportantMoments replayRounds={!view.carousel || view.slide === 3 ? replayRounds : undefined} compact match={match} {...(explanation ? { report: explanation } : {})} base={base} loading={momentsLoading} error={momentsError} {...(momentsRetry ? { retry: momentsRetry } : {})}/>
    </section>
    <section className="mr-section" id="fields">
      <div className="mr-heading"><h2>{t('mr-fields', 'Report fields')}</h2></div>
      {fields}
    </section>
    {dialog === 'fields' ? <Sheet title={t('metric-guide', 'What do these metrics mean?')} className="mr-dialog mr-dialog-fields" onClose={close}>{fields}</Sheet>
      : dialog && selected && <PlayerCard match={match} player={selected} metrics={metrics} base={base} context={context} rating={rating}
        close={close} bans={dialog === 'bans'} showBans={() => setDialog('bans')}/>}
  </div>;
}

