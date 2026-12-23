import { useEffect, useMemo, useRef, useState } from 'react';
import { useRoleLabels } from '../../entities/match/role-labels.js';
import { useReportSearch } from '../../entities/match/ScopePicker.js';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { useQuery } from '@tanstack/react-query';
import { useTranslation } from 'react-i18next';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import {
  adaptivePlayerStyleSchema, adaptiveRadarMinimumSideRounds, playerStyleScopeSchema,
  type AdaptivePlayerStyle, type MatchData, type PlayerStyleScope, type StoredParticipationRating,
} from '@who-ruined/contracts';
import { EvidenceLinks } from '../../entities/match/EvidenceLinks.js';
import { ApiClientError, publishedRequest, publicationOf } from '../../shared/api/transport.js';
import { RefreshStatus } from '../../shared/ui/States.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import { errorMessage } from '../../shared/messages.js';
import { eventFitsRound, replayPath, useReportRounds } from '../match-replay/index.js';
import { PlayerRadar } from '../participation-rating/index.js';
import { createStyleLabels, formatStyleValue, styleCategory, styleFormula, styleReason } from './adaptive-radar-labels.js';
import { styleVocabulary } from './adaptive-radar-vocabulary.js';
import { explainStyleCalculation } from './adaptive-radar-calculations.js';
import './adaptive-radar.css';

type Datum = AdaptivePlayerStyle['metrics'][number];
type StyleAxis = AdaptivePlayerStyle['axes'][number];
type AxisRow = { axis: StyleAxis; datum: Datum; label: string; value: string };
type MatchPlayer = { match: MatchData; playerId: string };

function useStyle({ match, playerId }: MatchPlayer, scope: PlayerStyleScope, enabled: boolean) {
  return useQuery({
    queryKey: ['adaptive-player-style', match.matchId, match.fileSha256, playerId, scope, publicationOf(match)],
    enabled,
    staleTime: 60_000,
    retry: false,
    queryFn: async ({ signal }) => {
      const matchPath = '/api/v1/matches/' + encodeURIComponent(match.matchId);
      const path = matchPath + '/players/' + encodeURIComponent(playerId) + '/style?scope=' + scope + '&roles=1';
      const style = await publishedRequest(path, { signal }, adaptivePlayerStyleSchema, publicationOf(match));
      if (style.matchId !== match.matchId || style.playerId !== playerId || style.scope !== scope || style.sourceBinding.fileSha256 !== match.fileSha256) {
        throw new ApiClientError('INVALID_RESPONSE');
      }
      return style;
    },
  });
}

const frame = { width: 640, height: 456, x: 320, y: 228, radius: 138 };
function point(i: number, length: number, radius: number) {
  const angle = 2 * Math.PI * i / length - Math.PI / 2;
  return { x: frame.x + Math.cos(angle) * radius, y: frame.y + Math.sin(angle) * radius };
}

