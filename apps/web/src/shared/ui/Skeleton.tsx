import { useTranslation } from 'react-i18next';
import './analysis-skeleton.css';

export function Skeleton({ className = '' }: { className?: string }) {
  return <span className={`skeleton ${className}`} aria-hidden="true"/>;
}

function ReportHeadingSkeleton() {
  return <div className="skeleton-report-heading">
    <div><Skeleton className="skeleton-title"/><Skeleton className="skeleton-line"/></div>
    <Skeleton className="skeleton-action"/>
  </div>;
}

function ScoreboardSkeleton() {
  return <>
    <Skeleton className="skeleton-report-strip"/>
    <ReportHeadingSkeleton/>
    <div className="skeleton-filters">
      {Array.from({ length: 4 }, (_, index) => <Skeleton className="skeleton-chip" key={index}/>)}
    </div>
    {[0, 1].map(team => <div key={team} className="skeleton-surface skeleton-team">
      <div className="skeleton-team-heading"><Skeleton className="skeleton-label"/><Skeleton className="skeleton-label"/></div>
      {Array.from({ length: 6 }, (_, index) => <div className="skeleton-team-row" key={index}>
        <Skeleton className="skeleton-label"/>
        {Array.from({ length: 4 }, (_, cell) => <Skeleton className="skeleton-cell" key={cell}/>)}
      </div>)}
    </div>)}
  </>;
}

function PlayerStatsSkeleton() {
  return <>
    <Skeleton className="skeleton-report-strip"/>
    <ReportHeadingSkeleton/>
    <div className="skeleton-player-stats">
      {Array.from({ length: 4 }, (_, index) => <div className="skeleton-surface" key={index}>
        <Skeleton className="skeleton-label"/><Skeleton className="skeleton-title"/><Skeleton className="skeleton-line"/>
      </div>)}
    </div>
    <Skeleton className="skeleton-player-links"/>
    <ReportHeadingSkeleton/>
    <div className="skeleton-surface skeleton-rating">
      <Skeleton className="skeleton-rating-value"/>
      <div>{Array.from({ length: 7 }, (_, index) => <div key={index} className="skeleton-rating-row">
        <Skeleton className="skeleton-label"/><Skeleton className="skeleton-line"/><Skeleton className="skeleton-cell"/>
      </div>)}</div>
    </div>
  </>;
}

export function ReportSkeleton({ kind = 'match', label }: { kind?: 'match' | 'player'; label?: string }) {
  const { t } = useTranslation();
  return <section className={`report-skeleton ${kind}-skeleton`} role="status" aria-busy="true">
    <span className="sr-only">{label ?? t('loading', 'Loading…')}</span>
    <div aria-hidden="true">
      <Skeleton className="skeleton-breadcrumb"/>
      <div className="skeleton-surface skeleton-report-cover">
        <div className="skeleton-cover-copy">
          <Skeleton className="skeleton-label"/><Skeleton className="skeleton-title"/>
          <div className="skeleton-filters">
            {Array.from({ length: kind === 'match' ? 2 : 4 }, (_, index) => <Skeleton className="skeleton-chip" key={index}/>)}
          </div>
          {kind === 'match' ? <div className="skeleton-scores">
            {[0, 1].map(team => <div key={team}><Skeleton className="skeleton-label"/><Skeleton className="skeleton-score"/></div>)}
          </div> : <Skeleton className="skeleton-player-links"/>}
          <div className="skeleton-actions"><Skeleton className="skeleton-action"/><Skeleton className="skeleton-action"/></div>
        </div>
        <Skeleton className="skeleton-report-map"/>
      </div>
      {kind === 'match' ? <ScoreboardSkeleton/> : <PlayerStatsSkeleton/>}
    </div>
  </section>;
}

export function RecentSkeleton() {
  const { t } = useTranslation();
  return <div role="status" aria-busy="true">
    <span className="sr-only">{t('loading', 'Loading…')}</span>
    <ul className="skeleton-recent" aria-hidden="true">
      {Array.from({ length: 4 }, (_, index) => <li key={index}>
        <Skeleton className="skeleton-map-thumb"/>
        <div className="skeleton-row-copy"><Skeleton className="skeleton-label"/><Skeleton className="skeleton-line"/></div>
        <Skeleton className="skeleton-cell"/><Skeleton className="skeleton-cell"/>
      </li>)}
    </ul>
  </div>;
}

export function ChartSkeleton() {
  const { t } = useTranslation();
  return <div className="chart-skeleton" role="status" aria-busy="true"><span className="sr-only">{t('loading', 'Loading…')}</span>{[72, 91, 58, 80, 44].map((width, index) => <div className="skeleton-chart-row" key={index}><Skeleton className="skeleton-label"/><div style={{ width: `${width}%` }}><Skeleton className="skeleton-line"/></div></div>)}</div>;
}

export function JobSkeleton() {
  const { t } = useTranslation();
  return <section className="skeleton-job" role="status" aria-busy="true">
    <span className="sr-only">{t('loading', 'Loading…')}</span>
    <div className="skeleton-job-head" aria-hidden="true">
      <div className="skeleton-row-copy"><Skeleton className="skeleton-label"/><Skeleton className="skeleton-heading"/><Skeleton className="skeleton-line"/></div>
      <Skeleton className="skeleton-job-cover"/>
    </div>
    <div className="skeleton-job-grid" aria-hidden="true">
      <ol>
        {Array.from({ length: 6 }, (_, index) => <li key={index}>
          <Skeleton className="skeleton-job-step"/><Skeleton className="skeleton-line"/><Skeleton className="skeleton-cell"/>
        </li>)}
      </ol>
      <div className="skeleton-row-copy"><Skeleton className="skeleton-heading"/><Skeleton className="skeleton-line"/><Skeleton className="skeleton-line"/></div>
    </div>
  </section>;
}

export function DetailsSkeleton() {
  const { t } = useTranslation();
  return <div role="status" aria-busy="true"><span className="sr-only">{t('loading', 'Loading…')}</span><div className="details-skeleton" aria-hidden="true">{[0, 1, 2].map(index => <div className="skeleton-card" key={index}><Skeleton className="skeleton-label"/><Skeleton className="skeleton-title"/><Skeleton className="skeleton-line"/></div>)}</div></div>;
}
