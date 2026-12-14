import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { PlayerMetrics as Metrics } from '../../entities/match/types.js';
import { ScopePicker, useMatchScope } from '../../entities/match/ScopePicker.js';
import { MetricCards } from '../match-report/index.js';
import { DetailsSkeleton } from '../../shared/ui/Skeleton.js';
import { Disclosure } from '../../shared/ui/Disclosure.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';

export function PlayerMetrics({ name, metrics, loading, rating }: { name: string; metrics: Metrics | undefined; loading: boolean; rating?: string | null | undefined }) {
  const { t } = useTranslation('match');
  const { pathname } = useLocation();
  const [scope, setScope] = useMatchScope('metricsScope');
  const title = t('statistics', 'Statistics');
  return <section className="player-metrics pr-metrics" id="player-statistics" aria-label={title}>
    <header className="pr-heading"><div><h2>{title}</h2><p><bdi>{name}</bdi></p></div>
      {metrics && <ShareButton context={name} title={title} url={pathname + '?metricsScope=' + scope + '#player-statistics'}/>}
    </header>
    <ScopePicker scope={scope} change={setScope} label={title}/>
    {loading && !metrics ? <DetailsSkeleton/> : <MetricCards metrics={metrics} scope={scope} rating={rating}/>}
    <Disclosure className="metric-guide" variant="quiet" level={3} title={t('metric-guide', 'What do these metrics mean?')}><p>{t('metric-definitions-rating', 'ADR is average damage per verified round. KAST is the percentage of rounds with a kill, assist, survival or trade. The dimensionless rating is experimental, uncalibrated and not a claim of intentional harm.')}</p></Disclosure>
  </section>;
}
