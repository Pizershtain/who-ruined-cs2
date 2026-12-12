import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData } from '@who-ruined/contracts';
import { finalScore } from '../../entities/match/presentation.js';
import { handleBackgroundError, useReportBackground, mapCover, mapIcon } from '../../shared/map-art.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { replayPath } from '../match-replay/index.js';

export function MatchCover({ match, name, context, replayAvailable }: { replayAvailable: boolean; match: MatchData; name: string; context: string }) {
  const { t, i18n } = useTranslation('match');
  const cover = useReportBackground(match.map);
  const icon = mapIcon(match.map);
  const numbers = new Intl.NumberFormat(i18n.resolvedLanguage);
  const title = t('report', 'Match report');
  return <header id="overview" className="mr-cover mr-panel" data-share-block="">
    <div className="mr-cover-copy">
      <p>{title}</p>
      <h1><bdi>{name}</bdi></h1>
      <div className="mr-actions">
        <span className="mr-chip">{t('round-count', '{{count}} rounds', { count: match.rounds.length, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' })}</span>
        <span className="mr-chip">{t('player-count', '{{count}} players', { count: match.players.length, defaultValue_one: '{{count}} player', defaultValue_other: '{{count}} players' })}</span>
        {match.quality !== 'VALID' && <span className="mr-chip">{match.quality === 'PARTIAL' ? t('partial', 'Partial data') : t('unsupported', 'Unsupported data')}</span>}
      </div>
      {match.teams.length ? <dl className="mr-scores">{match.teams.map((team, index) => {
        const score = finalScore(match, team.id);
        return <div key={team.id} className={`team-text-${index}`}><dt><bdi>{team.label}</bdi></dt><dd>{score == null ? '—' : numbers.format(score)}</dd></div>;
      })}</dl> : <p>{t('no-rosters', 'Rosters unavailable')}</p>}
      <div className="mr-actions">
        {replayAvailable && <Link className="button primary" to={replayPath(match.matchId)}>{t('replay-open-page', 'Open 2D replay')}</Link>}
        <ShareButton context={context} title={title} image={mapCover(match.map)}/>
      </div>
    </div>
    {cover && <div className="mr-cover-photo"><img src={cover} onError={handleBackgroundError} alt="" decoding="async" fetchPriority="high"/>
      {match.map && <bdi className="mr-chip">{icon && <img src={icon} width="24" height="24" alt=""/>}{match.map}</bdi>}</div>}
  </header>;
}