function StyleChart({ rows, scale }: { rows: AxisRow[]; scale: number }) {
  const { t, i18n } = useTranslation('player');
  const area = useRef<SVGPolygonElement>(null);
  useEffect(() => {
    const shape = area.current;
    if (!shape || typeof IntersectionObserver === 'undefined' || matchMedia('(prefers-reduced-motion: reduce)').matches) return;
    const observer = new IntersectionObserver(entries => {
      if (!entries.some(entry => entry.isIntersecting)) return;
      observer.disconnect();
      if (!matchMedia('(prefers-reduced-motion: reduce)').matches) {
        shape.animate([{ transform: 'scale(0)', opacity: 0 }, { transform: 'scale(1)', opacity: 1 }],
          { duration: 540, easing: 'cubic-bezier(.2,.8,.25,1)' });
      }
    });
    observer.observe(shape);
    return () => observer.disconnect();
  }, []);
  const [selectedId, select] = useState(rows[0]?.axis.metricId);
  const selected = rows.find(row => row.axis.metricId === selectedId) ?? rows[0]!;
  const numbering = new Intl.NumberFormat(i18n.resolvedLanguage);
  const max = rows.length;
  const points = rows.map(({ axis }, i) => point(i, max, frame.radius * axis.geometryValue / scale));
  return <figure className="adaptive-radar-chart">
    <svg viewBox="130 40 380 376" aria-hidden="true">
      {Array.from({ length: scale }, (_, i) => <circle key={i} cx={frame.x} cy={frame.y} r={(i + 1) / scale * frame.radius} className="radar-grid"/>)}
      {rows.map(({ axis }, i) => {
        const end = point(i, max, frame.radius);
        return <line key={axis.metricId} x1={frame.x} y1={frame.y} x2={end.x} y2={end.y} className="radar-grid"/>;
      })}
      <polygon ref={area} style={{ transformOrigin: 'center' }} className="radar-area radar-edge" points={points.map(p => p.x + ',' + p.y).join(' ')}/>
      {points.map((p, i) => <circle key={rows[i]!.axis.metricId} cx={p.x} cy={p.y} r={rows[i] === selected ? 9 : 5} className="radar-point"/>)}
      {rows.map(({ axis }, i) => {
        const label = point(i, max, frame.radius + 22);
        return <text className="adaptive-radar-axis-number" key={axis.metricId} x={label.x} y={label.y}
          textAnchor="middle" dominantBaseline="middle">{numbering.format(i + 1)}</text>;
      })}
    </svg>
    <figcaption className="adaptive-axis-selector">
      <ol>{rows.map((row, i) => <li key={row.axis.metricId}><button type="button" aria-pressed={row === selected}
        onClick={() => select(row.axis.metricId)}>
        <span aria-hidden="true">{numbering.format(i + 1)}</span><strong>{row.label}</strong><bdi>{row.value}</bdi>
      </button></li>)}</ol>
      <div className="adaptive-axis-detail" aria-live="polite">
        <strong>{selected.label}</strong>
        <p>{explainStyleCalculation(selected.datum, selected.label, t)}</p>
        <small>{styleReason(selected.axis.reason, t)}</small>
      </div>
    </figcaption>
  </figure>;
}

function StyleReasons({ rows, match, playerId }: MatchPlayer & { rows: AxisRow[] }) {
  const { t, i18n } = useTranslation('player');
  const rounds = useReportRounds(match);
  const numbers = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 });
  const events = useMemo(() => new Map(match.events.map(event => [event.id, event])), [match.events]);
  const replayRounds = rounds.length ? new Map(rounds.map(round => [round.id, round])) : null;
  const base = '/matches/' + encodeURIComponent(match.matchId);
  return <ul className="adaptive-radar-reasons">
    {rows.map(({ axis, datum, label, value }) => {
      const { measurement } = datum;
      const { observed, expected, unit } = measurement.coverage;
      const anchor = replayRounds ? measurement.evidence.eventIds.map(id => events.get(id)).find(event => {
        const round = event && replayRounds.get(event.roundId);
        return event && round ? eventFitsRound(event.tick, round) : false;
      }) : undefined;
      return <li key={axis.metricId}>
        <div className="adaptive-radar-value"><strong>{label}</strong><bdi>{value}</bdi></div>
        <p>{styleReason(axis.reason, t)}</p>
        <p>{t('adaptive-comparison', 'Match participants: {{players}} · Median: {{median}}', {
          players: numbers.format(axis.poolSize), median: formatStyleValue(axis.poolMedian, measurement.unit, i18n.resolvedLanguage, t),
        })}</p>
        <p><strong>{t('calculation-details', 'How this is calculated')}</strong> · {explainStyleCalculation(datum, label, t)}</p>
        <p><bdi>{styleFormula(datum, label, i18n.resolvedLanguage, t)}</bdi></p>
        {observed !== null && expected !== null && <small>{unit === 'ROUNDS'
          ? t('profile-round-coverage', '{{observed}}/{{expected}} rounds', { observed: numbers.format(observed), expected: numbers.format(expected) })
          : t('adaptive-opportunity-coverage', '{{observed}}/{{expected}} observations', { observed: numbers.format(observed), expected: numbers.format(expected) })}</small>}
        {measurement.availability === 'PARTIAL' && <p><small>{t('partial', { ns: 'match', defaultValue: 'Partial data' })}</small></p>}
        <EvidenceLinks match={match} base={base} eventIds={measurement.evidence.eventIds} roundIds={measurement.evidence.roundIds}/>
        {anchor && <Link className="text-link" to={replayPath(match.matchId, { roundId: anchor.roundId, tick: anchor.tick, playerId })}>
          {t('replay-open-full', { ns: 'match', defaultValue: 'Open in full replay' })}
        </Link>}
      </li>;
    })}
  </ul>;
}

