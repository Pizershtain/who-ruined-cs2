import { useEffect, useId, useRef } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { MatchUploadResult } from '@who-ruined/contracts';
import { ApiClientError } from '../../shared/api/transport.js';
import { displayMapName } from '../../shared/map-art.js';
import { errorCodeMessage, errorMessage, statusLabel } from '../../shared/messages.js';
import { uploadDestination, uploadRecovery } from './admission.js';
import { uploadDemoKeys, useAnalysisJob } from './queries.js';
import { freeSlots, uploadQueue, useFileSize, type Transfer } from './upload-queue.js';
import type { MatchList } from './api.js';

export function TransferList({ entries, choose, compact, restored, reserved }: {
  entries: readonly Transfer[]; choose: () => void; compact: boolean; restored: MatchList['items']; reserved: number;
}) {
  const { t, i18n } = useTranslation('home');
  const common = useTranslation().t;
  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' });
  const full = !freeSlots(entries, reserved);
  return <>
    {!compact && <h2>{t('queue-title', 'Upload queue')}</h2>}
    {!compact && uploadQueue.interrupted && <p className="inline-alert" role="status">{t('upload-cancelled', 'Upload stopped. The server may already have received the demo.')}</p>}
    {entries.length || restored.length ? <ul className="demo-list">
      {restored.map((item) => {
        const jobId = uploadQueue.jobFor(item.id);
        if (!jobId) return null;
        const stopped = item.status === 'FAILED' || item.status === 'CANCELLED';
        return <li className="demo-transfer" key={'restored-' + item.id}>
          <div className="demo-filename">
            <strong><bdi>{item.map ? displayMapName(item.map) : t('queue-sent', 'File transferred')}</bdi></strong>
            <small>{t('recent-date', 'Uploaded {{date}}', { date: date.format(new Date(item.createdAt)) })}</small>
          </div>
          <span className={stopped ? 'pill demo-error' : 'pill warning'}>{statusLabel(item.status, common)}</span>
          <div className="demo-actions"><Link className="button secondary" to={'/jobs/' + encodeURIComponent(jobId)}>{t('queue-status', 'Status')}</Link></div>
        </li>;
      })}
      {entries.map((entry) => <li className="demo-transfer" key={entry.id}>
        {entry.state.kind === 'accepted'
          ? <AcceptedTransfer entry={entry} result={entry.state.result}/>
          : <LocalTransfer entry={entry} choose={choose} full={full} reserved={reserved}/>}
      </li>)}
    </ul> : <div className="demo-panel demo-empty">
      <h3>{t('queue-empty', 'No uploads yet')}</h3>
      <p>{t('queue-start', 'Add a demo to track its upload and analysis here.')}</p>
      <button type="button" className="button secondary" onClick={choose}>{t('file-input', 'Choose a CS2 demo')}</button>
    </div>}
  </>;
}

function AcceptedTransfer({ entry, result }: { entry: Transfer; result: MatchUploadResult }) {
  const { t } = useTranslation('home');
  const size = useFileSize();
  const common = useTranslation().t;
  const { t: jobText } = useTranslation('job');
  const client = useQueryClient();
  const job = useAnalysisJob(result.jobId, result.reuseStatus !== 'RESULT_READY');
  const status = job.data?.matchId === result.matchId ? job.data.status : undefined;
  const ready = result.reuseStatus === 'RESULT_READY' || status === 'COMPLETED' || status === 'PARTIAL';
  const stopped = status === 'FAILED' || status === 'CANCELLED';
  const destination = uploadDestination(result);

  useEffect(() => {
    void client.invalidateQueries({ queryKey: uploadDemoKeys.matches });
  }, [client, ready, stopped, result.matchId]);

  return <>
    <div className="demo-filename">
      <strong><bdi>{entry.size == null ? displayMapName(entry.name) : entry.name}</bdi></strong>
      <small>{entry.size == null ? t('steam-source', 'Steam match') : size(entry.size)} · {ready
        ? t('queue-available', 'Report available')
        : status && (stopped || entry.size == null) ? statusLabel(status, common)
        : entry.size == null ? statusLabel('QUEUED', common) : t('queue-sent', 'File transferred')}</small>
      {!ready && job.error && <small className="demo-error" role="alert">{errorMessage(job.error, common)}</small>}
    </div>
    <span className={ready ? 'pill success' : stopped ? 'pill demo-error' : 'pill warning'} role="status">
      {ready || stopped || status === 'QUEUED' ? statusLabel(status ?? 'COMPLETED', common) : jobText('job-running', 'Processing')}
    </span>
    <div className="demo-actions">
      {!ready && job.error && <button type="button" className="button secondary" disabled={job.isFetching} onClick={() => void job.refetch()}>{common('retry', 'Try again')}</button>}
      <Link className="button secondary" to={ready ? '/matches/' + encodeURIComponent(result.matchId) : destination.to} state={destination.state}>
        {ready ? t('queue-report', 'Open report') : t('queue-status', 'Status')}
      </Link>
    </div>
  </>;
}

