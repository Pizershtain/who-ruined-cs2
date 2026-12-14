import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { radarMaximums } from '@who-ruined/contracts';
import { useRadarLabels } from '../../entities/match/radar.js';
import { axes } from './analytics/model.js';

type RadarReading = {
  geometry: number | null;
  value: number | null;
  numerator: number | null;
  denominator: number | null;
  partial: boolean;
  observed: number;
  total: number;
};

function point(index: number, radius: number) {
  const angle = (index * 2 * Math.PI) / axes.length;
  return { x: 160 + radius * Math.sin(angle), y: 160 - radius * Math.cos(angle) };
}

function polygon(radii: number[]) {
  return radii
    .map((radius, i) => {
      const { x, y } = point(i, radius);
      return x + ',' + y;
    })
    .join(' ');
}

export function ProfileRadar({ sets, labels }: { sets: RadarReading[][]; labels: string[] }) {
  const { t, i18n } = useTranslation('player');
  useTranslation('match');
  const names = useRadarLabels();
  const [focus, setFocus] = useState<number | null>(null);
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 2 });
  const decimal = new Intl.NumberFormat(i18n.resolvedLanguage, {
    minimumFractionDigits: 2,
    maximumFractionDigits: 2,
  });
  const unit = (id: (typeof axes)[number]) =>
    id === 'FLASH'
      ? t('radar-seconds', 'Seconds per verified round')
      : id === 'UTILITY'
        ? t('radar-damage', 'Damage per verified round')
        : t('radar-per-ten', 'Per 10 verified rounds');
  const raw = (measurement: RadarReading) => (measurement.value === null ? '—' : decimal.format(measurement.value));
  const hint = (i: number) => {
    const id = axes[i]!;
    return [
      names[id],
      unit(id),
      t('profile-axis-limit', 'Scale limit {{limit}}', { limit: fmt.format(radarMaximums[id]) }),
      ...sets.map((set, j) => labels[j] + ' ' + raw(set[i]!)),
    ].join(' · ');
  };
  return (
    <div className="ac-panel">
      <div className="ac-actions">
        {labels.map((label, j) => (
          <span className="ac-tag" data-period={j ? 'B' : 'A'} key={j}>
            {label}
          </span>
        ))}
      </div>
      <div className="ac-radar">
        <svg viewBox="0 0 320 320" role="group" aria-label={t('radar-title', 'Player radar')}>
          {[0.25, 0.5, 0.75, 1].map((r) => (
            <polygon key={r} className="ac-grid" points={polygon(axes.map(() => r * 126))} />
          ))}
          {axes.map((id, i) => {
            const end = point(i, 126),
              caption = point(i, 149);
            return (
              <g key={id} data-active={focus === i}>
                <line x1="160" y1="160" x2={end.x} y2={end.y} className="ac-grid" />
                <text x={caption.x} y={caption.y} textAnchor="middle" dominantBaseline="central">
                  {fmt.format(i + 1)}
                </text>
              </g>
            );
          })}
          {sets.map((set, j) => (
            <g key={j + ':' + set.map((m) => m.geometry ?? 'x').join(',')} className={j ? 'pa-b' : 'pa-a'}>
              {set.every((m) => m.geometry !== null) && (
                <polygon points={polygon(set.map((m) => m.geometry! * 126))} />
              )}
              {set.map((m, i) => {
                if (m.geometry === null) return null;
                const p = point(i, m.geometry * 126);
                const next = set[(i + 1) % axes.length]!.geometry;
                const end = next === null ? null : point(i + 1, next * 126);
                return (
                  <g key={i}>
                    {end && <line x1={p.x} y1={p.y} x2={end.x} y2={end.y} />}
                    <circle cx={p.x} cy={p.y} r={focus === i ? 5 : 2.4}>
                      <title>{hint(i)}</title>
                    </circle>
                  </g>
                );
              })}
            </g>
          ))}
          {axes.map((id, i) => {
            const p = point(i, 149);
            return (
              <circle
                key={id}
                cx={p.x}
                cy={p.y}
                r="11"
                fill="transparent"
                onPointerEnter={() => setFocus(i)}
                onPointerLeave={() => setFocus(null)}
                onClick={() => setFocus(i)}
              >
                <title>{hint(i)}</title>
              </circle>
            );
          })}
        </svg>
        <ol>
          {axes.map((id, i) => (
            <li key={id}>
              <button
                type="button"
                aria-pressed={i === focus}
                onClick={() => setFocus(i)}
                onPointerEnter={(event) => {
                  if (event.pointerType === 'mouse') setFocus(i);
                }}
                onPointerLeave={() => setFocus(null)}
                onFocus={() => setFocus(i)}
                onBlur={() => setFocus(null)}
              >
                <span>{fmt.format(i + 1)}</span>
                {names[id]}
                <bdi dir="ltr">{sets.map((set) => raw(set[i]!)).join(' / ')}</bdi>
              </button>
              {sets.map((set, j) => {
                const row = set[i]!;
                return (
                  row.partial &&
                  row.value !== null && (
                    <small key={j}>
                      {labels[j]} ·{' '}
                      {t('profile-match-coverage', '{{observed}}/{{expected}} matches', {
                        observed: fmt.format(row.observed),
                        expected: fmt.format(row.total),
                      })}
                      {row.denominator !== null && (
                        <>
                          {' '}
                          ·{' '}
                          <bdi>
                            {fmt.format(row.numerator!)} / {fmt.format(row.denominator)}
                          </bdi>
                        </>
                      )}
                    </small>
                  )
                );
              })}
            </li>
          ))}
        </ol>
      </div>
      <p className="ac-axis-help" aria-live="polite">
        {!sets.some((set) => set.some((m) => m.value !== null))
          ? t('profile-radar-missing', 'No verified radar measurements.')
          : focus === null
            ? t(
                'profile-radar-units',
                'Flash shows seconds per round, utility shows damage per round, and other axes show events per 10 verified rounds.',
              )
            : hint(focus)}
      </p>
    </div>
  );
}
