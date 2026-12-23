import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MatchReplay, parseReplayTick } from '../features/match-replay/index.js';
import { useMatch } from '../features/match-report/index.js';
import { Icon } from '../shared/ui/Icon.js';
import { displayMapName } from '../shared/map-art.js';
import { finalScore } from '../entities/match/presentation.js';

export function MatchReplayPage() {
  const { t } = useTranslation('match');
  const { matchId = '' } = useParams();
  const match = useMatch(matchId);
  const [search] = useSearchParams();
  const reportPath = `/matches/${encodeURIComponent(matchId)}`;
  const name = displayMapName(match.data?.map);
  const title = t('replay-match-title', 'Match replay');
  return <div className="replay-page">
    <nav className="mr-crumb">
      <Link to="/analyze">{t('mr-reports', 'Reports')}</Link><span>/</span>
      <Link to={reportPath}><bdi>{match.data?.map ? name : t('report', 'Match report')}</bdi></Link>
      <span>/</span><span aria-current="page">{title}</span>
    </nav>
    <header className="replay-page-header">
      <div>
        <p className="kit-eyebrow">{t('replay-eyebrow', 'Recorded coordinates')}</p>
        <h1>{title}</h1>
        {match.data && <p><bdi>{name}</bdi> · <bdi dir="ltr">{match.data.teams.map(team => finalScore(match.data!, team.id) ?? '—').join(' : ')}</bdi> · {t('round-count', '{{count}} rounds', { count: match.data.rounds.length, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' })}</p>}
      </div>
      <Link className="button secondary" to={reportPath}><Icon name="back" size={18}/>{t('report', 'Match report')}</Link>
    </header>
    {!match.isPending && <MatchReplay matchId={matchId} initialRoundId={search.get('round')} focusTick={parseReplayTick(search.get('tick'))}
      highlightedPlayerId={search.get('player')} tacticalMatch={match.data}/>}
  </div>;
}