function StyleCatalog({ metrics }: { metrics: AdaptivePlayerStyle['metrics'] }) {
  const { t, i18n } = useTranslation('player');
  const label = useMemo(() => createStyleLabels(t), [t]);
  const groups = new Map<string, Datum[]>();
  for (const datum of metrics) {
    const title = styleCategory(datum.category, t);
    const group = groups.get(title) ?? [];
    group.push(datum);
    groups.set(title, group);
  }
  return <div className="adaptive-radar-catalog">
    {[...groups].map(([category, group]) => <section key={category}>
      <h3>{category}</h3>
      <dl>{group.map(datum => <div className="adaptive-radar-value" key={datum.measurement.metricId}>
        <dt>{label(datum)}</dt>
        <dd><bdi>{formatStyleValue(datum.measurement.rawValue, datum.measurement.unit, i18n.resolvedLanguage, t)}</bdi></dd>
      </div>)}</dl>
    </section>)}
  </div>;
}

function StyleContent({ style, ...player }: MatchPlayer & { style: AdaptivePlayerStyle }) {
  const { t, i18n } = useTranslation('player');
  const roleNames = useRoleLabels();
  const roles = style.roles;
  const roleLabel = t('player-role', 'Role in this match');
  const [whyOpen, setWhyOpen] = useState(false);
  const [showRole, setShowRole] = useState(false);
  const [catalogOpen, setCatalogOpen] = useState(false);
  const label = useMemo(() => createStyleLabels(t), [t]);
  const metrics = new Map(style.metrics.map(datum => [datum.measurement.metricId, datum]));
  const rows = style.axes.map(axis => {
    const datum = metrics.get(axis.metricId)!;
    return { axis, datum, label: label(datum), value: formatStyleValue(datum.measurement.rawValue, datum.measurement.unit, i18n.resolvedLanguage, t) };
  });
  const compact = rows.length > 0 ? rows.map(row => ({ id: row.axis.metricId, label: row.label, value: row.value }))
    : ['adr.verified', 'kast.verified', 'kast.canonical', 'combat.kpr.verified', 'kd.verified', 'kills.m2'].flatMap(id => {
      const datum = metrics.get(id);
      return datum ? [{ id, label: label(datum), value: formatStyleValue(datum.measurement.rawValue, datum.measurement.unit, i18n.resolvedLanguage, t) }] : [];
    }).slice(0, 3);
  return <>
    {roles?.primary && <div className="adaptive-radar-primary-role">
      <span>{roleLabel}</span>
      <strong>{roleNames[roles.primary.role]}</strong>
    </div>}
    {style.scope !== 'MATCH' && (style.exposure.verifiedRounds ?? 0) < adaptiveRadarMinimumSideRounds
      && <p className="muted">{styleVocabulary(t)['four-rounds']}</p>}
    {rows.length >= 3 ? <StyleChart rows={rows} scale={style.normalization.maximum}/> : compact.length > 0 ? <dl className="adaptive-radar-compact">
      {compact.map(({ id, label, value }) => <div className="adaptive-radar-value" key={id}><dt>{label}</dt><dd><bdi>{value}</bdi></dd></div>)}
    </dl> : <p className="muted">{t('adaptive-empty', 'Too few comparable measurements for this selection.')}</p>}
    <details className="adaptive-radar-disclosure" onToggle={event => setShowRole(event.currentTarget.open)}>
      <summary>{roleLabel}</summary>
      {showRole && (roles?.primary ? <dl className="adaptive-radar-compact">
        {[roles.primary, ...roles.additional].map((row, i) => <div className="adaptive-radar-value" key={row.role}>
          <dt>{i ? roleNames[row.role] : <strong>{roleNames[row.role]}</strong>}</dt>
          <dd>{t('profile-round-coverage', '{{observed}}/{{expected}} rounds', {
            observed: row.rounds.length.toLocaleString(i18n.resolvedLanguage),
            expected: row.observedRounds.toLocaleString(i18n.resolvedLanguage),
          })}</dd>
        </div>)}
      </dl> : <><p>{t('player-role-missing', 'No role was reported for this match. The radar shows measured performance.')}</p>
        <dl className="adaptive-radar-compact">{compact.slice(0, 3).map(item =>
          <div className="adaptive-radar-value" key={item.id}><dt>{item.label}</dt><dd><bdi>{item.value}</bdi></dd></div>)}</dl>
      </>)}
    </details>
    {rows.length > 0 && <details className="adaptive-radar-disclosure" onToggle={event => setWhyOpen(event.currentTarget.open)}>
      <summary>{t('adaptive-why', 'Why these metrics?')}</summary>
      {whyOpen && <>
        <p>{t('adaptive-method', 'The 0–5 scale compares players in this match. For style metrics, it shows how pronounced the trait is.')}</p>
        <StyleReasons rows={rows} {...player}/>
      </>}
    </details>}
    {style.metrics.length > 0 && <details className="adaptive-radar-disclosure" onToggle={event => setCatalogOpen(event.currentTarget.open)}>
      <summary>{t('adaptive-all', 'All metrics')}</summary>
      {catalogOpen && <StyleCatalog metrics={style.metrics}/>}
    </details>}
  </>;
}

