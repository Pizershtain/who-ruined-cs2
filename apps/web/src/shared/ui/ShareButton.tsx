import { useEffect, useRef, useState } from 'react';
import { createPortal } from 'react-dom';
import { useTranslation } from 'react-i18next';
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
  const { t } = useTranslation();
  const trigger = useRef<HTMLButtonElement>(null);
  const [block, setBlock] = useState<HTMLElement | null>(null);
  const [file, setFile] = useState<File | null>();
  const [status, setStatus] = useState<'copied' | 'manual' | null>(null);
  const [attempt, setAttempt] = useState(0);
  const share = t('share', 'Share');
  const link = new URL(url ?? location.pathname, location.origin);
  if (!url && block?.id) link.hash = block.id;
  const href = link.origin === location.origin && !link.username && !link.password ? link.href : location.origin;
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
    try {
      if (action === 'image') {
        if (!file) { setFile(undefined); setAttempt(value => value + 1); return; }
        if (navigator.canShare?.({ files: [file] })) await navigator.share({ title: heading, files: [file] });
        else download(file);
      } else if (action === 'link') {
        if (navigator.share) await navigator.share({ title: heading, url: href });
        else setStatus('manual');
      } else {
        await navigator.clipboard.writeText(href);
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
    {block && createPortal(<Sheet className="wr-share-dialog" title={<span>{image && <img src={image} alt=""/>}<span>{share}<small>{context}</small></span></span>}
      onClose={() => { setBlock(null); setFile(undefined); }}>
      {actions.map(action =>
        <button key={action.id} className="wr-share-option" type="button" disabled={action.id === 'image' && file === undefined} onClick={() => void send(action.id)}>
          <img alt="" src={'/who-ruined/' + action.id + '.svg'}/>
          <span>{action.name}<small>{action.description}</small></span>
          <img alt="" width="16" src="/who-ruined/chevron-right.svg"/>
        </button>)}
      {status === 'copied' && <p role="status">{t('share-copied', 'Link copied')}</p>}
      {status === 'manual' && <label>{t('share-manual', 'Select and copy the link below.')}
        <input readOnly aria-label={t('share-copy', 'Copy link')} value={href} onFocus={event => event.currentTarget.select()}/>
      </label>}
    </Sheet>, document.body)}
  </>;
}
