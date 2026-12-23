import { useEffect, useRef, useState, type FormEvent } from 'react';
import { useQuery, useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { demoImportSchema, importRequestSchema, type DemoImport } from '@who-ruined/contracts';
import { ApiClientError, request } from '../../shared/api/transport.js';
import { uploadDestination } from './admission.js';
import { uploadDemoKeys } from './queries.js';
import { uploadQueue } from './upload-queue.js';

const endpoint = '/api/v1/demo-imports';
const storage = 'wrc.demo-import.v1';
const active = (batch?: DemoImport) => batch?.items.some(({ state }) => !['ACCEPTED', 'FAILED'].includes(state.stage));
function restore() {
  try {
    const id = sessionStorage.getItem(storage);
    if (id && /^[a-f0-9-]{36}$/u.test(id)) return id;
  } catch { /* Optional tab restoration. */ }
  return null;
}

export function LinkImport() {
  const { t } = useTranslation('home');
  const common = useTranslation().t;
  const [id, setId] = useState(restore);
  const [sending, setSending] = useState(false);
  const [error, setError] = useState<string>();
  const input = useRef<HTMLTextAreaElement>(null);
  const client = useQueryClient();
  const status = useQuery({
    queryKey: ['demo-import', id], enabled: !!id, retry: 1,
    queryFn: ({ signal }) => request(endpoint + '/' + id, { signal, cache: 'no-store' }, demoImportSchema),
    refetchInterval: query => active(query.state.data) && !query.state.error ? 1000 : false,
    refetchOnWindowFocus: false, staleTime: Infinity,
  });
  const busy = sending || (!!id && !status.error && (status.isPending || active(status.data)));
  const seen = useRef(new Set<string>());
  useEffect(() => {
    let changed = false;
    for (const { state } of status.data?.items ?? []) {
      if (state.stage !== 'ACCEPTED' || seen.current.has(state.result.jobId)) continue;
      seen.current.add(state.result.jobId);
      uploadQueue.remember(state.result);
      changed = true;
    }
    if (changed) void client.invalidateQueries({ queryKey: uploadDemoKeys.matches });
  }, [status.data, client]);

  async function submit(event: FormEvent) {
    event.preventDefault();
    if (busy) return;
    const links = input.current?.value.split(/\r?\n/u).map(value => value.trim()).filter(Boolean);
    const parsed = importRequestSchema.safeParse({ links });
    if (!parsed.success) return setError(t('import-lead', 'Upload a .dem file or paste up to three links, one per line.'));
    setSending(true);
    setError(undefined);
    try {
      const batch = await request(endpoint, {
        method: 'POST', headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify(parsed.data), cache: 'no-store',
      }, demoImportSchema);
      if (input.current) input.current.value = '';
      seen.current.clear();
      client.setQueryData(['demo-import', batch.id], batch);
      setId(batch.id);
      try { sessionStorage.setItem(storage, batch.id); } catch { /* Keep only in memory. */ }
    } catch (reason) {
      setError(reason instanceof ApiClientError && reason.status === 429
        ? common('auth-rate-limited', 'Too many attempts. Try again shortly.')
        : common('error-network', 'Cannot reach the analysis service. Check your connection and try again.'));
    } finally { setSending(false); }
  }

  return <form className="demo-panel demo-import" onSubmit={event => void submit(event)}>
    <h2>Steam · FACEIT</h2>
    <label htmlFor="demo-links">{t('steam-code', 'Match link or code')}</label>
    <textarea id="demo-links" ref={input} rows={3} dir="ltr" spellCheck={false} autoComplete="off"
      autoCapitalize="none" disabled={busy} maxLength={24578} required placeholder="https://…"/>
    <button type="submit" className="button secondary" disabled={busy}>
      {busy && <span className="spinner"/>}{t('import-action', 'Import')}
    </button>
    <div role="status" aria-live="polite">
      {error && <p className="demo-error">{error}</p>}
      {status.error && <p className="demo-error">{status.error instanceof ApiClientError && status.error.status === 404
        ? t('import-expired', 'Link or request expired.')
        : common('error-network', 'Cannot reach the analysis service. Check your connection and try again.')}
        <button type="button" className="button secondary" onClick={() => void status.refetch()}>{common('retry', 'Try again')}</button></p>}
      {status.data?.items.map(({ line, part, provider, state }) =>
        <p className="demo-import-row" key={line + '-' + part}>
          <bdi dir="ltr">#{line}.{part} {provider === 'STEAM' ? 'Steam' : provider}</bdi>
          <ImportStatus state={state}/>
        </p>)}
    </div>
  </form>;
}

function ImportStatus({ state }: { state: DemoImport['items'][number]['state'] }) {
  const { t } = useTranslation('home');
  const common = useTranslation().t;
  switch (state.stage) {
    case 'CHECKING': return t('import-check', 'Checking link…');
    case 'RESOLVING': return t('import-info', 'Getting match details…');
    case 'DOWNLOADING': return t('import-download', 'Downloading demo…');
    case 'UNPACKING': return t('import-unpack', 'Unpacking…');
    case 'ADMITTING': return t('import-queue', 'Adding to analysis queue…');
    case 'ACCEPTED': {
      const dest = uploadDestination(state.result);
      return <>{state.result.duplicate && <span>{t('import-duplicate', 'Already uploaded')}</span>}
        <Link to={dest.to} state={dest.state}>{state.result.reuseStatus === 'RESULT_READY'
          ? t('queue-report', 'Open report') : t('queue-status', 'Status')}</Link></>;
    }
    case 'FAILED': {
      const messages = {
        SOURCE_CONFLICT: t('import-conflict', 'Match details conflict with the saved source. The original data was kept.'),
        INVALID_LINK: t('import-invalid', 'Invalid or unsupported link.'),
        STEAM_GC_REQUIRED: t('steam-local', 'Steam match codes cannot be imported yet. Paste a direct demo link or upload the file.'),
        FACEIT_KEY_REQUIRED: t('import-key', 'FACEIT Data API key missing.'),
        FACEIT_DOWNLOADS_REQUIRED: t('import-access', 'FACEIT Downloads access required. Paste a signed link.'),
        RATE_LIMITED: common('auth-rate-limited', 'Too many attempts. Try again shortly.'),
        ACCESS_DENIED: t('import-denied', 'Access denied. Check the link or signature.'),
        EXPIRED: t('import-expired', 'Link or request expired.'),
        NOT_AVAILABLE: t('import-missing', 'Demo unavailable.'),
        PROVIDER_UNAVAILABLE: t('import-api', 'Provider unavailable.'),
        TRANSFER_FAILED: t('import-failed', 'Download interrupted.'),
        BAD_ARCHIVE: t('invalid-recording', 'The server could not read this recording. Choose a different CS2 demo.'),
        INVALID_DEMO: t('invalid-recording', 'The server could not read this recording. Choose a different CS2 demo.'),
        DECODER_UNAVAILABLE: t('import-decoder', 'Archive decoder unavailable.'),
        QUEUE_SATURATED: t('queue-saturated', 'The analysis queue is full. Accepted jobs will continue. Try again later.'),
        INGEST_FAILED: common('error-ingestion-persistence', 'The upload could not be saved. Try again later.'),
        STORAGE_UNAVAILABLE: common('error-storage-unavailable', 'The analysis storage is unavailable. Ask the operator to check the local service.'),
        SIZE_LIMIT: common('error-size-limit', 'This file exceeds the server upload limit.'),
      };
      return <span className="demo-error">{messages[state.code]}</span>;
    }
  }
}
