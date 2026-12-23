import { useState } from 'react';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { useQueryClient } from '@tanstack/react-query';
import type { MatchData } from '@who-ruined/contracts';
import { DemoUploadForm } from './DemoUploadForm.js';
import type { MatchList } from './api.js';
import { useRecentMatches, useRestoredJobs } from './queries.js';
import { uploadQueue } from './upload-queue.js';
import { finalScore } from '../../entities/match/presentation.js';
import { matchReportKeys } from '../../entities/match/query-keys.js';
import { previewEnabled } from '../../shared/env.js';
import { displayMapName, mapBackground, mapCover } from '../../shared/map-art.js';
import { errorMessage, statusLabel } from '../../shared/messages.js';
import { RecentSkeleton, RefreshStatus } from '../../shared/ui/index.js';
import { useAuth } from '../auth/index.js';

const pageSize = 3;

export function UploadDemoWorkspace() {
  const { t } = useTranslation('home');
  const recent = useRecentMatches();
  const jobs = useRestoredJobs();
  const recentById = new Map(recent.data?.pages.flatMap(page => page.items.map(item => [item.id, item] as const)));
  const restored = jobs.map(item => ({ ...item, map: recentById.get(item.id)?.map ?? null }));
  return <article className="demo-workspace">
    <header className="demo-intro">
      <span className="demo-kicker">{t('upload-kicker', 'Demo analysis')}</span>
      <h1>{t('upload-title', 'Add a match')}</h1>
      <p>{t('import-lead', 'Upload a .dem file or paste up to three links, one per line.')}</p>
    </header>
    <DemoUploadForm restored={restored}/>
    <RecentMatches recent={recent}/>
    {previewEnabled && <Link className="button secondary public-preview" to="/preview/available">{t('preview-link', 'Explore an example report')}<span className="micro-badge">{t('synthetic', 'Sample data')}</span></Link>}
  </article>;
}

function RecentMatches({ recent }: { recent: ReturnType<typeof useRecentMatches> }) {
  const { t, i18n } = useTranslation('home');
  const { t: playerText } = useTranslation('player');
  const common = useTranslation().t;
  const [offset, setOffset] = useState(0);
  const { snapshot } = useAuth();
  const personal = snapshot.state === 'AUTHENTICATED';
  const [expanded, setExpanded] = useState(false);
  const history = expanded && !personal;
  const all = recent.data?.pages.flatMap((page) => page.items) ?? [];
  const items = history ? all : all.filter((item) => item.status === 'COMPLETED' || item.status === 'PARTIAL');
  const start = history ? Math.min(offset, Math.max(0, Math.floor((items.length - 1) / pageSize) * pageSize)) : 0;
  const visible = items.slice(start, start + pageSize);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const hasNext = start + pageSize < items.length || recent.hasNextPage;

  async function next() {
    if (start + pageSize >= items.length) {
      const result = await recent.fetchNextPage();
      if (result.isFetchNextPageError) return;
    }
    setOffset(start + pageSize);
  }

  return <section className="demo-section demo-recent">
    <h2>{history ? playerText('profile-history', 'Match history') : t('recent-title', 'Recent matches')}</h2>
    <p className="demo-caption">{t('recent-note', 'Stored on this analysis server')}</p>
    {recent.data && !recent.isFetchNextPageError && <RefreshStatus fetching={recent.isRefetching} error={recent.error} retry={() => void recent.refetch()}/>}
    {recent.isPending ? <RecentSkeleton/> :
      recent.isError && !recent.data ? <div className="demo-panel demo-empty" role="alert">
        <p>{errorMessage(recent.error, common)}</p>
        <button type="button" className="button secondary" disabled={recent.isFetching} onClick={() => void recent.refetch()}>{common('retry', 'Try again')}</button>
      </div> : !items.length ? <div className="demo-panel demo-empty">
        <h3>{t('recent-empty', 'No reports yet')}</h3>
        <p>{t('empty-text', 'Your match reports will appear here after you upload a demo.')}</p>
      </div> : <ul className="demo-cards">{visible.map((item) => <RecentRow key={item.id} item={item}/>)}</ul>}
    {(personal || (recent.data && (history || visible.length === pageSize || all.length > visible.length || recent.hasNextPage))) &&
      <div className="demo-pagination">
        <span role="status">{history
          ? t('recent-page', 'Page {{page}}', { page: number.format(1 + start / pageSize) })
          : visible.length === pageSize && t('last-three', 'Last 3 matches')}</span>
        <div className="demo-actions">
          {history && <>
            <button type="button" className="button secondary" disabled={!start || recent.isFetchingNextPage} onClick={() => setOffset(start - pageSize)}>{t('recent-prev', 'Previous')}</button>
            <button type="button" className="button secondary" disabled={!hasNext || recent.isFetchingNextPage} onClick={() => void next()}>
              {recent.isFetchingNextPage && <span className="spinner"/>}{t('recent-next', 'Next')}
            </button>
          </>}
          {personal ? <Link className="button secondary" to="/profile?tab=matches">
            {playerText('profile-history', 'Match history')}<span aria-hidden="true">→</span>
          </Link> : <button type="button" className="button secondary" aria-expanded={history} disabled={recent.isFetchingNextPage}
            onClick={() => { setOffset(0); setExpanded(!history); }}>
            {history ? t('recent-title', 'Recent matches') : playerText('profile-history', 'Match history')}<span aria-hidden="true">→</span>
          </button>}
        </div>
      </div>}
    {history && recent.isFetchNextPageError && <p className="inline-alert" role="status">{t('load-more-failed', 'Could not load more matches. Try again.')}</p>}
  </section>;
}

