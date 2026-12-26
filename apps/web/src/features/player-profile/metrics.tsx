import type { ReactNode } from 'react';
import type { PlayerMeasurement, ProfileAggregate } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';

export function useRoundCount() {
  const { t } = useTranslation('match');
  return (count: number) => t('round-count', '{{count}} rounds', {
    count, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds',
  });
}

export function measurementValue(measurement: PlayerMeasurement, scale = 1): number | null {
  if (measurement.numerator === null) return null;
  if (measurement.denominator === null) return measurement.numerator;
  return measurement.denominator > 0 ? (scale * measurement.numerator) / measurement.denominator : null;
}

export function Metric({
  label,
  value,
  datum,
  percent = false,
  hint,
  precision,
  signed = false,
}: {
  label: ReactNode;
  value: number | null;
  datum?: PlayerMeasurement | ProfileAggregate;
  percent?: boolean;
  hint?: ReactNode;
  precision?: number;
  signed?: boolean;
}) {
  const { t, i18n } = useTranslation('player');
  const format = new Intl.NumberFormat(i18n.resolvedLanguage, {
    maximumFractionDigits: precision ?? 3,
    minimumFractionDigits: precision ?? 0,
    signDisplay: signed ? 'exceptZero' : 'auto',
  });
  const count = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 3 });
  const observed = datum?.observedRounds ?? null;
  const roundCount = useRoundCount();
  const coverage =
    datum?.status === 'PARTIAL' &&
    (observed !== null
      ? roundCount(observed)
      : 'observedMatches' in datum && datum.applicableMatches > 0
        ? t('profile-match-coverage', '{{observed}}/{{expected}} matches', {
            observed: count.format(datum.observedMatches),
            expected: count.format(datum.applicableMatches),
          })
        : t('partial', { ns: 'match', defaultValue: 'Partial data' }));
  const unavailable =
    datum?.status === 'NOT_APPLICABLE'
      ? t('profile-inapplicable', 'Not applicable')
      : t('unavailable', { ns: 'translation', defaultValue: 'Not available yet' });
  return (
    <div data-sign={signed && value ? (value > 0 ? 'up' : 'down') : undefined}>
      <dt>{label}</dt>
      <dd>
        {value === null ? (
          <span aria-label={unavailable} title={unavailable}>
            {datum?.status === 'NOT_APPLICABLE' ? unavailable : '—'}
          </span>
        ) : (
          <bdi>
            {percent
              ? new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'percent', maximumFractionDigits: 1 }).format(
                  value / 100,
                )
              : format.format(value)}
          </bdi>
        )}
      </dd>
      {hint && <dd className="ac-note">{hint}</dd>}
      {coverage && (
        <dd className="ac-note">
          {hint && observed !== null && observed === datum.denominator
            ? t('partial', { ns: 'match', defaultValue: 'Partial data' })
            : coverage}
          {!hint && datum.denominator !== null && (
            <>
              {' '}
              ·{' '}
              <bdi>
                {count.format(datum.numerator!)} / {count.format(datum.denominator)}
              </bdi>
            </>
          )}
        </dd>
      )}
    </div>
  );
}

export function GroupedMetric({ label, data }: { label: ReactNode; data: readonly PlayerMeasurement[] }) {
  const { t, i18n } = useTranslation('player');
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage);
  const partial = data.some((d) => d.status === 'PARTIAL');
  const roundCount = useRoundCount();
  const scope = data.map((d) => d.observedRounds === null ? '—' : roundCount(d.observedRounds));
  return (
    <div>
      <dt>{label}</dt>
      <dd>
        <bdi dir="ltr">{data.map((d) => (d.numerator === null ? '—' : fmt.format(d.numerator))).join(' / ')}</bdi>
      </dd>
      {partial && (
        <dd className="ac-note">
          {t('partial', { ns: 'match', defaultValue: 'Partial data' })}
          {' · '}
          <bdi>{new Set(scope).size === 1 ? scope[0] : scope.join(' · ')}</bdi>
        </dd>
      )}
    </div>
  );
}

export function ProfileScope({ matches, rounds }: { matches: number; rounds: number | null }) {
  const { t, i18n } = useTranslation('player');
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage);
  return (
    <>
      {t('profile-scope', 'Matches {{matches}} · Rounds {{rounds}}', {
        matches: fmt.format(matches),
        rounds: rounds === null ? '—' : fmt.format(rounds),
      })}
    </>
  );
}
