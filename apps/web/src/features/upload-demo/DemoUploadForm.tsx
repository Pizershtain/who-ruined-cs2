import { LinkImport } from './LinkImport.js';
import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { uploadDestination } from './admission.js';
import { batchLimit, freeSlots, uploadQueue, useTransfers } from './upload-queue.js';
import { TransferList } from './TransferList.js';
import type { MatchList } from './api.js';
import './upload.css';

export function DemoUploadForm({ compact = false, restored = [] }: {
  compact?: boolean;
  restored?: MatchList['items'];
}) {
  const { t, i18n } = useTranslation('home');
  const input = useRef<HTMLInputElement>(null);
  const queue = useRef<HTMLDivElement>(null);
  const [dragging, setDragging] = useState(false);
  const [limit, setLimit] = useState(false);
  const [target, setTarget] = useState<number>();
  const entries = useTransfers();
  const recovered = restored.filter((item) => !entries.some(({ state }) => state.kind === 'accepted' && state.result.matchId === item.id));
  const reserved = recovered.filter((item) => item.status !== 'FAILED' && item.status !== 'CANCELLED').length;
  const slots = freeSlots(entries, reserved);
  const full = slots === 0;
  const navigate = useNavigate();
  const { hash } = useLocation();

  useEffect(() => {
    if (compact || hash !== '#queue') return;
    const timer = window.requestAnimationFrame(() => queue.current?.focus());
    return () => window.cancelAnimationFrame(timer);
  }, [compact, hash]);

  useEffect(() => {
    const entry = entries.find(({ id }) => id === target);
    if (entry?.state.kind !== 'accepted') return;
    const destination = uploadDestination(entry.state.result);
    void navigate(destination.to, { state: destination.state });
  }, [target, entries, navigate]);

  function select(sources: readonly File[]) {
    if (!sources.length) return false;
    const selection = uploadQueue.select(sources, reserved);
    setLimit(!selection);
    if (!selection) return false;
    setTarget(selection.autoOpen);
    if (!compact) window.requestAnimationFrame(() => queue.current?.focus());
    return true;
  }

  const choose = () => { if (!full) input.current?.click(); };
  const pick = <button type="button" className={compact ? 'drop-zone' : 'demo-drop'} data-dragging={dragging}
    onClick={choose} disabled={full}
    onDragOver={(event) => { event.preventDefault(); if (!full) setDragging(true); }}
    onDragLeave={(event) => {
      if (!(event.relatedTarget instanceof Node) || !event.currentTarget.contains(event.relatedTarget)) setDragging(false);
    }}
    onDrop={(event) => { event.preventDefault(); setDragging(false); if (!full) select(Array.from(event.dataTransfer.files)); }}>
    <span className="demo-symbol" aria-hidden="true">↑</span>
    <strong className="demo-drop-desktop">{t('drop-demos', 'Drop your demos here')}</strong>
    <strong className="demo-drop-mobile">{t('file-input', 'Choose a CS2 demo')}</strong>
    <span>{slots === 1 ? t('capacity-one', 'Add one more .dem file')
      : slots === 2 ? t('capacity-two', 'Add up to two more .dem files')
      : t('batch-size', 'Up to 3 .dem files at once')}<br/>{t('file-size', 'Up to 512 MiB each')}</span>
    {!compact && <span className="button primary">{t('choose-files', 'Choose files')}</span>}
  </button>;

  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const capacity = <div className="demo-slots" role="status">
    <span className={full ? 'pill warning' : 'pill success'}>
      <bdi dir="ltr">{number.format(batchLimit - slots)}/{number.format(batchLimit)}</bdi> · {full
        ? t('slots-full', 'Queue full') : slots === 1 ? t('slots-one', 'One slot left') : t('slots-available', 'Slots available')}
    </span>
    {full && <p id="demo-full">{t('slots-wait', 'Wait for analysis to finish or remove a waiting match.')}</p>}
  </div>;

  return <div className={compact ? 'upload-card profile-upload' : 'demo-form'}
    onDragOver={(event) => { if (full) { event.preventDefault(); event.dataTransfer.dropEffect = 'none'; } }}
    onDrop={(event) => { if (full) event.preventDefault(); }}>
    <input ref={input} type="file" accept=".dem" multiple={slots > 1} disabled={full} className="sr-only" tabIndex={-1}
      aria-label={t('file-input', 'Choose a CS2 demo')}
      onChange={(event) => { select(Array.from(event.target.files ?? [])); event.target.value = ''; }}/>
    {compact && full ? <div className="demo-panel demo-full">
      {capacity}
      <div className="demo-actions">
        <button type="button" className="button secondary" disabled aria-describedby="demo-full">{t('file-source', '.dem file')}</button>
      </div>
    </div> : compact ? pick : <>
      {capacity}
      <div className="demo-grid">
        <div className="demo-panel demo-files">
          <h2>{t('file-source', '.dem file')}</h2>
          {pick}
        </div>
        <LinkImport/>
      </div>
    </>}
    {limit && !full && <p className="inline-alert danger" role="alert">{t('batch-full', 'Choose up to three demos. Remove a waiting or failed upload to free a slot.')}</p>}
    {(!compact || entries.length > 0) && <div ref={queue} tabIndex={-1} id={compact ? undefined : 'queue'} className="demo-section">
      <TransferList entries={entries} choose={choose} compact={compact} restored={recovered} reserved={reserved}/>
    </div>}
  </div>;
}
