import type { ReactNode } from 'react';
import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData, MatchEvent, StoredParticipationExplanation } from '@who-ruined/contracts';
import type { TFunction } from 'i18next';
import type { MatchAnalytics } from '../../entities/match/types.js';
import { finalScore, playerEvents, teamOutcome, timeAtTick } from '../../entities/match/presentation.js';
import { playerProfilePath, steamProfileUrl } from '../../entities/match/player.js';
import { demoBuild } from '../../shared/env.js';
import { ImportantMoments } from '../important-moments/index.js';
import { useReportRounds } from '../match-replay/index.js';
import { Charts, ReportFields, ReportNav, ReportView, useReportView, useMatchFormat } from '../match-report/index.js';
import { RatingExplanation } from '../rating-explanation/index.js';
import { Sheet } from '../../shared/ui/Story.js';
import { PlayerBanStatus } from '../match-bans/index.js';
import { displayMapName, handleBackgroundError, useReportBackground, mapCover, mapIcon } from '../../shared/map-art.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { PlayerSplitsView } from './PlayerSplitsView.js';
import { RatingSummary } from './RatingSummary.js';
import './player.css';
import { ErrorState, Unavailable } from '../../shared/ui/States.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import { PlayerMetrics } from './PlayerMetrics.js';
import { ParticipationCoverage } from './ParticipationCoverage.js';
import { EventDetails } from './EventDetails.js';