export function AdaptiveRadar({ match, playerId, rating }: MatchPlayer & { rating: StoredParticipationRating | undefined }) {
  const { t } = useTranslation('player');
  const { t: common } = useTranslation();
  const [params] = useSearchParams();
  const update = useReportSearch();
  const navigate = useNavigate();
  const scope = playerStyleScopeSchema.safeParse(params.get('scope'));
  const selectedScope = scope.success ? scope.data : 'MATCH';
  const explicit = params.get('radar');
  const query = useStyle({ match, playerId }, selectedScope, explicit !== 'classic');
  const unsupported = query.error instanceof ApiClientError && (query.error.status === 404 || query.error.code === 'REPORT_NOT_READY');
  const classic = explicit === 'classic' || (explicit !== 'adaptive' && unsupported && !query.data);
  function setOption(key: 'radar' | 'scope', value: string) {
    update({ [key]: value });
  }
  const modes = [
    { id: 'adaptive', text: t('adaptive-mode', 'Adaptive') },
    { id: 'classic', text: t('adaptive-classic', 'Classic') },
  ] as const;
  const scopes = [{ id: 'MATCH', text: t('adaptive-match', 'Whole match') }, { id: 'T', text: 'T' }, { id: 'CT', text: 'CT' }] as const;
  const name = match.players.find(player => player.id === playerId)?.displayName || t('unnamed', 'Unnamed player');
  return <section id="player-radar" className="panel radar-panel adaptive-radar" aria-label={t('radar-title', 'Player radar')}>
    <div className="adaptive-radar-toolbar">
      {!classic && <h2>{t('radar-title', 'Player radar')}</h2>}
      <ShareButton context={name} title={t('radar-title', 'Player radar')}
        url={`${location.pathname}?radar=${classic ? 'classic' : 'adaptive'}&scope=${selectedScope}#player-radar`}/>
      <label className="select-label adaptive-radar-player">
        <span>{t('adaptive-player', 'Player')}</span>
        <select value={playerId} onChange={event => navigate({
          pathname: '/matches/' + encodeURIComponent(match.matchId) + '/players/' + encodeURIComponent(event.currentTarget.value),
          search: params.toString(),
        }, { preventScrollReset: true })}>
          {match.players.map(player => <option key={player.id} value={player.id}>{player.displayName || t('unnamed', 'Unnamed player')}</option>)}
        </select>
      </label>
      <fieldset className="adaptive-radar-options" aria-label={t('radar-title', 'Player radar')}>
        {modes.map(mode => <label key={mode.id}><input type="radio" name="radar-mode" checked={classic === (mode.id === 'classic')}
          onChange={() => setOption('radar', mode.id)}/><span>{mode.text}</span></label>)}
      </fieldset>
    </div>
    {classic ? <div className="adaptive-radar-classic"><PlayerRadar match={match} playerId={playerId} rating={rating}/></div> : <>
      <fieldset className="adaptive-radar-options adaptive-radar-scope" aria-label={t('all-rounds', 'All rounds')}>
        {scopes.map(option => <label key={option.id}><input type="radio" name="radar-scope" checked={selectedScope === option.id}
          onChange={() => setOption('scope', option.id)}/><span>{option.text}</span></label>)}
      </fieldset>
      {query.data ? <>
        <RefreshStatus fetching={query.isFetching} error={query.error} retry={() => void query.refetch()}/>
        <StyleContent key={selectedScope} style={query.data} playerId={playerId} match={match}/>
      </> : query.isError ? <div role="status" className="inline-alert">
        <span>{unsupported ? t('radar-insufficient-data', 'The demo has too little data to calculate this metric.') : errorMessage(query.error, common)}</span>
        <button type="button" className="button secondary" onClick={() => void query.refetch()}>{common('retry', 'Try again')}</button>
      </div> : <div role="status" aria-label={common('loading', 'Loading…')}><Skeleton className="adaptive-radar-loading"/></div>}
    </>}
  </section>;
}
