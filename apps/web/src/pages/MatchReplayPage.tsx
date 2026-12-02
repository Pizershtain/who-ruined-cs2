import { Link, useParams, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { MatchReplay, parseReplayTick } from '../features/match-replay/index.js';
import { useMatch } from '../features/match-report/index.js';
import { Icon } from '../shared/ui/Icon.js';

export function MatchReplayPage() {
  const { t } = useTranslation('match');
  const { matchId = '' } = useParams();
  const match = useMatch(matchId);
  const [search] = useSearchParams();
  return <div className="replay-page">
    <header className="replay-page-header">
      <h1>{t('replay-match-title', 'Match replay')}</h1>
      <Link className="button secondary" to={`/matches/${encodeURIComponent(matchId)}`}><Icon name="back" size={18}/>{t('report', 'Match report')}</Link>
    </header>
    <MatchReplay matchId={matchId} initialRoundId={search.get('round')} focusTick={parseReplayTick(search.get('tick'))}
      highlightedPlayerId={search.get('player')} tacticalMatch={match.data}/>
  </div>;
}
