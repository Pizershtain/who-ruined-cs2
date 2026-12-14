import { useId, useLayoutEffect, useRef, useState, type KeyboardEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { mapBackground, mapRadar } from '../map-art.js';

const scenes = ['upload', 'nuke', 'ancient', 'inferno'] as const;

// Fixed examples from the illustrated Cache walkthrough. Never use these values in a match report.
function LessonExample({ chapter }: { chapter: number }) {
  const { t, i18n } = useTranslation('about');
  const { t: match } = useTranslation('match');
  const { t: home } = useTranslation('home');
  const format = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 });
  const rounds = match('round-count', '{{count}} rounds', { count: 19, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' });
  const example = home('landing-sample', 'Example report');
  const radar = mapRadar('de_cache');
  const photo = mapBackground('de_cache');
  if (chapter === 0) return <figure className="guide-example guide-cover">
    <div>{photo && <img src={photo} alt=""/>}<p>{example}</p><strong>Cache</strong></div>
    <figcaption><div><b>{match('awards-label', 'Match results')}</b><p>{rounds}</p></div><bdi dir="ltr">{format.format(13)} : {format.format(6)}</bdi></figcaption>
  </figure>;
  if (chapter === 1) return <figure className="guide-example guide-round">
    <figcaption><b>{t('guide-example', 'Example 2D replay')}</b><bdi>Cache</bdi></figcaption>
    <div className="guide-board">
      {radar && <img alt="" src={radar}/>}
      <div>
        <p className="kit-eyebrow">{t('guide-end', 'End of round')}</p>
        <strong>{match('round-label', 'Round {{round}}', { round: 10 })}</strong>
        <bdi dir="ltr">kubi · 13 / 6 / 1</bdi>
        <p>{t('guide-cumulative', 'Total K/D/A so far')}</p>
      </div>
    </div>
    <div className="guide-track">
      <div>{Array.from({ length: 19 }, (_, i) => <span key={i} data-filled={i < 10}/>)}</div>
      <span>{match('round-label', 'Round {{round}}', { round: 1 })}</span><bdi dir="ltr">10 / 19</bdi>
      <span>{match('round-label', 'Round {{round}}', { round: 19 })}</span>
    </div>
  </figure>;
  if (chapter === 2) return <figure className="guide-example guide-versus">
    <figcaption><b>{match('comparison', 'Player comparison')}</b><span>Cache · {rounds}</span></figcaption>
    <div><div><bdi>kubi</bdi><strong dir="ltr">23 / 10 / 4</strong></div>
      <div><bdi>Sp@rt@cus</bdi><strong dir="ltr">17 / 11 / 4</strong></div></div>
    <dl>{([['ADR', 113.2, 97.9], [match('he-damage', 'HE damage'), 116, 92], [match('mr-hs', 'Headshots'), 19, 4]] as const).map(([label, a, b]) =>
      <div key={label}><dt>{label}</dt><dd>{format.format(a)}</dd><dd>{format.format(b)}</dd></div>)}</dl>
  </figure>;
  return <figure className="guide-example guide-source">
    <figcaption><b>{t('guide-source', 'Get a demo')}</b><span>CS2</span></figcaption>
    <div><span dir="ltr">.dem</span><div><b>{t('guide-download', 'Download the recording')}</b><p>{home('batch-size', 'Up to 3 .dem files at once')} · {home('file-size', 'Up to 512 MiB each')}</p></div></div>
    <div><span>Steam</span><div><b>{t('guide-copy', 'Copy a Steam link')}</b><p>{home('upload-lead', 'Upload a CS2 recording or check a Steam match link.')}</p></div></div>
  </figure>;
}

export function AnalysisSteps() {
  const { t, i18n } = useTranslation('about');
  const { t: match } = useTranslation('match');
  const [chapter, setChapter] = useState(0);
  const id = useId();
  const tabs = useRef<HTMLDivElement>(null);
  const touch = useRef<{ x: number; y: number } | null>(null);
  const format = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 });
  const chapters = [
    { tab: t('guide-upload', 'Upload'), title: t('guide-recording', 'Upload a match recording'), intro: t('guide-overview', 'Who Ruined turns a CS2 demo into a report with the map, final score, rounds and player stats.'),
      tips: [[t('guide-add', 'Add a file'), t('guide-drop', 'On the upload page, choose .dem file. Drag a recording into the drop zone or select it from your device.')], [t('guide-open', 'Open the result'), t('guide-queue', 'Add up to three files, each up to 512 MiB. Once a match is processed, find it by map and score in Recent matches.')]] },
    { tab: match('rounds', 'Rounds'), title: t('guide-round', 'Review a round'), intro: t('guide-replay', 'Open the 2D replay from the match report and select a round on the timeline.'),
      tips: [[t('guide-seek', 'Rewind a play'), t('guide-pause', 'Pause at the first encounter. Compare player positions before and after the exchange.')], [t('guide-timeline', 'Check the timeline'), t('guide-totals', 'The player report shows cumulative K/D/A, ADR, HE damage and headshots at the end of each round.')]] },
    { tab: t('guide-players', 'Players'), title: t('guide-compare', 'Compare two players'), intro: t('guide-pick', 'Select a name on the scoreboard to see what contributed to the player’s rating.'),
      tips: [[t('guide-match', 'Start with the whole match'), t('guide-difference', 'On Cache, kubi averaged {{first}} damage per round and Sp@rt@cus averaged {{second}} over 19 rounds.', { first: format.format(113.2), second: format.format(97.9) })],
        [t('guide-sides', 'Then compare sides'), t('guide-switch', 'Switch between All, CT and T to compare the same players on defense and attack.')]] },
    { tab: t('guide-source', 'Get a demo'), title: t('guide-find', 'Where to find a demo'), intro: t('guide-cs', 'Open your match history in CS2 and select the match you want to review.'),
      tips: [[t('guide-download', 'Download the recording'), t('guide-unpack', 'If you downloaded an archive, extract the .dem file and drag it to the upload page.')], [t('guide-copy', 'Copy a Steam link'), t('guide-steam', 'Use Share on the match card to copy the link or code. You can check its format here. Upload the .dem file to start the analysis.')]] },
  ] as const;
  const track = useRef<HTMLDivElement>(null);
  const story = useRef<HTMLElement>(null);
  const geometry = useRef({ top: 0, step: 0 });
  useLayoutEffect(() => {
    const parent = track.current, panel = story.current;
    if (!parent || !panel) return;
    let frame = 0, overflow = 0;
    const update = () => {
      frame = 0;
      const { top, step } = geometry.current;
      if (!step) return;
      const y = Math.max(0, top - parent.getBoundingClientRect().top);
      const index = Math.min(3, Math.floor(y / step));
      const local = y - index * step;
      const progress = Math.min(1, local / step);
      // Oversize chapters scroll through their example first. The last chapter exits in normal document flow.
      panel.style.setProperty('--reading-offset', -(index === 3 ? 0 : Math.min(local, overflow)) + 'px');
      panel.style.setProperty('--pan-scale', String(1.045 - progress * .045));
      panel.style.setProperty('--pan-shade', String(Math.max(0, progress - .75) * 1.4));
      setChapter(index);
    };
    const queue = () => { if (!frame) frame = requestAnimationFrame(update); };
    const measure = () => {
      const top = parseFloat(getComputedStyle(panel).top) || 0;
      const height = panel.offsetHeight;
      const viewport = Math.max(200, window.innerHeight - top - 12);
      overflow = Math.max(0, height - viewport);
      const step = Math.ceil(overflow + Math.max(260, Math.min(620, viewport * .65)));
      geometry.current = { top, step };
      parent.style.height = height + 3 * step + 'px';
      queue();
    };
    const observer = new ResizeObserver(measure);
    observer.observe(panel);
    const header = document.querySelector('.site-header');
    if (header) observer.observe(header);
    window.addEventListener('scroll', queue, { passive: true });
    window.addEventListener('resize', measure);
    measure();
    return () => {
      observer.disconnect();
      window.removeEventListener('scroll', queue);
      window.removeEventListener('resize', measure);
      cancelAnimationFrame(frame);
    };
  }, []);
  const rtl = i18n.dir() === 'rtl';
  function select(index: number, focus = false) {
    if (index < 0 || index >= chapters.length) return;
    setChapter(index);
    if (focus) tabs.current?.querySelectorAll('button')[index]?.focus({ preventScroll: true });
    const { top, step } = geometry.current;
    if (track.current && step) {
      const y = window.scrollY + track.current.getBoundingClientRect().top - top + step * index + 1;
      window.scrollTo({ top: y, behavior: 'instant' });
    }
  }
  function navigate(event: KeyboardEvent<HTMLElement>) {
    const forward = rtl ? 'ArrowLeft' : 'ArrowRight';
    const backward = rtl ? 'ArrowRight' : 'ArrowLeft';
    const last = chapters.length - 1;
    const index = event.key === forward ? (chapter + 1) % chapters.length :
      event.key === backward ? (chapter + last) % chapters.length :
      event.key === 'Home' ? 0 : event.key === 'End' ? last : null;
    if (index === null || event.altKey || event.ctrlKey || event.metaKey) return;
    event.preventDefault();
    select(index, true);
  }
  return <div className="guide-scroll" ref={track}><section className="guide-story" ref={story} onKeyDown={navigate}>
    <div className="guide-tabs" ref={tabs} role="tablist" aria-label={t('pipeline-title', 'From demo to report')}>
      {chapters.map(({ tab }, i) => <button key={i} type="button" role="tab" id={id + '-tab-' + i}
        tabIndex={i === chapter ? 0 : -1} aria-selected={chapter === i} aria-controls={id + '-panel'}
        onClick={() => select(i)}><bdi>{String(i + 1).padStart(2, '0')}</bdi>{tab}</button>)}
      <span aria-hidden="true" style={{ width: (chapter + 1) * 25 + '%' }}/>
    </div>
    <div className="guide-scene" role="tabpanel" id={id + '-panel'} aria-labelledby={id + '-tab-' + chapter} tabIndex={0}
      onTouchStart={event => {
        const first = event.touches[0];
        touch.current = first && event.touches.length === 1 ? { x: first.clientX, y: first.clientY } : null;
      }}
      onTouchCancel={() => { touch.current = null; }}
      onTouchEnd={event => {
        const start = touch.current;
        touch.current = null;
        const end = event.changedTouches[0];
        if (!start || !end || event.touches.length) return;
        const dx = end.clientX - start.x;
        if (Math.abs(dx) >= 50 && Math.abs(dx) > Math.abs(end.clientY - start.y) * 1.6) {
          select(chapter + ((dx > 0) === rtl ? 1 : -1));
        }
      }}>
      <div className="guide-panorama" aria-hidden="true">{scenes.map((scene, i) =>
        <img key={scene} alt="" data-active={chapter === i} src={'/who-ruined/guide/' + scene + '.jpg'}/>)}</div>
      {chapters.map((item, index) => <div className="guide-slide" key={index} inert={chapter !== index} data-active={chapter === index}>
        <div>
          <p className="guide-counter" aria-live="polite">{t('guide-step', 'Step {{step}} of 4', { step: format.format(index + 1) })}</p>
          <h2>{item.title}</h2><p>{item.intro}</p>
          <dl>{item.tips.map(([label, details]) => <div key={label}><dt>{label}</dt><dd>{details}</dd></div>)}</dl>
        </div>
        <LessonExample chapter={index}/>
      </div>)}
    </div>
    <div className="guide-actions">
      {chapter === chapters.length - 1 ? <Link className="button primary" to="/analyze">{t('guide-go', 'Go to upload')}</Link>
        : <span className="guide-scroll-hint"><span aria-hidden="true">↓</span> {t('guide-scroll', 'Scroll down')}</span>}
    </div>
  </section></div>;
}
