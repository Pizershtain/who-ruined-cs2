import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../../shared/ui/index.js';
import '../profile.css';
import './analytics.css';

export function AnalyticsSkeleton() {
  const { t } = useTranslation();
  return (
    <div role="status" aria-busy="true">
      <span className="sr-only">{t('loading', 'Loading…')}</span>
      <div className="ac-page pa-page pa-loading" aria-hidden="true">
        <header className="ac-hero pa-hero">
          <div>
            <Skeleton className="skeleton-title" />
            <Skeleton className="skeleton-line" />
          </div>
          <Skeleton className="pa-count-placeholder" />
        </header>
        <section className="ac-panel pa-filters">
          <Skeleton className="skeleton-label" />
          <div className="pa-controls">
            {Array.from({ length: 5 }, (_, index) => (
              <Skeleton key={index} className="pa-control-placeholder" />
            ))}
          </div>
        </section>
        <section className="ac-panel pa-summary">
          <Skeleton className="skeleton-title" />
          <div className="ac-stats pa-stats">
            {Array.from({ length: 5 }, (_, index) => (
              <div key={index}>
                <Skeleton className="skeleton-label" />
                <Skeleton className="skeleton-title" />
              </div>
            ))}
          </div>
        </section>
        <section className="ac-panel">
          <Skeleton className="skeleton-label" />
          <Skeleton className="pa-plot-placeholder" />
        </section>
        <section className="ac-panel">
          <Skeleton className="skeleton-title" />
          <Skeleton className="skeleton-line" />
          <Skeleton className="skeleton-line" />
        </section>
        <section className="ac-panel">
          <Skeleton className="skeleton-title" />
          <div className="ac-radar">
            <Skeleton className="skeleton-orbit" />
            <Skeleton className="skeleton-line" />
          </div>
        </section>
        <section className="ac-panel">
          <Skeleton className="skeleton-title" />
          <Skeleton className="skeleton-line" />
          <Skeleton className="skeleton-line" />
        </section>
        <section className="ac-panel">
          <Skeleton className="skeleton-label" />
          <Skeleton className="skeleton-line" />
        </section>
      </div>
    </div>
  );
}
