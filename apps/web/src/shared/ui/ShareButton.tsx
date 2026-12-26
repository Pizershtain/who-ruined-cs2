import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
import { publicShareLink, socialLinks } from './share-links.js';
import { Sheet } from './Story.js';
import { reportImage } from './share-image.js';
import './share.css';

type Options = { title: string; context: string; image?: string | undefined; url?: string; className?: string; label?: string };

function download(file: File) {
  const link = document.createElement('a');
  link.href = URL.createObjectURL(file);
  link.download = file.name;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(link.href), 30000);
}

export function ShareButton({ title, context, image, url, className = '', label }: Options) {
  const { t, i18n } = useTranslation();
  const { t: player } = useTranslation('player');
  const trigger = useRef<HTMLButtonElement>(null);
  const [block, setBlock] = useState<HTMLElement | null>(null);
  const [file, setFile] = useState<File | null>();
  const [status, setStatus] = useState<'copied' | 'manual' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const share = t('share', 'Share');
  const language = i18n.resolvedLanguage ?? 'en';
  const link = block && publicShareLink(location.origin, url ?? location.pathname, block.id, language);
  const fields = link?.values;
  const scope = fields?.side ?? fields?.scoreScope ?? fields?.metricsScope ?? fields?.compareScope ?? fields?.scope;
  const description = [
    title, context, scope === 'CT' || scope === 'T' ? scope : null,
    fields?.radar && (fields.radar === 'classic' ? player('adaptive-classic', 'Classic') : player('adaptive-mode', 'Adaptive')),
    fields?.map, fields?.limit && player('analytics-limit', 'Most recent matches') + ' ' + fields.limit,
    fields?.from, fields?.to,
    fields?.period === 'half' && player('analytics-half', 'Split selected history in half'),
    fields?.period === '1' && player('profile-match-vs-match', 'Match vs match'),
    fields?.period === '10' && player('analytics-ten', 'Latest 10 vs previous 10'),
    fields?.period === '20' && player('analytics-twenty', 'Latest 20 vs previous 20'),
    fields?.period === 'none' && player('analytics-none', 'Single period'),
    fields?.outcome === 'WIN' && player('analytics-result-win', 'Win'),
    fields?.outcome === 'LOSS' && player('analytics-result-loss', 'Loss'),
    fields?.outcome === 'DRAW' && player('draw', 'Draw'),
    fields?.outcome === 'UNKNOWN' && player('analytics-result-unknown', 'Unknown'),
    'Who Ruined CS2',
  ].filter(Boolean).join(' · ');
  const networks = link && socialLinks(link.href, description);
  const opened = useRef(false);
  useEffect(() => {
    if (opened.current && !block) trigger.current?.focus({ preventScroll: true });
    opened.current = !!block;
  }, [block]);
  useEffect(() => {
    if (!block) return;
    let active = true;
    const frame = requestAnimationFrame(() => {
      void reportImage(block, context).then(result => { if (active) setFile(result); }, () => { if (active) setFile(null); });
    });
    return () => { active = false; cancelAnimationFrame(frame); };
  }, [block, context, attempt]);

  async function send(action: 'image' | 'link' | 'copy') {
    setStatus(null);
    const heading = context + ' · ' + title;
    if (!link && action !== 'image') return;
    try {
      if (action === 'image') {
        if (!file) { setFile(undefined); setAttempt(value => value + 1); return; }
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ title: heading, files: [file] });
        else download(file);
      } else if (link && action === 'link') {
        if (navigator.share) await navigator.share({ title: heading, text: description, url: link.href });
        else setStatus('manual');
      } else if (link) {
        await navigator.clipboard.writeText(link.href);
        setStatus('copied');
      }
    } catch (error) {
      if (error instanceof DOMException && error.name === 'AbortError') return;
      if (action === 'image' && file) download(file);
      else setStatus('manual');
    }
  }
  const actions = [
    { id: 'image', name: t('share-image', 'Share image'), description: file === null ? t('share-retry', 'Could not create image. Try again') : t('share-png', 'PNG of the selected data') },
    { id: 'link', name: t('share-link', 'Share link'), description: t('share-app', 'Choose an app') },
    { id: 'copy', name: t('share-copy', 'Copy link'), description: t('share-clipboard', 'Save to clipboard') },
  ] as const;
  return <>
    <button className={'wr-share ' + className} data-share-exclude="" ref={trigger} type="button" aria-haspopup="dialog"
      aria-label={(label ?? share) + ' · ' + title} onClick={event => {
        setFile(undefined);
        setStatus(null);
        const button = event.currentTarget;
        setBlock(button.closest<HTMLElement>('[data-share-block]') ?? button.closest('section') ?? button.parentElement);
      }}><img alt="" src="/who-ruined/image.svg" width="17" height="17"/><span>{label ?? share}</span></button>
    {block && createPortal(<Sheet className="wr-share-dialog" title={<span>{image && <img src={image} alt=""/>}<span>{share}<small><bdi>{context}</bdi> · {title}</small></span></span>}
      onClose={() => { setBlock(null); setFile(undefined); }}>
      {networks && <div className="wr-share-social">
        <a href={networks.VK} target="_blank" rel="noopener noreferrer">
          <svg width="24" height="24" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M12.8 18.2C5.4 18.2 1.2 13.2 1 5h3.8c.2 6 2.8 8.6 4.9 9.2V5h3.6v5.3c2-.2 4.2-2.6 4.9-5.3h3.6c-.6 3.2-3.1 5.6-4.9 6.6 1.8.8 4.7 2.9 5.8 6.6h-4c-.8-2.5-2.9-4.4-5.4-4.7v4.7z"/>
          </svg>
          <bdi>VK</bdi>
        </a>
        <a href={networks.Telegram} target="_blank" rel="noopener noreferrer">
          <svg width="23" height="23" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
            <path d="M2 11.4 20.8 4c1.3-.5 2 .3 1.7 1.9l-3.1 13.6c-.2 1.1-.9 1.4-1.9.8l-5.8-4.2c-.9-.6-.9-1 0-1.9l6.6-6.1c.4-.5.1-.6-.4-.3l-9.2 6c-.6.4-1.2.5-2 .2L2 12.6q-1.6-.6 0-1.2"/>
          </svg>
          <bdi>Telegram</bdi>
        </a>
      </div>}
      {actions.filter(action => link || action.id === 'image').map(action =>
        <button key={action.id} className="wr-share-option" type="button" disabled={action.id === 'image' && file === undefined} onClick={() => void send(action.id)}>
          <img alt="" src={'/who-ruined/' + action.id + '.svg'}/>
          <span>{action.name}<small>{action.description}</small></span>
          <img alt="" width="16" src="/who-ruined/chevron-right.svg"/>
        </button>)}
      {status === 'copied' && <p role="status">{t('share-copied', 'Link copied')}</p>}
      {status === 'manual' && link && <label>{t('share-manual', 'Select and copy the link below.')}
        <input readOnly aria-label={t('share-copy', 'Copy link')} value={link.href} dir="ltr" onFocus={event => event.currentTarget.select()}/>
      </label>}
    </Sheet>, document.body)}
  </>;
}