function RecentRow({ item }: { item: MatchList['items'][number] }) {
  const { t, i18n } = useTranslation('home');
  const { t: matchText } = useTranslation('match');
  const { t: playerText } = useTranslation('player');
  const common = useTranslation().t;
  const client = useQueryClient();
  const jobId = uploadQueue.jobFor(item.id);
  const ready = item.status === 'COMPLETED' || item.status === 'PARTIAL';
  const stopped = item.status === 'FAILED' || item.status === 'CANCELLED';
  const art = mapBackground(item.map) ?? mapCover(item.map);
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const date = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' });
  // The list endpoint omits scores. Never request every event stream just to fill a list.
  const cached = ready && client.getQueryData<MatchData>(matchReportKeys.match(item.id));
  const match = cached && cached.matchId === item.id ? cached : null;
  const scores = match?.teams.length === 2 ? match.teams.map((team) => finalScore(match, team.id)) : null;
  const to = ready ? '/matches/' + encodeURIComponent(item.id) : jobId ? '/jobs/' + encodeURIComponent(jobId) : null;
  const content = <>
    {art && <img className="demo-card-art" src={art} alt="" loading="lazy"/>}
    <span className="demo-card-name">
      <strong><bdi>{item.map ? displayMapName(item.map) : ready || stopped ? '—' : t('map-pending', 'Identifying map')}</bdi></strong>
      {match && match.rounds.length > 0 && <span>
        {matchText('round-count', '{{count}} rounds', { count: match.rounds.length, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' })}
        {match.players.length > 0 && <> · {matchText('player-count', '{{count}} players', { count: match.players.length, defaultValue_one: '{{count}} player', defaultValue_other: '{{count}} players' })}</>}
      </span>}
    </span>
    <span className="demo-match-status">
      {scores?.every((score) => score !== null) && <strong><bdi dir="ltr">{scores.map((score) => number.format(score)).join(' : ')}</bdi></strong>}
      <span className={ready ? 'pill success' : stopped ? 'pill demo-error' : 'pill warning'}>{statusLabel(item.status, common)}</span>
    </span>
    <time dateTime={item.createdAt}>{t('recent-date', 'Uploaded {{date}}', { date: date.format(new Date(item.createdAt)) })}</time>
    {to && <span className="button secondary">{ready ? playerText('profile-match-report', 'Report') : t('queue-status', 'Status')}<span aria-hidden="true">→</span></span>}
  </>;
  return <li>{to ? <Link className="demo-match" to={to}>{content}</Link> : <div className="demo-match">{content}</div>}</li>;
}
