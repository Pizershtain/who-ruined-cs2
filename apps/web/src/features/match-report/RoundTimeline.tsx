import type { ReplayMetadata } from '@who-ruined/contracts';
import { useReportSearch } from '../../entities/match/ScopePicker.js';
import { useEffect, useMemo, useRef, type KeyboardEvent } from 'react';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData } from '@who-ruined/contracts';
import type { PlayerMetrics } from '../../entities/match/types.js';
import { demoBuild } from '../../shared/env.js';
import { mapCover } from '../../shared/map-art.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { DetailsSkeleton } from '../../shared/ui/Skeleton.js';
import { replayPath } from '../match-replay/index.js';
import { reportTitle, useMatchFormat } from './ReportFields.js';
import './round-timeline.css';

type Props = {
  match: MatchData; player: MatchData['players'][number]; metrics: PlayerMetrics | undefined; pending: boolean;
  playerReport?: boolean; replayRounds?: ReplayMetadata['rounds'] | undefined; select?: (id: string) => void;
};

/** Points are per-round kills. All four summary values are cumulative API snapshots. */
export function RoundTimeline({ match, player, metrics, pending, playerReport, replayRounds, select }: Props) {
  const { t, i18n } = useTranslation('match');
  const { pathname, search } = useLocation();
  const update = useReportSearch();
  const ids = new URLSearchParams(search).getAll('timelineRound');
  const picked = ids.length === 1 ? ids[0] : undefined;
  const setPicked = (id: string | undefined) => update({ timelineRound: id, ...(!playerReport ? { focusPlayer: player.id } : {}) });
  const rail = useRef<HTMLDivElement>(null);
  const drag = useRef<{ start: number; index: number } | null>(null);
  const wheelAt = useRef(-Infinity);
  const format = useMatchFormat();
  const title = reportTitle(match, i18n.resolvedLanguage, t('unknown-map', 'Unknown map'));
  const name = player.displayName || t('unnamed-player', 'Unnamed player');
  const heading = t('mr-progress', '{{name}}’s game', { name });
  const disconnects = useMemo(() => {
    const ids = new Set<string>();
    if (playerReport) {
      for (const event of match.events) {
        if (event.kind === 'PLAYER_DISCONNECT' && event.actorId === player.id) ids.add(event.roundId);
      }
    }
    return ids;
  }, [match.events, player.id, playerReport]);
  const disconnectLabel = t('mr-player-disconnected', 'Player disconnected during this round');
  // Splits only cover counted rounds. The player timeline also shows rounds without a snapshot.
  const snapshots = new Map(metrics?.analytics?.splits?.timeline.map(row => [row.roundId, row]));
  const points = match.rounds.flatMap(round => {
    const row = snapshots.get(round.id);
    return playerReport || row ? [{ row, round, disconnected: disconnects.has(round.id) }] : [];
  });
  const current = points.findIndex(item => item.round.id === picked);
  const index = current < 0 ? points.length - 1 : current;
  const point = points[index];
  const section = playerReport ? 'player-timeline' : 'progress';
  const params = new URLSearchParams();
  if (!playerReport) params.set('focusPlayer', player.id);
  if (point) params.set('timelineRound', point.round.id);
  const side = point?.round.sideByTeamId[player.teamId];
  const score = match.teams.map(team => format.number(point?.round.scoreAfter[team.id])).join(' : ');

  useEffect(() => {
    const node = rail.current;
    if (!node) return;
    const reveal = () => {
      const selected = node.querySelector<HTMLElement>('[aria-pressed=true]');
      if (!selected || !node.clientWidth) return;
      const bounds = node.getBoundingClientRect();
      const rect = selected.getBoundingClientRect();
      if (rect.left < bounds.left || rect.right > bounds.right) {
        node.scrollBy({ left: rect.left - bounds.left + (rect.width - bounds.width) / 2, behavior: 'instant' });
      }
    };
    reveal();
    const observer = new ResizeObserver(reveal);
    observer.observe(node);
    const wheel = (event: WheelEvent) => {
      if (event.ctrlKey || event.metaKey) return;
      const delta = Math.abs(event.deltaX) > Math.abs(event.deltaY)
        ? event.deltaX * (document.documentElement.dir === 'rtl' ? -1 : 1) : event.deltaY;
      const button = node.querySelector<HTMLElement>('[aria-pressed=true]');
      const next = delta < 0 ? button?.previousElementSibling : button?.nextElementSibling;
      if (!delta || !(next instanceof HTMLButtonElement)) return;
      event.preventDefault();
      if (event.timeStamp - wheelAt.current < 100) return;
      wheelAt.current = event.timeStamp;
      if (node.contains(document.activeElement)) next.focus({ preventScroll: true });
      next.click();
    };
    node.addEventListener('wheel', wheel, { passive: false });
    return () => {
      observer.disconnect();
      node.removeEventListener('wheel', wheel);
    };
  }, [index, player.id]);

  function move(event: KeyboardEvent<HTMLButtonElement>, from: number) {
    const rtl = document.documentElement.dir === 'rtl';
    const dest = event.key === 'Home' ? 0 : event.key === 'End' ? points.length - 1
      : event.key === 'ArrowLeft' ? from + (rtl ? 1 : -1)
        : event.key === 'ArrowRight' ? from + (rtl ? -1 : 1) : null;
    if (dest === null) return;
    event.preventDefault();
    const target = points[dest];
    if (!target) return;
    setPicked(target.round.id);
    rail.current?.querySelectorAll('button')[dest]?.focus({ preventScroll: true });
  }

  const totals = t('mr-accumulated', 'Since the start of the match');
  const summary = point?.row && [
    ['K / D / A', format.kda(point.row), totals],
    ['ADR', format.value('adr', point.row.adr), t('mr-average-round', 'Average per round')],
    [t('he-damage', 'HE damage'), format.value('heDamage', point.row.heDamage), totals],
    [t('mr-hs', 'Headshots'), format.number(point.row.headshots), totals],
  ];
  return <section id={section} className={playerReport ? 'wr-timeline' : 'mr-section wr-timeline'} aria-labelledby={section + '-title'}>
    <div className="mr-heading">
      <div><h2 id={section + '-title'}>{heading}</h2><p>{title.name} · {t('mr-progress-hint', 'Cumulative stats at the end of each selected round.')}</p></div>
      <div className="mr-actions" data-share-exclude="">
        {select && <select className="mr-player-select" aria-label={t('select-player', 'Select player')} value={player.id} onChange={event => select(event.target.value)}>
          {match.players.map(item => <option key={item.id} value={item.id}>{item.displayName || t('unnamed-player', 'Unnamed player')}</option>)}
        </select>}
        {point && !demoBuild && <ShareButton context={[title.name, t('round', { ns: 'player', defaultValue: 'Round {{round}}', round: point.round.ordinal }), score].join(' · ')} title={heading}
          image={mapCover(match.map)} url={pathname + '?' + params.toString() + '#' + section}/>}
      </div>
    </div>
    {point ? <>
      <div className="mr-panel mr-card">
        <div className="wr-timeline-heading">
          <strong aria-live="polite">{playerReport
            ? t('round-label', 'Round {{round}}', { round: format.number(point.round.ordinal) })
            : t('replay-round-position', 'Round {{round}} of {{total}}', {
            round: format.number(point.round.ordinal), total: format.number(match.rounds.length),
          })}{(side === 'CT' || side === 'T') && <> · <bdi>{side}</bdi></>}
            {point.disconnected && <> · {disconnectLabel}</>}
            {point.row?.partial && <> · {t('partial', 'Partial data')}</>}</strong>
          <bdi className="mr-chip" dir="ltr">{score || '—'}</bdi>
        </div>
        <div className="wr-timeline-track" data-share-wrap="" ref={rail} role="group" aria-label={heading}
          onPointerDown={event => {
            if (event.isPrimary && event.button === 0) drag.current = { start: event.clientX, index };
          }}
          onPointerMove={event => {
            if (!event.isPrimary || !drag.current || !event.buttons) return;
            const dx = (drag.current.start - event.clientX) * (document.documentElement.dir === 'rtl' ? -1 : 1);
            if (Math.abs(dx) < 10) return;
            const target = event.currentTarget;
            target.setPointerCapture(event.pointerId);
            const width = target.firstElementChild?.getBoundingClientRect().width || 40;
            const next = drag.current.index + Math.round(dx / width);
            setPicked(points[Math.max(0, Math.min(points.length - 1, next))]?.round.id);
          }}
          onPointerUp={() => { drag.current = null; }}
          onPointerCancel={() => { drag.current = null; }}>
          {points.map(({ row, round, disconnected }, i) => <button key={round.id} type="button" aria-pressed={i === index}
            title={disconnected ? disconnectLabel : undefined}
            tabIndex={i === index ? 0 : -1} aria-label={t('round-label', 'Round {{round}}', { round: round.ordinal }) +
              ' · ' + t('mr-kills', 'Kills') + ' ' + format.number(row?.roundKills) + (disconnected ? ' · ' + disconnectLabel : '')}
            onKeyDown={event => move(event, i)} onClick={() => setPicked(round.id)}>
            {disconnected && <svg className="wr-timeline-disconnect" aria-hidden="true" viewBox="0 0 24 24"
              fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round">
              <path d="M3 3l18 18M2 8a16 16 0 0 1 3-2M9 4.3A16 16 0 0 1 22 8M5 12a11 11 0 0 1 4-2.2M14 9.2a11 11 0 0 1 5 2.8M8.5 16a5 5 0 0 1 6-1M12 20h.01"/>
            </svg>}
            <span>{row?.roundKills == null ? '—' : row.roundKills > 12 ? format.number(row.roundKills)
              : Array.from({ length: row.roundKills }, (_, j) => <i key={j}/>)}</span>
            <b>{format.number(round.ordinal)}</b>
          </button>)}
        </div>
        <div className="wr-timeline-step" data-share-exclude="">
          <button type="button" disabled={!index} aria-label={t('replay-prev-round', 'Previous round')}
            onClick={() => setPicked(points[index - 1]?.round.id)}>←</button>
          <span>{t('mr-timeline-hint', 'Scroll or select a round. Each dot represents one kill.')}</span>
          <button type="button" disabled={index === points.length - 1} aria-label={t('replay-next-round', 'Next round')}
            onClick={() => setPicked(points[index + 1]?.round.id)}>→</button>
        </div>
      </div>
      {summary ? <div className="wr-timeline-summary">
        {summary.map(([label, value, caption]) => <article key={label} className="mr-card mr-panel">
          <span>{label}</span><bdi dir="ltr">{value}</bdi><small>{caption}</small>
        </article>)}
      </div> : pending ? <DetailsSkeleton/> : <p className="mr-note">{t('unavailable', { ns: 'translation', defaultValue: 'Not available yet' })}</p>}
      {replayRounds?.some(round => round.id === point.round.id) && !demoBuild && <Link className="mr-link" data-share-exclude=""
        to={replayPath(match.matchId, { roundId: point.round.id, tick: point.round.startTick, playerId: player.id })}>
        {t('replay-open-page', 'Open 2D replay')} ↗
      </Link>}
    </> : pending ? <DetailsSkeleton/> : <p className="mr-note">{t('mr-progress-empty', 'Round-by-round stats are unavailable for this player.')}</p>}
  </section>;
}
