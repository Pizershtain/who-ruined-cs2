import { useEffect, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { createPortal } from 'react-dom';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { demoBuild } from '../../shared/env.js';
import './report-nav.css';

type ReportSection = readonly [id: string, label: string, title?: string];
type MarkerPosition = { top: number; insetInlineEnd: number };
const motion = (): ScrollBehavior => window.matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth';

function moveFocus(event: KeyboardEvent<HTMLElement>, vertical: boolean) {
  const links = [...event.currentTarget.querySelectorAll('a')];
  const index = links.findIndex(link => link === event.target);
  if (index < 0 || event.altKey || event.ctrlKey || event.metaKey) return;
  const rtl = document.documentElement.dir === 'rtl';
  const next = vertical ? 'ArrowDown' : rtl ? 'ArrowLeft' : 'ArrowRight';
  const previous = vertical ? 'ArrowUp' : rtl ? 'ArrowRight' : 'ArrowLeft';
  const dest = event.key === next ? index + 1 : event.key === previous ? index - 1
    : event.key === 'Home' ? 0 : event.key === 'End' ? links.length - 1 : null;
  if (dest === null) return;
  event.preventDefault();
  links[(dest + links.length) % links.length]?.focus();
}

export function ReportNav({ sections, ready, player = false, initialSection }: {
  sections: Array<ReportSection | false | undefined>; ready: boolean; player?: boolean; initialSection?: string | undefined;
}) {
  const { t } = useTranslation('match');
  const location = useLocation();
  const navigate = useNavigate();
  const items = sections.filter((item): item is ReportSection => !!item);
  const ids = items.map(([id]) => id).join(' ');
  const [active, setActive] = useState(items[0]?.[0]);
  const [markers, setMarkers] = useState<MarkerPosition | null>(null);
  const [dismissed, setDismissed] = useState(false);
  const strip = useRef<HTMLElement>(null);
  const requested = useRef<string | null>(null);
  const initial = useRef(initialSection);
  const handled = useRef<string | null>(null);

  // The actual gutter depends on the header scale, scrollbar and report max-width.
  useLayoutEffect(() => {
    const nav = strip.current;
    const report = nav?.parentElement;
    if (!nav || !report) return;
    const header = document.querySelector<HTMLElement>('.site-header');
    const targets = ids.split(' ').reverse();
    let frame = 0;
    const update = () => {
      frame = 0;
      const offset = parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0;
      const atEnd = window.scrollY + window.innerHeight >= document.documentElement.scrollHeight - 2;
      // Selecting a player replaces both detail sections, even when their IDs stay the same.
      const target = targets.find(id => (document.getElementById(id)?.getBoundingClientRect().top ?? Infinity) <= offset + 2);
      const picked = requested.current;
      const top = picked ? document.getElementById(picked)?.getBoundingClientRect().top : undefined;
      if (atEnd && picked && top !== undefined && top >= offset - 2 && top < window.innerHeight) {
        setActive(picked);
      } else setActive(atEnd ? targets[0] : target ?? targets.at(-1));
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
    const measure = () => {
      const gutter = (document.documentElement.clientWidth - report.offsetWidth) / 2;
      const top = (header?.offsetHeight ?? 0) + 12;
      const height = targets.length * 40;
      const available = window.innerHeight - height - 12;
      const cover = document.getElementById(targets.at(-1) ?? '');
      const center = cover ? cover.offsetTop - report.offsetTop + cover.offsetHeight / 2 + (header?.offsetHeight ?? 0) : window.innerHeight / 2;
      const next = gutter >= 44 && available >= top ? {
        top: Math.min(available, Math.max(top, Math.round(center - height / 2))), insetInlineEnd: Math.round(gutter / 2 - 20),
      } : null;
      setMarkers(current => current?.top === next?.top && current?.insetInlineEnd === next?.insetInlineEnd ? current : next);
      queue();
    };
    const resize = new ResizeObserver(measure);
    resize.observe(report);
    if (header) resize.observe(header);
    measure();
    const release = () => { requested.current = null; };
    const onKey = (event: globalThis.KeyboardEvent) => {
      release();
      if (event.key === 'Escape') setDismissed(true);
    };
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', measure);
    window.addEventListener('wheel', release, { passive: true });
    window.addEventListener('pointerdown', release);
    window.addEventListener('keydown', onKey);
    return () => {
      resize.disconnect();
      cancelAnimationFrame(frame);
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', measure);
      window.removeEventListener('wheel', release);
      window.removeEventListener('pointerdown', release);
      window.removeEventListener('keydown', onKey);
    };
  }, [ids]);

  const jump = (id: string, behavior: ScrollBehavior) => {
    const section = document.getElementById(id);
    if (!section) return;
    requested.current = id;
    setActive(id);
    const heading = section.querySelector<HTMLElement>('h1, h2') ?? section;
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    section.scrollIntoView({ behavior, block: 'start' });
  };

  // Restore deep links after the report is loaded. Refreshes must not interrupt reading.
  useEffect(() => {
    const hash = demoBuild ? '' : location.hash.slice(1);
    const id = hash || initial.current;
    if (!id || !ids.split(' ').includes(id)) { handled.current = null; return; }
    if (!ready || handled.current === id) return;
    const frame = requestAnimationFrame(() => {
      handled.current = id;
      initial.current = undefined;
      jump(id, 'instant');
    });
    return () => cancelAnimationFrame(frame);
  }, [location.hash, ids, ready]);

  useEffect(() => {
    const nav = strip.current;
    const current = nav?.querySelector('a[aria-current]');
    if (!nav || !current || nav.contains(document.activeElement)) return;
    const rect = nav.getBoundingClientRect(), item = current.getBoundingClientRect();
    const left = item.left < rect.left ? item.left - rect.left - 4 : item.right > rect.right ? item.right - rect.right + 4 : 0;
    if (left) nav.scrollBy({ left, behavior: motion() });
  }, [active, markers]);

  const label = t('report-sections', 'Report sections');
  const links = (vertical: boolean) => items.map(([id, short, title]) =>
    <a key={id} href={'#' + id} aria-current={id === active ? 'location' : undefined}
      onFocus={() => setDismissed(false)} onPointerEnter={() => setDismissed(false)}
      onClick={event => {
        if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey) return;
        event.preventDefault();
        initial.current = undefined;
        handled.current = id;
        if (!demoBuild) void navigate({ search: location.search, hash: '#' + id }, { replace: true, preventScrollReset: true });
        // Wait for the selected carousel slide to become visible before focusing its heading.
        requestAnimationFrame(() => { if (handled.current === id) jump(id, motion()); });
      }}>
      {vertical ? <span><bdi>{title ?? short}</bdi></span> : short}
    </a>);

  return <>
    <nav ref={strip} className="report-nav" data-markers={!!markers} hidden={player && !!markers}
      aria-label={label} onKeyDown={event => moveFocus(event, false)}>{links(false)}</nav>
    {markers && createPortal(<nav className="report-markers" aria-label={label} data-dismissed={dismissed}
      style={markers} onKeyDown={event => moveFocus(event, true)}>{links(true)}</nav>, document.body)}
  </>;
}

