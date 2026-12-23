import { useQuery } from '@tanstack/react-query';
import { randomReportId } from '../features/upload-demo/index.js';
import { errorMessage } from '../shared/messages.js';
import { demoBuild } from '../shared/env.js';
import { Link, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { mapRadar } from '../shared/map-art.js';
import './landing.css';

const exampleRounds = 'AAAABABBBABAAABAAAA';

export function LandingPage() {
  const { t, i18n } = useTranslation('home');
  const common = useTranslation().t;
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const navigate = useNavigate();
  const example = useQuery({
    queryKey: ['random-report'],
    queryFn: ({ signal }) => randomReportId(signal),
    enabled: false,
    gcTime: 0,
    retry: false,
  });
  async function openExample() {
    const result = await example.refetch();
    if (result.isSuccess && result.data) void navigate('/matches/' + encodeURIComponent(result.data));
  }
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
        {demoBuild ? <Link className="public-example" to="/preview">{t('landing-sample', 'Example report')} →</Link> : <>
          <button type="button" className="public-example" disabled={example.isFetching} onClick={() => void openExample()}>
            <span>{example.isFetching ? common('loading', 'Loading…') : t('landing-sample', 'Example report')} <span aria-hidden="true">→</span></span>
          </button>
          {!example.isFetching && example.isError && <p role="alert">{errorMessage(example.error, common)}</p>}
          {!example.isFetching && example.isSuccess && example.data === null && <p role="status">{t('recent-empty', 'No reports yet')}</p>}
        </>}
      </div>
    </section>
    <section className="container public-overview">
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
