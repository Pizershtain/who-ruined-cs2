import { useTranslation } from 'react-i18next';
import { displayMapName } from '../../shared/map-art.js';
import { metric, type Row } from './analytics/model.js';
import { measurementValue } from './metrics.js';

function Trend({ label, rows, precision, seconds }: {
  label: string;
  rows: { name: string; value: number | null }[];
  precision: number;
  seconds?: boolean;
}) {
  const { i18n } = useTranslation();
  const format = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: precision,
    ...(seconds && { style: 'unit', unit: 'second', unitDisplay: 'narrow' }) });
  const values = rows.flatMap(row => row.value === null ? [] : [row.value]);
  const low = Math.min(...values);
  const span = Math.max(...values) - low;
  const points = rows.map(({ value }, i) => value === null ? null : {
    x: rows.length < 2 ? 140 : 8 + 264 * i / (rows.length - 1),
    y: span > 0 ? 70 - 56 * (value - low) / span : 42,
  });
  const latest = rows.at(-1)?.value;
  return <article>
    <header><h3>{label}</h3><bdi>{latest == null ? '—' : format.format(latest)}</bdi></header>
    <svg viewBox="0 0 280 84" aria-hidden="true">
      <path d="M8 14H272 M8 42H272 M8 70H272" stroke="var(--line)" />
      {points.map((point, i) => {
        const previous = points[i - 1];
        if (!point || !previous) return null;
        return <path key={i} d={`M${previous.x} 78V${previous.y}L${point.x} ${point.y}V78Z`} fill="currentColor"/>;
      })}
      {points.map((point, i) => point &&
        <circle key={i} cx={point.x} cy={point.y} r={i === points.length - 1 ? 5 : 3.5}
          fill={i === points.length - 1 ? 'currentColor' : 'var(--ac-panel)'} stroke="currentColor" strokeWidth="2"/>)}
    </svg>
    <ol>{rows.map(({ name, value }, i) => <li key={i} title={name}>
      <span className="sr-only">{name} · </span><bdi>{value === null ? '—' : format.format(value)}</bdi>
    </li>)}</ol>
  </article>;
}

export function ProfileTrends({ matches }: { matches: readonly Row[] }) {
  const { t } = useTranslation('player');
  const { t: tm } = useTranslation('match');
  if (!matches.length) return null;
  const recent = matches.slice(0, 10).reverse();
  const names = recent.map(row => row.map ? displayMapName(row.map) : tm('unknown-map', 'Unknown map'));
  const series = (id: 'rating' | 'kd' | 'adr' | 'enemyBlindSeconds') => recent.map((row, i) => ({
    name: names[i]!,
    value: id === 'enemyBlindSeconds' ? measurementValue(row.player.measurements.enemyBlindSeconds) : metric([row], id).value,
  }));
  return <section className="ac-trends">
    <header><h2>{t('profile-trends', 'Match trends')}</h2><bdi dir="ltr">{names.join(' → ')}</bdi></header>
    <div>
      <Trend label="H3" rows={series('rating')} precision={3}/>
      <Trend label="K/D" rows={series('kd')} precision={2}/>
      <Trend label="ADR" rows={series('adr')} precision={1}/>
      <Trend label={t('profile-blind-trend', 'Blind time')} rows={series('enemyBlindSeconds')} precision={1} seconds/>
    </div>
  </section>;
}
