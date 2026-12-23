import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient, type InfiniteData } from '@tanstack/react-query';
import type { JobDto } from '@who-ruined/contracts';
import { errorCodeMessage, statusLabel } from '../../shared/messages.js';
import { displayMapName, mapBackground, mapCover } from '../../shared/map-art.js';
import { Icon } from '../../shared/ui/Icon.js';
import { useElapsed } from './useElapsed.js';
import { uploadDemoKeys } from './queries.js';
import type { MatchList } from './api.js';
import { useFileSize, useTransfers } from './upload-queue.js';
import './upload.css';

const parseStages = ['QUEUED', 'PARSING', 'NORMALIZING', 'VALIDATING', 'FEATURIZING', 'SCORING'] as const;

export function JobProgress({ job, reportPath, onRefresh, refreshing }: {
  job: JobDto; reportPath?: string; onRefresh?: () => void; refreshing?: boolean;
}) {
  const { t, i18n } = useTranslation('job');
  const common = useTranslation().t;
  const size = useFileSize();
  const home = useTranslation('home').t;
  const client = useQueryClient();
  const recent = client.getQueryData<InfiniteData<MatchList>>(uploadDemoKeys.matches);
  const match = recent?.pages.flatMap((page) => page.items).find((item) => item.id === job.matchId);
  const file = useTransfers().find(({ state }) => state.kind === 'accepted' && state.result.jobId === job.id && state.result.matchId === job.matchId);
  const map = match?.map ?? (file?.size === null ? file.name : undefined);
  const photo = mapBackground(map) ?? mapCover(map);
  const stopped = job.status === 'FAILED' || job.status === 'CANCELLED';
  const ready = job.status === 'COMPLETED' || job.status === 'PARTIAL';
  const stage = statusLabel(stopped || ready ? job.status : job.stage, common);
  const stages = job.type === 'RESCORE' ? parseStages.filter(s => s === 'QUEUED' || s === 'SCORING') : parseStages;
  const current = stages.findIndex((stage) => stage === job.stage);
  const elapsed = useElapsed(job.createdAt, !stopped && !ready);
  const digits = new Intl.NumberFormat(i18n.resolvedLanguage, { minimumIntegerDigits: 2, useGrouping: false });
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const time = elapsed === null ? null : '⁦' + digits.format(Math.floor(elapsed / 60)) + ':' + digits.format(elapsed % 60) + '⁩';
  return <article className="demo-workspace">
    <header className="demo-job-head">
      <div className="demo-intro">
        <span className={ready ? 'pill success' : stopped ? 'pill demo-error' : 'pill warning'}>
          {ready || stopped || job.status === 'QUEUED' ? statusLabel(job.status, common) : t('job-running', 'Processing')}
        </span>
        <span className="demo-kicker">{t('job-title', 'Analysis job')}</span>
        <h1 aria-live="polite">{stage}</h1>
        {file?.size != null && <p><bdi>{file.name}</bdi></p>}
        {job.status === 'QUEUED' && <p>{t('job-waiting', 'File received. Analysis starts when a worker becomes available.')}</p>}
        {job.errorCode && <p role="alert" className="inline-alert danger">
          {job.errorCode === 'UNSUPPORTED_WINGMAN' && <><bdi>Wingman (2×2)</bdi>{' · '}</>}
          {errorCodeMessage(job.errorCode, common)}
        </p>}
        {ready && (reportPath || job.matchId) ? <Link className="button primary" to={reportPath ?? '/matches/' + encodeURIComponent(job.matchId)}>{t('open-report', 'Open report')}</Link>
          : <Link className="button secondary" to="/analyze#queue">{t('job-queue', 'Back to queue')}</Link>}
      </div>
      <div className="demo-job-cover">
        {photo ? <img alt="" src={photo}/> : <Icon name="crosshair" size={76}/>}
        <div>
          <span>{t('job-map', 'Map')}</span>
          <strong><bdi>{map ? displayMapName(map) : stopped || ready ? '—' : home('map-pending', 'Identifying map')}</bdi></strong>
        </div>
      </div>
    </header>
    <section className="demo-section">
      <h2>{t('job-progress', 'Analysis progress')}</h2>
      <div className="demo-grid demo-job-grid">
        <ol className="demo-panel demo-steps">
          {stages.map((stage, index) => {
            const done = job.type !== undefined && (ready || index < current);
            const active = !ready && !stopped && index === current;
            return <li key={stage} className={done ? 'is-complete' : active ? 'is-current' : undefined} aria-current={active ? 'step' : undefined}>
              <span>{done ? <Icon name="check" size={18}/> : number.format(index + 1)}</span>
              <strong>{statusLabel(stage, common)}</strong>
              <small>{done ? t('job-done', 'Complete') : stopped || ready ? '—' : active
                ? t('job-current', 'Current stage') : t('job-next', 'Upcoming')}</small>
            </li>;
          })}
        </ol>
        <div className="demo-job-info">
          <section className="demo-panel">
            <h3>{t('job-details', 'Job details')}</h3>
            <dl>
              {file?.size != null && <>
                <div><dt>{t('job-file', 'File')}</dt><dd><bdi>{file.name}</bdi></dd></div>
                <div><dt>{t('job-size', 'Size')}</dt><dd>{size(file.size)}</dd></div>
              </>}
              {file && <div><dt>{t('job-source', 'Source')}</dt><dd>{file.size === null
                ? home('steam-source', 'Steam match') : home('file-source', '.dem file')}</dd></div>}
              <div><dt>{t('job-stage', 'Last stage')}</dt><dd>{statusLabel(job.stage, common)}</dd></div>
            </dl>
            {!stopped && !ready && time && elapsed !== null && elapsed >= 90 && <div className="demo-actions">
              <small>{t('elapsed', 'Elapsed {{time}}', { time })}</small>
              {onRefresh && <button className="button secondary" type="button" disabled={refreshing} onClick={onRefresh}>
                {common('retry', 'Try again')}
              </button>}
            </div>}
          </section>
          <section className="demo-panel">
            <h3>{stopped || ready ? statusLabel(job.status, common) : t('job-after', 'After analysis')}</h3>
            <p>{stopped ? t('stopped', 'Processing has stopped. You can return and upload a different demo.')
              : ready ? t('ready', 'Your report is ready.')
              : t('job-redirect', 'Your report opens automatically. You can also return to the match from the upload queue.')}</p>
            {!stopped && !ready && elapsed !== null && elapsed >= 90 && <p role="status">{t('taking-longer', 'Still processing. The last confirmed stage is shown; duration depends on the demo.')}</p>}
            <Link className="button secondary" to="/analyze">{t('back', 'Back to upload')}</Link>
          </section>
        </div>
      </div>
    </section>
  </article>;
}
