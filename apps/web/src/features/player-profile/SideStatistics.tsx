import type { PlayerProfile } from './api.js';
import { useTranslation } from 'react-i18next';
import { sideMetrics, type Row } from './analytics/model.js';
import { Metric } from './metrics.js';

export function SideStatistics({ side, matches, total, profile }: {
  side: 'CT' | 'T'; matches: readonly Row[]; total: number; profile?: PlayerProfile;
}) {
  const { t, i18n } = useTranslation('player');
  const fmt = new Intl.NumberFormat(i18n.resolvedLanguage);
  const data = profile?.sides?.[side] ?? sideMetrics(profile && matches.length !== total ? [] : matches, side);
  const kda = ['kills', 'deaths', 'assists'] as const;
  const partial = Object.values(data).some(m => 'status' in m ? m.status === 'PARTIAL' : m.partial);
  const { numerator: damage, denominator: rounds } = data.adr;
  const observed = 'observedMatches' in data.rounds ? data.rounds.observedMatches : data.rounds.observed;
  return (
    <div className="ac-side" aria-live="polite">
      <dl className="ac-stats">
        <div>
          <dt>{t('profile-kda', 'Kills / deaths / assists')}</dt>
          <dd>
            <bdi dir="ltr">
              {kda
                .map((key) => {
                  const value = data[key].value;
                  return value === null ? '—' : fmt.format(value);
                })
                .join(' / ')}
            </bdi>
          </dd>
          {partial && <dd className="ac-note">{t('partial', { ns: 'match', defaultValue: 'Partial data' })}</dd>}
        </div>
        <Metric
          label="ADR"
          value={data.adr.value}
          precision={1}
          hint={
            rounds && damage !== null ? (
              <bdi>
                {fmt.format(damage)} / {fmt.format(rounds)}
              </bdi>
            ) : undefined
          }
        />
        <Metric label={t('profile-rounds', 'Rounds')} value={data.rounds.value} />
        <Metric label="KAST" value={data.kast.value} precision={1} />
      </dl>
      <div className="ac-actions">
        <small>
          {t(
            'profile-side-scope',
            '{{side}} · Measured in {{observed}} of the latest {{page}} matches · {{total}} in total',
            {
              side,
              observed: fmt.format(observed),
              page: fmt.format(total),
              total: fmt.format(total),
            },
          )}
        </small>
      </div>
    </div>
  );
}
