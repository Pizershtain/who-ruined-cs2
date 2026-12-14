import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { mapThumbnail, mapRadar } from '../shared/map-art.js';
import './landing.css';

const exampleRounds = 'AAAABABBBABAAABAAAA';

export function LandingPage() {
  const { t, i18n } = useTranslation('home');
  const common = useTranslation().t;
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const backdrop = mapThumbnail('de_cache');
  const radar = mapRadar('de_cache');
  return <div className="public-home">
    <section className="public-hero">
      <img className="public-backdrop" alt="" fetchPriority="high" src="/who-ruined/ui/ambient.png"/>
      <div className="container public-hero-inner">
        <div className="public-intro">
          <span className="public-label">{t('landing-kicker', 'Counter-Strike 2 match analysis')}</span>
          <h1 dir="ltr">WHO <span>RUINED</span></h1>
          <p>{t('landing-tagline', 'See who shaped the match. Review the demo round by round and compare each player’s contribution.')}</p>
          <div className="public-actions">
            <Link className="button primary" to="/analyze">{common('nav-analyze', 'Analyze a match')}</Link>
            <Link className="button secondary" to="/about">{common('nav-method', 'How it works')}</Link>
          </div>
        </div>
        <a className="public-example" href="#example-report" onClick={event => {
          event.preventDefault();
          const section = document.getElementById('example-report');
          section?.focus({ preventScroll: true });
          section?.scrollIntoView({ behavior: matchMedia('(prefers-reduced-motion: reduce)').matches ? 'instant' : 'smooth' });
        }}>
          {backdrop && <img alt="" width="54" height="34" src={backdrop}/>}
          <strong><bdi>Cache</bdi></strong><bdi dir="ltr">{number.format(13)} : {number.format(6)}</bdi>
          <span>{t('landing-sample', 'Example report')} <span aria-hidden="true">→</span></span>
        </a>
      </div>
    </section>
    <section className="container public-overview" id="example-report" tabIndex={-1}>
      <span className="public-label">{t('landing-sample', 'Example report')}</span>
      <h2>{t('landing-overview', 'What the match reveals')}</h2>
      <div className="public-features">
        <article>
          <h3>{t('landing-rounds', 'How the match unfolded')}</h3>
          <p>{t('landing-rounds-note', 'See which team took each round before and after the side switch.')}</p>
          <div className="public-sample public-rounds">
            <strong>{t('landing-wins', 'Round wins')}</strong>
            <span className="public-chart" aria-hidden="true">{Array.from(exampleRounds, (team, index) =>
              <span key={index} data-winner={team}/>)}</span>
            <span className="public-legend">
              <span data-winner="A">{t('landing-team', 'Team {{team}}', { team: number.format(1) })}</span>
              <span data-winner="B">{t('landing-team', 'Team {{team}}', { team: number.format(2) })}</span>
            </span>
          </div>
        </article>
        <article>
          <h3>{t('landing-players', 'Who contributed')}</h3>
          <p>{t('landing-players-note', 'Compare player stats for the match and separately for CT and T.')}</p>
          <div className="public-sample public-player">
            <strong><bdi>kubi</bdi></strong>
            <span><bdi>{number.format(113.2)}</bdi> <small>ADR</small></span>
          </div>
        </article>
        <article>
          <h3>{t('landing-replay', 'What happened in a round')}</h3>
          <p>{t('landing-replay-note', 'Find a moment on the timeline and watch it on the map.')}</p>
          <div className="public-sample public-map">
            {radar && <img alt="" src={radar} width="60" height="60" loading="lazy"/>}
            <div><span><bdi>Cache</bdi></span><strong>{t('landing-round', 'Round {{round}}', { round: number.format(10) })}</strong></div>
          </div>
        </article>
      </div>
    </section>
  </div>;
}
