import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { Disclosure } from '../../../shared/ui/index.js';
import { ProfileRadar } from '../ProfileRadar.js';
import { ProfileSection } from '../ProfileSection.js';
import { axes, axis, metric, metrics, type MetricId, type Row } from './model.js';
import { useAnalyticsText } from './locale.js';

export function PerformanceTrends({
  rows,
  initialMetric = 'rating',
}: {
  rows: readonly Row[];
  initialMetric?: MetricId;
}) {
  const { label, number, date, value } = useAnalyticsText();
  const { t } = useTranslation('player');
  const [id, setId] = useState<MetricId>(initialMetric);
  const [clock, setClock] = useState<'playedAt' | 'uploadedAt'>('playedAt');
  const [active, setActive] = useState<string | null>(null);
  const [visibleRows, setVisibleRows] = useState(20);
  const items = rows.map((row) => ({ row, at: row[clock], ...metric([row], id) }));
  const dated = items.filter((item) => item.at !== null).sort((a, b) => Date.parse(a.at!) - Date.parse(b.at!));
  const min = dated.length ? Date.parse(dated[0]!.at!) : 0;
  const max = dated.length ? Date.parse(dated[dated.length - 1]!.at!) : 0;
  // The table retains every row. Limit graphic detail to the display resolution.
  const ceiling = dated.reduce((max, item) => Math.max(max, item.value ?? 0), id === 'kast' || id === 'winRate' ? 100 : 1);
  const floor = dated.reduce((min, item) => Math.min(min, item.value ?? 0), 0);
  const points = chartWindow(dated).map((item) => ({
    ...item,
    x: max === min ? 155 : 24 + (262 * (Date.parse(item.at!) - min)) / (max - min),
    y: item.value === null ? null : 105 - (91 * (item.value - floor)) / (ceiling - floor),
  }));
  const chosen =
    points.find((point) => point.row.matchId === active && point.y !== null) ??
    points.filter((point) => point.y !== null).at(-1);
  const describe = (item: (typeof items)[number]) =>
    [
      date(item.at),
      item.row.map,
      label(item.row.player.outcome),
      label(id),
      item.applicable ? value(id, item.value) : label('inapplicable'),
      item.partial && item.value !== null ? label('partial') : '',
      item.partial && item.denominator !== null ? number(item.numerator) + ' / ' + number(item.denominator) : '',
    ]
      .filter(Boolean)
      .join(' · ');
  // Match order is independent of the optional date chart. Unknown dates remain unknown.
  const columns = chartWindow(items).reverse();
  const upper = Math.max(id === 'winRate' || id === 'kast' ? 100 : 1, ...columns.map((item) => item.value ?? 0));
  const lower = Math.min(0, ...columns.map((item) => item.value ?? 0));
  const selected = columns.find((item) => item.row.matchId === active) ?? columns.at(-1);
  return (
    <ProfileSection
      title={label('trend')}
      subtitle={t('profile-trend-help', 'Select a metric to compare matches.')}
    >
      <div className="ac-actions ac-segments" role="group" aria-label={label('metric')}>
        {metrics.map((key) => (
          <button
            type="button"
            className="button secondary"
            key={key}
            aria-pressed={key === id}
            onClick={() => setId(key)}
          >
            {label(key)}
          </button>
        ))}
      </div>
      <div className="ac-panel pa-plots">
        <div className="pa-plot-heading">
          <div>
            <small>{label('metric')}</small>
            <h3>{label(id)}</h3>
          </div>
          <output>{selected && describe(selected)}</output>
        </div>
        {columns.length < items.length && <small>{number(columns.length)} / {number(items.length)}</small>}
        <div className="pa-columns" key={id}>
          {columns.map((item) => (
            <button
              type="button"
              key={item.row.matchId}
              aria-label={describe(item)}
              aria-pressed={item.row.matchId === selected?.row.matchId}
              onClick={() => setActive(item.row.matchId)}
              onFocus={() => setActive(item.row.matchId)}
              onPointerEnter={(event) => {
                if (event.pointerType === 'mouse') setActive(item.row.matchId);
              }}
            >
              <bdi>{value(id, item.value)}</bdi>
              <span className="pa-well">
                <i className="pa-baseline" style={{ bottom: (-lower / (upper - lower)) * 100 + '%' }} />
                {item.value !== null && (
                  <i
                    className="pa-bar"
                    data-negative={item.value < 0}
                    style={{
                      height: (Math.abs(item.value) / (upper - lower)) * 82 + '%',
                      bottom: ((-lower + Math.min(item.value, 0) * 0.82) / (upper - lower)) * 100 + '%',
                    }}
                  />
                )}
              </span>
              <small>
                <bdi>{item.row.map ?? label('UNKNOWN')}</bdi>
              </small>
            </button>
          ))}
        </div>
        <small>
          {t('profile-trend-order', 'Matches are shown from earliest to latest in the selected history.')}
        </small>
        <details className="pa-date-chart">
          <summary>{label('clock')}</summary>
          <label>
            {label('clock')}
            <select
              value={clock}
              onChange={(e) => setClock(e.target.value === 'playedAt' ? 'playedAt' : 'uploadedAt')}
            >
              <option value="playedAt">{label('played')}</option>
              <option value="uploadedAt">{label('uploaded')}</option>
            </select>
          </label>
          {points.some((p) => p.y !== null) ? (
            <>
              <div className="pa-trend-layout">
                <div className="pa-plot">
                  <svg
                    key={id + clock}
                    viewBox="0 0 310 123"
                    role="group"
                    aria-label={label(id)}
                    className="pa-trend"
                  >
                    <path d="M24 14V105H286" className="pa-grid" />
                    <text x="1" y="16">
                      {number(ceiling)}
                    </text>
                    <text x="1" y="106">
                      {number(floor)}
                    </text>
                    {points.map((p, i) => {
                      if (p.y === null) return null;
                      const prev = points[i - 1];
                      return (
                        <g key={p.row.matchId}>
                          {dated.length === items.length && points.length === dated.length && prev && prev.y !== null && (
                            <line x1={prev.x} y1={prev.y} x2={p.x} y2={p.y} className="pa-a" />
                          )}
                          <g
                            tabIndex={0}
                            role="img"
                            className="pa-point"
                            data-selected={chosen?.row.matchId === p.row.matchId}
                            aria-label={describe(p)}
                            onFocus={() => setActive(p.row.matchId)}
                            onMouseEnter={() => setActive(p.row.matchId)}
                            onClick={() => setActive(p.row.matchId)}
                          >
                            <title>{describe(p)}</title>
                            <circle className="pa-halo" cx={p.x} cy={p.y} r="6" fill="none" />
                            <circle cx={p.x} cy={p.y} r="7" fill="transparent" />
                            {p.row.player.outcome === 'WIN' ? (
                              <path d={`M${p.x} ${p.y - 3}l3 5h-6z`} className="pa-win" />
                            ) : p.row.player.outcome === 'LOSS' ? (
                              <rect x={p.x - 2.5} y={p.y - 2.5} width="5" height="5" className="pa-loss" />
                            ) : (
                              <circle cx={p.x} cy={p.y} r="2.7" className="pa-dot" />
                            )}
                          </g>
                        </g>
                      );
                    })}
                  </svg>
                  <div className="pa-range">
                    <span>{date(dated[0]!.at)}</span>
                    <span>{date(dated.at(-1)!.at)}</span>
                  </div>
                </div>
                {chosen && (
                  <output className="pa-trend-selection" aria-live="off">
                    <small>{date(chosen.at)}</small>
                    <bdi>{chosen.row.map}</bdi>
                    <strong>{number(chosen.value)}</strong>
                    <span>
                      {label(id)} &middot; {label(chosen.row.player.outcome)}
                    </span>
                    {chosen.partial && (
                      <small>
                        {label('partial')}
                        {chosen.denominator !== null && (
                          <>
                            {' '}
                            &middot; {number(chosen.numerator)} / {number(chosen.denominator)}
                          </>
                        )}
                      </small>
                    )}
                  </output>
                )}
              </div>
              <small>
                ▲ {label('WIN')} · ■ {label('LOSS')} · ● {label('DRAW')} / {label('UNKNOWN')}
              </small>
            </>
          ) : (
            <p>{label('noDate')}</p>
          )}
          <p>
            {label('undated')} · {number(items.length - dated.length)}. {label('dateNote')}
          </p>
        </details>
        <Disclosure
          title={label('history')}
          summary={number(rows.length)}
          variant="quiet"
          level={3}
          className="pa-history"
        >
          <ul>
            {items.slice(0, visibleRows).map((item) => (
              <li key={item.row.matchId}>
                <Link
                  to={`/matches/${encodeURIComponent(item.row.matchId)}/players/${encodeURIComponent(item.row.player.playerId)}`}
                >
                  {describe(item)}
                </Link>
              </li>
            ))}
          </ul>
          {visibleRows < items.length && (
            <div className="ac-pagination">
              <small role="status">
                {t('profile-shown', 'Matches shown {{shown}} / {{total}}', {
                  shown: number(visibleRows),
                  total: number(items.length),
                })}
              </small>
              <button type="button" className="button secondary" onClick={() => setVisibleRows(count => count + 20)}>
                {label('more')}
              </button>
            </div>
          )}
        </Disclosure>
      </div>
    </ProfileSection>
  );
}

export function PerformanceRadar({
  recent,
  previous,
  nickname,
}: {
  recent: readonly Row[];
  previous: readonly Row[];
  nickname?: string;
}) {
  const { label } = useAnalyticsText();
  const { t } = useTranslation('player');
  const sets = [recent, ...(previous.length ? [previous] : [])].map((rows) => axes.map((id) => axis(rows, id)));
  const labels = previous.length ? ['A · ' + label('recent'), 'B · ' + label('previous')] : [label('current')];
  return (
    <ProfileSection id="analysis-radar"
      title={t('profile-radar-periods', 'Playing profile by period')}
      nickname={nickname}
      subtitle={label('scale')}
    >
      <ProfileRadar sets={sets} labels={labels} />
    </ProfileSection>
  );
}

export function chartWindow<T>(items: readonly T[], maxPoints = 300): T[] {
  if (items.length <= maxPoints) return items.slice();
  return Array.from({ length: maxPoints }, (_, i) => items[Math.round(i * (items.length - 1) / (maxPoints - 1))]!);
}
