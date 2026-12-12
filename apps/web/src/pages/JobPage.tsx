import { Link, Navigate, useParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { errorMessage } from '../shared/messages.js';
import { ErrorState, JobSkeleton, RefreshStatus } from '../shared/ui/index.js';
import { JobProgress, ReuseNotice, useAnalysisJob } from '../features/upload-demo/index.js';
export function JobPage() {
  const { jobId = '' } = useParams();
  const common = useTranslation().t;
  const { t } = useTranslation('job');
  const query = useAnalysisJob(jobId);
  const reportId = query.data && ['COMPLETED', 'PARTIAL'].includes(query.data.status) ? query.data.matchId : null;
  return <><ReuseNotice status="ANALYSIS_IN_PROGRESS"/>
    {reportId && <Navigate replace to={`/matches/${encodeURIComponent(reportId)}`}/>}
    {!query.data ? (query.isError ? <div className="demo-workspace">
      <ErrorState message={errorMessage(query.error, common)} busy={query.isFetching} retry={() => void query.refetch()}/>
      <Link className="button secondary" to="/analyze#queue">{t('job-queue', 'Back to queue')}</Link>
    </div> : <JobSkeleton/>)
      : <><RefreshStatus fetching={query.isFetching && !!query.error} error={query.error} retry={() => void query.refetch()}/>
        <JobProgress job={query.data} refreshing={query.isFetching} {...(!query.error && { onRefresh: () => void query.refetch() })}/></>}
  </>;
}
