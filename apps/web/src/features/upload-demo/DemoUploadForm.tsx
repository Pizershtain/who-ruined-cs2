import { useEffect, useRef, useState } from 'react';
import { useLocation, useNavigate } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { displayMapName, mapCover } from '../../shared/map-art.js';
import { uploadDestination } from './admission.js';
import { batchLimit, freeSlots, uploadQueue, useTransfers, type VerifiedSteamMatch } from './upload-queue.js';
import { TransferList } from './TransferList.js';
import type { MatchList } from './api.js';
import './upload.css';

// Only a format check. Never request a user-supplied URL or treat a share code as a match ID.
const steamLink = /^(?:steam:\/\/rungame\/730\/\d+\/\+csgo_download_match(?:%20| ))?(CSGO(?:-[a-zA-Z0-9]{5}){5})$/u;
type CheckSteam = (code: string, signal: AbortSignal) => Promise<VerifiedSteamMatch>;

export function DemoUploadForm({ compact = false, restored = [], checkSteam }: {
  compact?: boolean;
  restored?: MatchList['items'];
  checkSteam?: CheckSteam;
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

  function select(sources: readonly (File | VerifiedSteamMatch)[]) {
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
    {full ? <div className="demo-panel demo-full">
      {capacity}
      <div className="demo-actions">
        <button type="button" className="button secondary" disabled aria-describedby="demo-full">{t('file-source', '.dem file')}</button>
        {!compact && <button type="button" className="button secondary" disabled aria-describedby="demo-full">{t('steam-source', 'Steam match')}</button>}
      </div>
    </div> : compact ? pick : <>
      {capacity}
      <div className="demo-grid">
        <div className="demo-panel demo-files">
          <h2>{t('file-source', '.dem file')}</h2>
          {pick}
        </div>
        <SteamSource checkSteam={checkSteam} choose={choose} add={(match) => select([match])}/>
      </div>
    </>}
    {limit && !full && <p className="inline-alert danger" role="alert">{t('batch-full', 'Choose up to three demos. Remove a waiting or failed upload to free a slot.')}</p>}
    {(!compact || entries.length > 0) && <div ref={queue} tabIndex={-1} id={compact ? undefined : 'queue'} className="demo-section">
      <TransferList entries={entries} choose={choose} compact={compact} restored={recovered} reserved={reserved}/>
    </div>}
  </div>;
}

function SteamSource({ checkSteam, choose, add }: {
  checkSteam: CheckSteam | undefined;
  choose: () => void;
  add: (match: VerifiedSteamMatch) => boolean;
}) {
  const { t, i18n } = useTranslation('home');
  const { t: matchText } = useTranslation('match');
  const input = useRef<HTMLInputElement>(null);
  const request = useRef<AbortController | null>(null);
  const [check, setCheck] = useState<'idle' | 'invalid' | 'local' | 'checking' | 'failed' | VerifiedSteamMatch>('idle');
  const match = typeof check === 'object' ? check : null;
  const art = mapCover(match?.map);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);

  useEffect(() => () => request.current?.abort(), []);

  function reset() {
    request.current?.abort();
    setCheck('idle');
  }

  async function submit() {
    if (match) {
      if (add(match)) {
        reset();
        if (input.current) input.current.value = '';
      }
      return;
    }
    const code = steamLink.exec(input.current?.value.trim() ?? '')?.[1];
    if (!code) { setCheck('invalid'); return; }
    if (!checkSteam) { setCheck('local'); return; }
    request.current?.abort();
    const controller = new AbortController();
    request.current = controller;
    setCheck('checking');
    try {
      const result = await checkSteam(code, controller.signal);
      if (!controller.signal.aborted) setCheck(result);
    } catch {
      if (!controller.signal.aborted) setCheck('failed');
    }
  }

  return <form className="demo-panel demo-steam" onSubmit={(event) => { event.preventDefault(); void submit(); }}>
    <h2>{t('steam-source', 'Steam match')}</h2>
    <p>{match ? t('steam-confirm', 'Check the map and round count before adding this match.')
      : t('steam-note', 'Paste the match link or code from CS2 to check its format. Analysis requires a local .dem file.')}</p>
    <label htmlFor="steam-match">{t('steam-code', 'Match link or code')}</label>
    <input ref={input} id="steam-match" autoComplete="off" autoCapitalize="none" spellCheck={false} dir="ltr"
      placeholder="CSGO-xxxxx-xxxxx-xxxxx-xxxxx-xxxxx" maxLength={256}
      aria-invalid={check === 'invalid'} aria-describedby={check === 'idle' ? undefined : 'steam-feedback'} onChange={reset}/>
    {!match && <button type="submit" className="button secondary" disabled={check === 'checking'}>
      {check === 'checking' && <span className="spinner"/>}{t('steam-check', 'Check link')}
    </button>}
    <div role="status" id="steam-feedback">
      {check === 'invalid' && <p className="demo-error">{t('steam-invalid', 'Unrecognized code. Paste the full Steam link or copy the match code again.')}</p>}
      {(check === 'local' || check === 'failed') && <>
        <p>{check === 'local' ? t('steam-local', 'The format looks right. Download the demo in CS2 and select it here. Direct import is unavailable.')
          : t('steam-unavailable', 'Could not verify the link. Try again or choose a .dem file.')}</p>
        <button type="button" className="button primary" onClick={choose}>{t('file-input', 'Choose a CS2 demo')}</button>
      </>}
      {match && <>
        <div className="demo-confirm">
          {art && <img src={art} alt=""/>}
          <div className="demo-filename">
            <strong><bdi>{displayMapName(match.map)}</bdi></strong>
            <small>{match.teamSize != null && <><bdi>{number.format(match.teamSize)} × {number.format(match.teamSize)}</bdi> · </>}
              {matchText('round-count', '{{count}} rounds', { count: match.rounds, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' })}</small>
          </div>
        </div>
        <div className="demo-actions">
          <button type="submit" className="button primary">{t('steam-add', 'Add to queue')}</button>
          <button type="button" className="button secondary" onClick={() => { reset(); input.current?.select(); }}>{t('steam-edit', 'Edit link')}</button>
        </div>
      </>}
    </div>
  </form>;
}
