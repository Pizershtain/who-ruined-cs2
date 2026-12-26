import { useLocation, useNavigate } from 'react-router-dom';
import { useEffect, useRef, useState, type ReactNode, type TouchEvent } from 'react';
import { useTranslation } from 'react-i18next';
import material from '../../shared/ui/share-material.js';
import './report-view.css';

export function useReportView(initialSection?: string) {
  const location = useLocation();
  const navigate = useNavigate();
  const initial = useRef(initialSection);
  const anchors = location.pathname.includes('/players/')
    ? [['player-radar', 'player-rating', 'player-sides'], ['player-events'], ['player-statistics', 'player-comparison'], ['player-timeline']]
    : [['scoreboard', 'discipline'], ['rounds', 'progress'], ['metrics', 'statistics', 'fields'], ['moments']];
  const shared = new URLSearchParams(location.search).get('share');
  const target = location.hash.slice(1) || (shared && Object.hasOwn(material.keys, shared) ? shared : initial.current);
  const slide = Math.max(0, anchors.findIndex(ids => target && ids.includes(target)));
  const handled = useRef<string | undefined>(undefined);
  useEffect(() => {
    if (!target || target === handled.current) return;
    const section = document.getElementById(target);
    if (!section) return;
    handled.current = target;
    section.scrollIntoView({ block: 'start' });
  }, [target]);
  const [hint, setHint] = useState(true);
  const origin = useRef<{ x: number; y: number } | null>(null);
  const controls = useRef<HTMLDivElement>(null);
  const go = (index: number) => {
    const next = (index + 4) % 4;
    if (slide === next) return;
    setHint(false);
    initial.current = undefined;
    handled.current = anchors[next]![0];
    void navigate({ search: location.search, hash: '#' + anchors[next]![0] }, { replace: true, preventScrollReset: true });
    if (controls.current && controls.current.getBoundingClientRect().top < 0) {
      controls.current.scrollIntoView({ block: 'start' });
    }
  };
  const direction = () => document.documentElement.dir === 'rtl' ? -1 : 1;
  const bindings = {
    'data-slide': slide,
    onTouchStart(event: TouchEvent) {
      origin.current = null;
      const finger = event.touches[0];
      if (!finger || event.touches.length !== 1 || !(event.target instanceof Element)) return;
      if (event.target.closest('input, select, textarea, dialog, canvas, video, [role=slider], .moment-replay')) return;
      for (let node: Element | null = event.target; node && node !== event.currentTarget; node = node.parentElement) {
        if (node.scrollWidth > node.clientWidth + 2 && /auto|scroll/.test(getComputedStyle(node).overflowX)) return;
      }
      origin.current = { x: finger.clientX, y: finger.clientY };
    },
    onTouchEnd(event: TouchEvent) {
      const start = origin.current, end = event.changedTouches[0];
      origin.current = null;
      if (!start || !end || event.defaultPrevented) return;
      const dx = start.x - end.clientX;
      if (Math.abs(dx) >= 48 && Math.abs(dx) > Math.abs(start.y - end.clientY) * 1.6) go(slide + Math.sign(dx) * direction());
    },
  };
  return { bindings, slide, hint, controls, go, direction };
}

export function ReportView({ view, player, children }: {
  view: ReturnType<typeof useReportView>; player?: boolean; children?: ReactNode;
}) {
  const { t } = useTranslation('match');
  const best = t('best-moment', 'Best moment');
  const metrics = t('nav-metrics', 'Metrics');
  const tabs = player ? [t('nav-radar', 'Radar'), best, metrics, t('nav-events', 'Events')]
    : [t('nav-table', 'Table'), t('nav-progress', 'Progress'), metrics, best];
  const { slide, go, direction } = view;
  return <div ref={view.controls} className="report-view" data-share-exclude="">
    <div className="view-row">{children}</div>
    <div role="group" className="view-tabs" aria-label={t('report-sections', 'Report sections')} onKeyDown={event => {
      if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight' && event.key !== 'Home' && event.key !== 'End') return;
      event.preventDefault();
      const index = event.key === 'Home' ? 0 : event.key === 'End' ? 3 : (slide + (event.key === 'ArrowRight' ? 1 : -1) * direction() + 4) % 4;
      go(index);
      event.currentTarget.querySelectorAll<HTMLButtonElement>('.view-tab')[index]?.focus({ preventScroll: true });
    }}>
      <button type="button" aria-label={t('previous-block', 'Previous section')} onClick={() => go(slide - 1)}><img alt="" src="/who-ruined/ui/prev.svg"/></button>
      {tabs.map((tab, index) => <button type="button" className="view-tab" key={index} aria-pressed={slide === index}
        onClick={() => go(index)}><span>0{index + 1}</span> {tab}</button>)}
      <button type="button" aria-label={t('next-block', 'Next section')} onClick={() => go(slide + 1)}><img alt="" src="/who-ruined/ui/next.svg"/></button>
    </div>
    <span className="sr-only" aria-live="polite">{tabs[slide]}</span>
    {view.hint && <p>{t('carousel-hint', 'Swipe or use the arrows to switch sections.')}</p>}
  </div>;
}
