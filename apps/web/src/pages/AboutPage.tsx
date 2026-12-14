import { AnalysisSteps } from '../shared/ui/AnalysisSteps.js';
import { mapRadar } from '../shared/map-art.js';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import './about.css';

export function AboutPage() {
  const { t } = useTranslation('about');
  const { t: home } = useTranslation('home');
  const { t: match } = useTranslation('match');
  const { t: common } = useTranslation();
  const questions = [
    [t('guide-files', 'Which recordings can I upload?'), t('guide-files-answer', 'Choose up to three unpacked CS2 .dem files of up to 512 MiB each.')],
    [t('faq-ratings', 'Where are the ratings?'), t('guide-rating-answer', 'Select a name in the scoreboard and open the player report. The rating section shows the starting value and how each group of actions affected it.')],
    [t('faq-metrics', 'How should I read the metrics?'), match('metric-definitions-rating', 'ADR is average damage per verified round. KAST is the percentage of rounds with a kill, assist, survival or trade. The dimensionless rating is experimental, uncalibrated and not a claim of intentional harm.')],
    [t('faq-missing', 'Why are some values unavailable?'), t('uncertainty-text', 'A dash means unavailable, not zero. Partial matches show their quality issues. An ordinary death is never presented as a proven mistake.')],
    [t('faq-storage', 'Where is my demo stored?'), home('recent-note', 'Stored on this analysis server')],
  ] as const;
  return <article className="guide-page">
    <header>
      <p className="kit-eyebrow">{home('upload-kicker', 'Demo analysis')}</p>
      <h1>{common('nav-method', 'How it works')}</h1>
    </header>
    <AnalysisSteps/>
    <section className="guide-help">
      <div><p className="kit-eyebrow">{t('guide-help', 'Help')}</p><h2>{t('faq-title', 'Questions, answered')}</h2></div>
      <dl>{questions.map(([question, answer]) => <div key={question}><dt>{question}</dt><dd>{answer}</dd></div>)}</dl>
    </section>
    <footer><Link className="button primary" to="/analyze">{t('guide-go', 'Go to upload')}</Link></footer>
  </article>;
}
export function NotFoundPage() {
  const radar = mapRadar('de_cache');
  const { t } = useTranslation();
  return <section className="lost-page">
    <div><p className="kit-eyebrow">{t('error-404', 'Error 404')}</p>
      <h1>{t('page-not-found', 'Page not found')}</h1>
      <p>{t('page-not-found-note', 'This link does not lead to a report. Head back and choose a match.')}</p>
      <Link className="button primary" to="/">{t('return-home', 'Back to home')}</Link>
    </div>
    <div aria-hidden="true">{radar && <img alt="" src={radar}/>}404</div>
  </section>;
}
