import { Suspense, useEffect, useId, useLayoutEffect, useRef, useState } from 'react';
import { Link, NavLink, Outlet, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { brand } from '../brand.js';
import { Icon } from '../shared/ui/Icon.js';
import { usePresence } from '../shared/ui/Disclosure.js';
import { ConnectionStatus, LoadingState } from '../shared/ui/States.js';
import { JobSkeleton, ReportSkeleton } from '../shared/ui/Skeleton.js';
import { LanguageSwitcher } from '../shared/i18n/LanguageSwitcher.js';
import { demoBuild } from '../shared/env.js';
import { AuthNavigation } from '../features/auth/index.js';

function Brand() {
  return <Link to="/" className="brand" aria-label={brand.name} dir="ltr">
    <span className="brand-mark"><img width="25" height="25" alt="" src="/who-ruined/brand.svg"/></span>
    <span>{brand.shortName}<b>{brand.suffix}</b></span>
  </Link>;
}

function HeaderNavigation() {
  const { t } = useTranslation();
  const id = useId();
  const root = useRef<HTMLDivElement>(null);
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const menu = usePresence(open);
  useEffect(() => {
    if (!open) return;
    const dismiss = (event: PointerEvent) => {
      if (event.target instanceof Node && !root.current?.contains(event.target)) setOpen(false);
    };
    root.current?.querySelector<HTMLAnchorElement>('.header-links nav a')?.focus({ preventScroll: true });
    const desktop = window.matchMedia('(min-width: 56rem)');
    const resize = () => setOpen(false);
    desktop.addEventListener('change', resize);
    document.addEventListener('pointerdown', dismiss);
    return () => {
      desktop.removeEventListener('change', resize);
      document.removeEventListener('pointerdown', dismiss);
    };
  }, [open]);
  return <div ref={root} className="header-navigation" onBlur={event => {
    if (!event.currentTarget.contains(event.relatedTarget)) setOpen(false);
  }} onKeyDown={event => {
    if (open && event.key === 'Escape') { setOpen(false); trigger.current?.focus(); }
  }}>
    <button ref={trigger} className="icon-button mobile-nav-trigger" type="button" aria-label={t('navigation', 'Main navigation')} aria-controls={id} aria-expanded={open} onClick={() => setOpen(value => !value)}>
      <img src="/who-ruined/ui/menu.svg" alt="" width="20" height="20"/>
    </button>
    <div id={id} onClick={event => { if (event.target instanceof Element && event.target.closest('a')) setOpen(false); }} className="header-links" data-open={open} data-leaving={menu.leaving}
      inert={menu.leaving && window.matchMedia('(width < 56rem)').matches}>
      <div className="mobile-only nav-bar">
        <Brand/>
        <button type="button" className="icon-button nav-close" aria-label={t('close-menu', 'Close menu')} onClick={() => {
          setOpen(false);
          trigger.current?.focus({ preventScroll: true });
        }}><Icon name="close"/></button>
      </div>
      <nav aria-label={t('navigation', 'Main navigation')}>
        <NavLink className="mobile-only" to="/" onClick={() => setOpen(false)}>{t('nav-home', 'Home')}</NavLink>
        <NavLink to="/analyze" onClick={() => setOpen(false)}>{t('nav-analyze', 'Analyze a match')}</NavLink>
        <NavLink to="/about" onClick={() => setOpen(false)}>{t('nav-method', 'How it works')}</NavLink>
      </nav>
      <AuthNavigation/>
    </div>
  </div>;
}

export function Layout() {
  const { t, i18n } = useTranslation();
  const location = useLocation();
  const landing = location.pathname === '/';
  const headerRef = useRef<HTMLElement>(null);
  useLayoutEffect(() => {
    const header = headerRef.current;
    if (!header) return;
    const root = document.documentElement;
    const updateHeight = () => root.style.setProperty('--site-header-height', `${header.getBoundingClientRect().height}px`);
    updateHeight();
    const observer = new ResizeObserver(updateHeight);
    observer.observe(header, { box: 'border-box' });
    return () => {
      observer.disconnect();
      root.style.removeProperty('--site-header-height');
    };
  }, []);
  useEffect(() => {
    document.documentElement.lang = i18n.resolvedLanguage ?? 'en';
    document.documentElement.dir = i18n.dir();
    const canonical = document.querySelector<HTMLMetaElement>('meta[property="og:url"]');
    if (canonical?.content === window.location.origin + location.pathname + location.search) return;
    if (canonical) {
      canonical.remove();
      document.querySelector('meta[property="og:image"]')?.remove();
      document.querySelector('meta[property="og:title"]')?.setAttribute('content', brand.name);
    }
    document.title = brand.name;
    const description = t('site-description', 'CS2 match analysis. Explore players, rounds and the evidence behind every result.');
    document.querySelector('meta[name="description"]')?.setAttribute('content', description);
    document.querySelector('meta[property="og:description"]')?.setAttribute('content', description);
  }, [i18n, i18n.resolvedLanguage, t, location.pathname, location.search]);
  useEffect(() => {
    if (demoBuild || !window.location.hash) window.scrollTo(0, 0);
    document.getElementById('main')?.focus({ preventScroll: true });
  }, [location.pathname]);

  const report = location.pathname.startsWith('/matches/');
  const workspace = location.pathname === '/analyze';
  const fallback = location.pathname.startsWith('/jobs/') ? <JobSkeleton/> : location.pathname.startsWith('/matches/') ? <ReportSkeleton kind={location.pathname.includes('/players/') ? 'player' : 'match'}/> : <LoadingState/>;
  return <div className={`app-shell ${landing ? 'is-landing' : ''} ${report ? 'is-report' : ''} ${workspace ? 'is-workspace' : ''}`}>
    <a className="skip-link" href="#main" onClick={(event) => { event.preventDefault(); document.getElementById('main')?.focus(); }}>{t('skip-content', 'Skip to content')}</a>
    <header ref={headerRef} className="site-header"><div className="container header-inner">
      <Brand/>
      <HeaderNavigation key={`navigation-${location.pathname}`}/>
      <LanguageSwitcher key={location.pathname}/>
    </div></header>
    <ConnectionStatus/>
    <main id="main" tabIndex={-1} className={landing ? 'main-content landing-main' : 'container main-content'}><div className="route-view" key={location.pathname}><Suspense fallback={fallback}><Outlet/></Suspense></div></main>
    <footer className="wr-footer"><div className="container">
      <Brand/>
      <nav><Link to="/about">{t('nav-method', 'How it works')}</Link><Link to="/analyze">{t('nav-analyze', 'Analyze a match')}</Link></nav>
    </div></footer>
  </div>;
}