function eventLabel(event: MatchEvent, playerId: string, t: TFunction): string {
  if (event.kind === 'PLAYER_DEATH' || event.kind === 'PLAYER_DEATH_NONLIVE') {
    if (event.targetId === playerId) return t('recorded-death', 'Recorded death');
    if (event.assisterId === playerId) return t('recorded-assist', 'Recorded assist');
    return event.attrs.friendlyFire === true ? t('recorded-teamkill', 'Recorded team kill') : t('recorded-kill', 'Recorded elimination');
  }
  switch (event.kind) {
    case 'PLAYER_HURT': return t('recorded-damage', 'Recorded damage');
    case 'PLAYER_BLIND': return t('recorded-flash', 'Recorded flash');
    case 'BOMB_PLANTED': return t('recorded-plant', 'Bomb planted');
    case 'BOMB_DEFUSED': return t('recorded-defuse', 'Bomb defused');
    case 'BOMB_EXPLODED': return t('recorded-explosion', 'Bomb exploded');
    case 'ECONOMY_SNAPSHOT': return t('recorded-equipment', 'Equipment recorded');
    default: return t('recorded-event', 'Recorded event');
  }
}
export function PlayerReport({ ratingNotice, radarPanel, comparison, match, playerId, base, analytics, explanation, analyticsLoading = false, momentsLoading = false, momentsError, momentsRetry }: { ratingNotice?: ReactNode; radarPanel?: ReactNode; comparison?: ReactNode; match: MatchData; playerId: string; base: string; analytics?: MatchAnalytics; explanation?: StoredParticipationExplanation; analyticsLoading?: boolean; momentsLoading?: boolean; momentsError?: unknown; momentsRetry?: () => void }) {
  const { t, i18n } = useTranslation('player');
  const { t: tm } = useTranslation('match');
  const [factCategory, setFactCategory] = useState('');
  const [roundId, setRoundId] = useState('');
  const [visible, setVisible] = useState(30);
  const [dialog, setDialog] = useState<'rating' | 'fields' | null>(null);
  const format = useMatchFormat();
  const view = useReportView();
  const live = !demoBuild && base.startsWith('/matches/');
  const replayRounds = useReportRounds(live ? match.matchId : undefined);
  const replayAvailable = replayRounds.length > 0;
  const cover = useReportBackground(match.map);
  const player = match.players.find((item) => item.id === playerId);
  if (!player) return <div className="pr-missing">
    <ErrorState message={t('not-found', 'This player is not in this match.')}/>
    <Link className="button primary" to={base}>{t('back', 'Back to match report')}</Link>
  </div>;
  const team = match.teams.find((item) => item.id === player.teamId);
  const steam = steamProfileUrl(player.steamId);
  const profile = !demoBuild && base.startsWith('/matches/') ? playerProfilePath(player.steamId) : null;
  const outcome = teamOutcome(match, player.teamId);
  const metrics = analytics?.players[playerId];
  const factEvents = new Set(metrics?.analytics?.facts.filter(fact => fact.category === factCategory).map(fact => fact.eventId));
  const events = playerEvents(match, playerId).filter((event) => (!roundId || event.roundId === roundId) && (!factCategory || factEvents.has(event.id))).sort((a, b) => a.tick - b.tick);
  const number = (value: number | null | undefined, digits = 1) => value == null ? '—' : new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: digits }).format(value);
  const pending = analyticsLoading && !analytics;
  const score = match.teams.map(item => number(finalScore(match, item.id), 0)).join(' : ');
  const mapName = displayMapName(match.map);
  const name = player.displayName || t('unnamed', 'Unnamed player');
  const icon = mapIcon(match.map);
  const title = t('player-overview', 'Player summary');
  const rounds = metrics?.analytics?.roundsPlayed;
  const coverage = metrics?.ratingCoverage;
  const ranked = match.quality === 'VALID';
  const rating = ranked ? metrics?.rating : null;
  const version = rating ? ('ROUND_IMPACT' in rating.finalAttribution ? 'H3' : 'H2') : tm('rating', 'Rating');
  const explanationRow = explanation?.players.find(item => item.playerId === playerId);
  const close = () => setDialog(null);
  const availabilityLabel = () => {
    switch (metrics?.ratingAvailability) {
      case 'PARTICIPATION_ABSENT_GT_2_ROUNDS': return t('rating-absent', 'Player was absent for too many verified rounds.');
      case 'PARTICIPATION_EVIDENCE_UNKNOWN': return t('rating-evidence-unknown', 'Participation evidence is unknown.');
      case 'PARTIAL_COVERAGE_INSUFFICIENT': return t('rating-partial-insufficient', 'Partial round coverage is insufficient.');
      case 'WITHHELD_INSUFFICIENT_VERIFIED_EXPOSURE': return t('rating-exposure-insufficient', 'There is not enough verified exposure.');
      case 'UNKNOWN_APPLICABILITY': return t('rating-applicability-unknown', 'Rating applicability is unknown.');
      default: return t('rating-unavailable', 'The active rating is unavailable.');
    }
  };
  const isMvp = match.quality === 'VALID' && analytics?.mvp.state === 'available' && analytics.mvp.playerId === playerId;
  const isWhoRuined = match.quality === 'VALID' && analytics?.whoRuined.state === 'available' && analytics.whoRuined.playerId === playerId;
  const stats = [
    { title: 'K / D / A', value: [metrics ? metrics.kills : player.scoreboard?.kills, metrics ? metrics.deaths : player.scoreboard?.deaths, metrics ? metrics.assists : player.scoreboard?.assists].map(item => number(item, 0)).join(' / '),
      hint: rounds == null ? team?.label : tm('round-count', '{{count}} rounds', { count: rounds, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' }) },
    ...(ranked ? [{ title: version, value: format.value('rating', rating?.value),
      hint: rating ? t('overall-rank', 'Overall rank') + ' · ' + number(rating.rank, 0) : availabilityLabel() }] : []),
    { title: 'ADR', value: format.value('adr', metrics?.adr), hint: tm('mr-adr', 'Average damage to opponents per counted round.') },
    { title: 'KAST', value: format.value('kast', metrics?.kast),
      hint: rounds == null ? null : number(metrics?.analytics?.kastRounds) + ' / ' + number(rounds) },
  ];
  return <article className="pr-report" {...view.bindings}>
    <nav className="pr-crumbs"><Link to="/analyze">{t('player-reports', 'Reports')}</Link><span>/</span><Link to={base}>{match.map ? mapName : tm('report', 'Match report')}</Link><span>/</span><bdi>{name}</bdi></nav>
    <header id="player-cover" className="pr-cover pr-surface" data-share-block="">
      <div>
        <p className="kit-eyebrow">{t('eyebrow', 'Player · this match only')}</p>
        <div className="pr-identity"><h1><bdi>{name}</bdi></h1>
          {rating && <div><small>{tm('rating', 'Rating')} {version}</small><strong dir="ltr">{format.value('rating', rating.value)}</strong></div>}
        </div>
        <div className="pr-inline">
          <span>{mapName}</span><bdi dir="ltr">{score}</bdi><span>{team?.label ?? '—'}</span>
          <strong data-result={outcome}>{outcome === 'win' ? t('won', 'Victory') : outcome === 'loss' ? t('lost', 'Defeat') : outcome === 'draw' ? t('draw', 'Draw') : t('unknown-result', 'Result unconfirmed')}</strong>
          {isMvp && <strong>{t('mvp', 'Match MVP')}</strong>}{isWhoRuined && <strong>{t('who-ruined', 'Who Ruined')}</strong>}
        </div>
        {(profile || steam) && <div className="pr-actions">{profile && <Link to={profile}>{t('persistent-profile', 'Player profile')}</Link>}
          {steam && <a href={steam} target="_blank" rel="noreferrer">{t('steam', 'Steam profile')} ↗</a>}
        </div>}
        <div className="pr-actions">
          <Link className="button primary" to={base}>{t('back', 'Back to match report')}</Link>
          <ShareButton context={name} title={title} image={mapCover(match.map)}/>
        </div>
      </div>
      {cover && <figure><img src={cover} onError={handleBackgroundError} alt="" fetchPriority="high"/><figcaption>{icon && <img src={icon} width="24" height="24" alt=""/>}{match.map}</figcaption></figure>}
    </header>
    <section id="player-overview">
      <header className="pr-heading"><div><h2>{title}</h2><p><bdi>{name}</bdi> · {t('adaptive-match', 'Whole match')}</p></div><ShareButton context={name} title={title}/></header>
      <div className="pr-stats" data-ranked={ranked}>{stats.map(item => <article className="pr-surface" key={item.title}>
        <span>{item.title}</span><strong dir="ltr">{pending ? <Skeleton className="skeleton-metric"/> : item.value}</strong>{!pending && <small>{item.hint}</small>}
      </article>)}</div>
    </section>
    {dialog === 'rating' && <Sheet className="mr-dialog pr-rating-detail" title={t('rating-explanation-title', 'How the rating was formed')} onClose={close}>
      <RatingSummary detail name={name} rating={rating} pending={pending} reason={availabilityLabel()}/>
      <p className="mr-note">{tm('mr-rating-hint', 'Participation rating for this match. The rating does not establish intent or blame.')}</p>
      {(explanationRow?.rating || momentsLoading || momentsError != null) && <RatingExplanation match={match} base={base}
        {...(explanationRow ? { player: explanationRow } : {})} loading={momentsLoading} error={momentsError}
        {...(momentsRetry ? { retry: momentsRetry } : {})}/>}
    </Sheet>}
    {dialog === 'fields' && <Sheet className="mr-dialog mr-dialog-fields" title={tm('metric-guide', 'What do these metrics mean?')} onClose={close}>
      <bdi>{name}</bdi>
      <dl className="mr-values">
        <div><dt>{tm('metrics-rounds', 'Counted rounds')}</dt><dd>{format.number(rounds)}</dd></div>
        <div><dt>ADR</dt><dd dir="ltr">{format.value('damage', metrics?.damage)} ÷ {format.number(rounds)} · {format.value('adr', metrics?.adr)}</dd></div>
        <div><dt>{tm('metrics-kast-rounds', 'KAST rounds')}</dt><dd dir="ltr">{format.number(metrics?.analytics?.kastRounds)} / {format.number(rounds)}</dd></div>
        <div><dt>KAST</dt><dd>{format.value('kast', metrics?.kast)}</dd></div>
      </dl>
      <ReportFields rating={ranked ? version : null} player={name} metrics={metrics}/>
    </Sheet>}
    <details className="pr-coverage"><summary>{t('rating-coverage', 'Verified coverage')}</summary>
      {coverage ? <dl className="detail-stats">
        <div><dt>{t('verified-rounds', 'Verified rounds')}</dt><dd>{number(coverage.verifiedRounds, 0)}</dd></div>
        <div><dt>{t('partial-rounds', 'Partial rounds')}</dt><dd>{number(coverage.partialRounds, 0)}</dd></div>
        <div><dt>{t('unknown-rounds', 'Unknown rounds')}</dt><dd>{number(coverage.unknownRounds, 0)}</dd></div>
        <div><dt>{t('absent-rounds', 'Absent full rounds')}</dt><dd>{number(coverage.absentFullRounds, 0)}</dd></div>
      </dl> : <Unavailable/>}<ParticipationCoverage metrics={metrics}/>
      {rating && ratingNotice}
    </details>
    {!rating && ratingNotice}
    {live && <PlayerBanStatus inline matchId={match.matchId} player={player}/>}
    <ReportView player view={view}>
      {ranked && <button className="mr-link" type="button" aria-haspopup="dialog" onClick={() => setDialog('rating')}>
        <img alt="" src="/who-ruined/ui/info.svg"/>{t('rating-explanation-title', 'How the rating was formed')}
      </button>}
      <button className="mr-link" type="button" aria-haspopup="dialog" onClick={() => setDialog('fields')}>{tm('metric-guide', 'What do these metrics mean?')}</button>
    </ReportView>
    {!view.carousel && <ReportNav player ready={!analyticsLoading && !momentsLoading} sections={[
      ['player-cover', tm('nav-overview', 'Overview'), name],
      ['player-overview', tm('nav-results', 'Results'), title],
      !!radarPanel && ['player-radar', tm('nav-radar', 'Radar'), t('radar-title', 'Player radar')],
      ranked && ['player-rating', tm('rating', 'Rating'), t('active-rating', 'Active participation rating')],
      ['player-sides', tm('nav-sides', 'Sides'), t('player-sides', 'CT and T performance')],
      ['player-timeline', tm('rounds', 'Rounds'), t('player-timeline', 'Round by round')],
      ['player-events', tm('nav-events', 'Events'), t('events', 'Demo event log')],
      ['player-statistics', tm('statistics', 'Statistics'), tm('mr-stats', 'Player stats')],
      !!comparison && ['player-comparison', tm('nav-comparison', 'Comparison'), tm('comparison', 'Player comparison')],
    ]}/>}
    {radarPanel}
    {ranked && <RatingSummary name={name} rating={rating} pending={pending} reason={availabilityLabel()}/>}
    <PlayerSplitsView replayAvailable={replayAvailable} match={match} player={player} metrics={metrics} pending={analyticsLoading} base={base}/>
    <section id="player-events">
      <header className="pr-heading"><div><h2>{t('events', 'Demo event log')}</h2><p>{t('facts', 'Recorded facts')}</p></div><ShareButton context={name} title={t('events', 'Demo event log')}/></header>
      <ImportantMoments replayRounds={!view.carousel || view.slide === 1 ? replayRounds : undefined} compact match={match} base={base} playerId={playerId} loading={momentsLoading} error={momentsError} {...(momentsRetry ? { retry: momentsRetry } : {})} {...(explanation ? { report: explanation } : {})}/>
    </section>
    <PlayerMetrics rating={ranked ? version : null} name={name} metrics={metrics} loading={pending}/>
    <details className="pr-archive"><summary>{t('player-history', 'Charts and event log')}</summary>
    <Charts match={{ ...match, players: [player] }} loading={analyticsLoading} {...(analytics ? { analytics } : {})}/>
    <section className="panel event-panel"><div className="section-heading"><div><p className="eyebrow">{t('facts', 'Recorded facts')}</p><h2>{t('events', 'Demo event log')}</h2></div><label className="select-label"><span className="sr-only">{t('filter-round', 'Filter by round')}</span><select value={roundId} onChange={(event) => { setRoundId(event.target.value); setVisible(30); }}><option value="">{t('all-rounds', 'All rounds')}</option>{match.rounds.map((round) => <option key={round.id} value={round.id}>{t('round', 'Round {{round}}', { round: round.ordinal })}</option>)}</select></label></div>
      <p className="data-note">{t('events-note', 'These are parsed events, not tactical judgements. Timecodes are absolute demo time, not video clips.')}</p>
      {metrics?.analytics && <div className="metric-tabs" role="group" aria-label={tm('metrics-fact-category', 'Fact category')}>{[
        { id: '', label: tm('metrics-all-events', 'All events') },
        { id: 'POSITIVE_CONTRIBUTION', label: tm('metrics-positive', 'Positive contributions') },
        { id: 'ERROR', label: tm('metrics-team-harm', 'Recorded team harm') },
        { id: 'NEUTRAL', label: tm('metrics-neutral', 'Neutral facts') },
      ].map(item => <button type="button" className="button secondary" key={item.id} aria-pressed={factCategory === item.id} onClick={() => { setFactCategory(item.id); setVisible(30); }}>{item.label}</button>)}</div>}
      {!events.length ? <div className="empty-state"><p>{t('no-events', 'No recorded events match this selection.')}</p>{roundId && <button className="button secondary" onClick={() => setRoundId('')}>{t('all-rounds', 'All rounds')}</button>}</div> :
        <ol className="event-list content-reveal" key={roundId}>{events.slice(0, visible).map((event) => <li key={event.id}><span className="event-tick">{replayRounds.some(round => round.id === event.roundId) ? timeAtTick(event.tick, match.tickRate) ?? '—' : '—'}</span><span><strong>{eventLabel(event, playerId, t)}</strong><EventDetails event={event}/><small>{t('round', 'Round {{round}}', { round: match.rounds.find((round) => round.id === event.roundId)?.ordinal ?? '—' })}{event.kind === 'PLAYER_DEATH_NONLIVE' ? ' · ' + t('non-live', 'Outside live round phase') : ''}</small></span><span className="event-target">{match.players.find((item) => item.id === (event.actorId === playerId ? event.targetId : event.actorId))?.displayName ?? '—'}</span></li>)}</ol>}
      {events.length > visible && <button className="button secondary" onClick={() => setVisible(visible + 30)}>{t('more-events', 'Show more events')}</button>}
    </section>
    </details>
    {comparison && <section id="player-comparison">{comparison}</section>}
  </article>;
}

