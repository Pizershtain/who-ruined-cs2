import { useEffect, useRef, useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData, ReplayMetadata, StoredParticipationExplanation } from '@who-ruined/contracts';
import { playerPath, timeAtTick } from '../../entities/match/presentation.js';
import { Icon } from '../../shared/ui/Icon.js';
import { DetailsSkeleton, Skeleton } from '../../shared/ui/Skeleton.js';
import { ApiClientError } from '../../shared/api/transport.js';
import { errorMessage } from '../../shared/messages.js';
import { eventFitsRound, MatchReplay } from '../match-replay/index.js';

export function ImportantMoments({ match, report, base, playerId, loading = false, compact = false, replayRounds, error, retry }: {
  match: MatchData;
  report?: StoredParticipationExplanation;
  base: string;
  playerId?: string;
  loading?: boolean;
  compact?: boolean;
  replayRounds?: ReplayMetadata['rounds'] | undefined;
  error?: unknown;
  retry?: () => void;
}) {
  const { t, i18n } = useTranslation('player');
  const { t: matchText } = useTranslation('match');
  const [expandedMomentId, setExpandedMomentId] = useState<string | null>(null);
  const stage = useRef<HTMLDivElement>(null);
  const [visible, setVisible] = useState(false);
  const multiKillTitles: Partial<Record<number, string>> = {
    2: t('important-double-kill', { ns: 'player', defaultValue: 'Double kill' }),
    3: t('important-triple-kill', { ns: 'player', defaultValue: 'Triple kill' }),
    4: t('important-four-kill', { ns: 'player', defaultValue: 'Four kills' }),
    5: t('important-ace', { ns: 'player', defaultValue: 'Ace' })
  };
  const entries = playerId
    ? report?.players.find((player) => player.playerId === playerId)?.importantMoments
    : report?.importantMoments;
  // The backend orders verified moments by significance with a stable tie-break.
  const featured = entries?.slice(0, compact ? 3 : 1) ?? [];
  const remaining = entries?.slice(featured.length) ?? [];
  const count = new Intl.NumberFormat(i18n.resolvedLanguage);
  const seconds = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 });

  type Moment = NonNullable<typeof entries>[number];
  const canPlay = (moment: Moment) => !!replayRounds?.some(round => round.id === moment.roundId && eventFitsRound(moment.startTick, round));
  const active = compact ? entries?.find(item => item.id === expandedMomentId && canPlay(item)) ?? entries?.find(canPlay) : undefined;
  const activeId = active?.id;
  useEffect(() => {
    const node = stage.current;
    if (!node || !activeId || visible) return;
    if (typeof IntersectionObserver === 'undefined') { setVisible(true); return; }
    const observer = new IntersectionObserver(items => {
      if (items.some(item => item.isIntersecting)) {
        observer.disconnect();
        setVisible(true);
      }
    }, { rootMargin: '350px' });
    observer.observe(node);
    return () => observer.disconnect();
  }, [activeId, visible]);
  function renderMoment(moment: Moment) {
    const player = match.players.find((item) => item.id === moment.playerId);
    const time = match.tickRate ? timeAtTick(moment.startTick, match.tickRate) : null;
    const expanded = compact ? activeId === moment.id : expandedMomentId === moment.id;
    const title = moment.type === 'FAST_TRADE'
        ? t('important-fast-trade', { ns: 'player', defaultValue: 'Fast trade' })
        : moment.type === 'TRADE'
          ? t('important-trade', { ns: 'player', defaultValue: 'Confirmed trade' })
          : multiKillTitles[moment.killCount] ?? t('important-double-kill', { ns: 'player', defaultValue: 'Double kill' });
    if (compact) return <article className="mr-event mr-panel" key={moment.id}>
      <button type="button" disabled={!canPlay(moment)} aria-pressed={canPlay(moment) ? expanded : undefined} onClick={() => {
        setExpandedMomentId(moment.id);
        setVisible(true);
        stage.current?.scrollIntoView({ block: 'start', behavior: window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
      }}>
        <span><strong>{t('moment-round', 'Round {{round}}', { round: moment.roundOrdinal })}</strong>{canPlay(moment) && <small dir="ltr">{time ?? '—'}</small>}</span>
        <span><strong>{title}</strong><small><bdi>{player?.displayName || matchText('unnamed-player', 'Unnamed player')}</bdi> · ×{count.format(moment.killCount)}</small></span>
      </button>
    </article>;
    return <article className={`moment positive ${expanded ? 'with-replay' : ''}`} key={moment.id}>
      <p className="moment-what">{title}</p>
      <div className="moment-confidence"><strong>{moment.killCount > 1 ? `×${count.format(moment.killCount)}` : <Icon name="check" size={24}/>}</strong></div>
      <div className="moment-meta">
        {!playerId && player && <Link to={playerPath(base, player.id)}>{player.displayName}</Link>}
        <Link to={`${base}#rounds`}>{t('moment-round', 'Round {{round}}', { round: moment.roundOrdinal })}</Link>
        {time && <span dir="ltr">{time}</span>}
      </div>
      <small className="moment-facts">{moment.type === 'MULTI_KILL'
        ? t('important-multikill-summary', 'Enemies eliminated in this round: {{value}}.', { value: count.format(moment.killCount) })
        : moment.type === 'FAST_TRADE' && moment.tradeDelaySeconds !== null
          ? t('important-fast-trade-summary', 'Eliminated the opponent {{seconds}} seconds after a teammate died.', { seconds: seconds.format(moment.tradeDelaySeconds) })
          : t('important-trade-summary', 'Eliminated the opponent who killed a teammate.')}
        {moment.type === 'MULTI_KILL' && moment.tradeCount > 0 ? ` ${t('important-trade', { ns: 'player', defaultValue: 'Confirmed trade' })}.` : ''}</small>
      <button type="button" className="button secondary moment-replay-toggle" aria-expanded={expanded} onClick={() => setExpandedMomentId(expanded ? null : moment.id)}><Icon name={expanded ? 'close' : 'expand'} size={17}/>{expanded ? t('replay-close', 'Close reconstruction') : t('replay-open', 'View in 2D reconstruction')}</button>
      {expanded && <div className="moment-replay"><MatchReplay matchId={match.matchId} initialRoundId={moment.roundId} focusTick={moment.startTick} highlightedPlayerId={moment.playerId} tacticalMatch={match} compact/></div>}
    </article>;
  }

  return <section className="moments-section">
    {!compact && playerId && <div className="section-heading"><h2>{matchText('best-highlight', 'Best highlight')}</h2></div>}
    {!entries && loading ? <DetailsSkeleton/> :
      !entries && error instanceof ApiClientError && error.code === 'REPORT_NOT_READY' ? <div className="panel analytics-notice" role="status"><Skeleton className="skeleton-metric"/><span>{t('error-incomplete', 'The match analysis is not complete yet.')}</span></div> :
      !entries && error ? <div className="inline-alert" role="status"><Icon name="warning"/><p>{errorMessage(error, t)}</p>{retry && <button type="button" className="button secondary" onClick={retry}>{t('retry', 'Try again')}</button>}</div> :
      featured.length ? <>
        {active && <div className="replay-page moment-stage" ref={stage}>
          <div className="moment-caption">
            <span className="kit-eyebrow">{active.id === entries?.[0]?.id ? matchText('best-moment', 'Best moment') : matchText('moments', 'Key moments')}</span>
            <strong><bdi>{match.players.find(item => item.id === active.playerId)?.displayName || matchText('unnamed-player', 'Unnamed player')}</bdi>
              {' · '}{t('moment-round', 'Round {{round}}', { round: active.roundOrdinal })}</strong>
          </div>
          {visible ? <MatchReplay matchId={match.matchId} initialRoundId={active.roundId} focusTick={active.startTick}
            highlightedPlayerId={active.playerId} tacticalMatch={match}/> : <Skeleton className="replay-skeleton"/>}
        </div>}
        <div className={compact ? 'mr-grid' : 'moment-list'}>{featured.map(renderMoment)}</div>
        {remaining.length > 0 && <details className="highlight-disclosure" onToggle={event => {
          if (!event.currentTarget.open) setExpandedMomentId(id => featured.some(item => item.id === id) ? id : null);
        }}>
          <summary className="button secondary">
    {playerId || compact ? t('other-highlights', 'Other highlights') : matchText('moments', 'Key moments')}
    <Icon name="chevron" size={16}/>
          </summary>
          <div className={compact ? 'mr-grid' : 'moment-list'}>{remaining.map(renderMoment)}</div>
        </details>}
      </> :
      <div className="panel empty-state"><p>{playerId
        ? t('no-important-moments', 'No verified multi-kills or trades were found for this player.')
        : matchText('no-match-highlights', 'This match has no verified multi-kills or trades.')}</p></div>}
  </section>;
}