function LocalTransfer({ entry, choose, reserved, full }: { entry: Transfer; choose: () => void; reserved: number; full: boolean }) {
  const { t, i18n } = useTranslation('home');
  const common = useTranslation().t;
  const dialog = useRef<HTMLDialogElement>(null);
  const titleId = useId();
  const { state, id } = entry;
  const progress = state.kind === 'sending' ? state.progress : undefined;
  const fraction = progress?.total ? Math.min(1, progress.loaded / progress.total) : undefined;
  const recovery = state.kind === 'failed' ? uploadRecovery(state.error) : null;
  const bad = state.kind === 'failed' || state.kind === 'rejected';
  const size = useFileSize();
  const { t: matchText } = useTranslation('match');
  const invalidFile = state.kind === 'failed' && state.error instanceof ApiClientError && ['INVALID_DEMO', 'SIZE_LIMIT'].includes(state.error.code);

  function details() {
    if ('source' in state && !(state.source instanceof File) && state.kind !== 'failed') {
      const { teamSize, rounds } = state.source;
      return <>{t('steam-source', 'Steam match')} · {teamSize != null && <><bdi>{teamSize} × {teamSize}</bdi> · </>}
        {matchText('round-count', '{{count}} rounds', { count: rounds, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' })}</>;
    }
    switch (state.kind) {
      case 'rejected':
        if (state.error === 'EMPTY_FILE') return t('empty-file', 'This file is empty. Save the demo again in CS2.');
        return errorCodeMessage(state.error, common);
      case 'failed':
        if (state.error instanceof ApiClientError) {
          switch (state.error.code) {
            case 'NETWORK_ERROR':
              if (state.loaded) return t('queue-interrupted', 'Connection lost after {{size}}.', { size: size(state.loaded) });
              break;
            case 'INVALID_DEMO': return t('invalid-recording', 'The server could not read this recording. Choose a different CS2 demo.');
            case 'MATCH_ACTIVE': return t('upload-deleting', 'The matching demo is being deleted. Try again after deletion finishes.');
            case 'UPLOAD_BUSY': return t('queue-busy', 'The server is busy. Keep the file here and retry later.');
            case 'QUEUE_SATURATED': return t('queue-saturated', 'The analysis queue is full. Accepted jobs will continue. Try again later.');
            case 'STORAGE_UNAVAILABLE':
            case 'INGESTION_PERSISTENCE_FAILED':
            case 'UPLOAD_STORAGE_INVALID':
            case 'STORAGE_FAILURE': return t('queue-storage', 'Could not save this demo. It stays in the list so you can retry when storage is available.');
          }
        }
        return errorMessage(state.error, common);
      case 'cancelled': return t('upload-cancelled', 'Upload stopped. The server may already have received the demo.');
      case 'sending':
        if (progress?.sent) return t('upload-confirming', 'Upload sent. Waiting for the server…');
        if (progress?.total) return t('queue-progress', '{{sent}} of {{total}}', { sent: size(progress.loaded), total: size(progress.total) });
        return entry.size != null ? size(entry.size) : statusLabel('QUEUED', common);
      default: return entry.size != null ? size(entry.size) : statusLabel('QUEUED', common);
    }
  }

  return <>
    <div className="demo-filename">
      <strong><bdi>{entry.size == null ? displayMapName(entry.name) : entry.name}</bdi></strong>
      <small className={bad ? 'demo-error' : undefined} role={bad ? 'alert' : undefined}>{details()}</small>
      {state.kind === 'sending' && entry.size != null && <progress max={1} value={fraction} aria-label={t('uploading', 'Uploading your demo…')}/>}
    </div>
    <span className={bad ? 'pill demo-error' : 'pill warning'} role="status">
      {bad ? t('queue-error', 'Not uploaded') : state.kind === 'cancelled' ? t('queue-cancelled', 'Stopped')
        : state.kind === 'waiting' ? statusLabel('QUEUED', common)
        : fraction === undefined ? t('uploading', 'Uploading your demo…') : new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'percent' }).format(fraction)}
    </span>
    <div className="demo-actions">
      {state.kind === 'sending' && entry.size != null && !progress?.sent && <>
        <button type="button" className="button secondary" onClick={() => dialog.current?.showModal()}>{t('cancel-upload', 'Cancel upload')}</button>
        <dialog ref={dialog} className="demo-panel demo-cancel" aria-labelledby={titleId}>
          <h3 id={titleId}>{t('queue-cancel-title', 'Cancel upload of {{file}}?', { file: entry.name })}</h3>
          <p>{t('queue-cancel-note', 'Other demos will continue uploading.')}</p>
          <form method="dialog" className="demo-actions">
            <button type="submit" className="button secondary">{t('queue-continue', 'Continue upload')}</button>
            <button type="submit" className="button destructive" onClick={() => uploadQueue.cancel(id)}>{t('queue-cancel-file', 'Cancel this file')}</button>
          </form>
        </dialog>
      </>}
      {recovery ? <Link className="button secondary" to={'/matches/' + encodeURIComponent(recovery.matchId)}>{t('upload-existing-match', 'Open the existing match')}</Link>
        : !invalidFile && (state.kind === 'failed' || state.kind === 'cancelled') && <button type="button" className="button primary" disabled={full && state.kind === 'cancelled'} onClick={() => uploadQueue.retry(id, reserved)}>{common('retry', 'Try again')}</button>}
      {(state.kind === 'rejected' || invalidFile) && !full && <button type="button" className="button secondary" onClick={choose}>{t('file-input', 'Choose a CS2 demo')}</button>}
      {state.kind !== 'sending' && <button type="button" className="button secondary" onClick={() => uploadQueue.remove(id)}>{t('queue-remove', 'Remove')}</button>}
    </div>
  </>;
}
