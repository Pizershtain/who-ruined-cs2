import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData } from '@who-ruined/contracts';
import type { MatchAnalytics } from '../../entities/match/types.js';
import { timeAtTick } from '../../entities/match/presentation.js';
import { Icon } from '../../shared/ui/Icon.js';

export function RecoveryNotice({ match, analytics, base }: { match: MatchData; analytics?: MatchAnalytics | undefined; base: string }) {
  const { t } = useTranslation('match');
  const events = match.events.filter(event => event.reconstruction === 'SERVER_ESTIMATED_ATTACKER'
    || event.reconstruction === 'OBSERVED_HP_LOSS' || event.reconstruction === 'SERVER_CONFIRMED_DEATH' && event.actorId === null
    || event.grenadeLifetimeEstimate !== undefined || event.linkedRecovery?.method === 'SMOKE_END_AT_ROUND_RESET');
  const estimatedRounds = match.rounds.filter(round => round.recovery?.liveEnd?.status === 'ESTIMATED');
  const uncertain = Object.values(analytics?.players ?? {}).flatMap(({ analytics: player }) => player?.recovery ? [player] : []);
  const sensitivity = match.unifiedRecovery?.sensitivity;
  const hasRisk = events.length > 0 || uncertain.length > 0 || estimatedRounds.length > 0;
  if (!hasRisk && analytics?.availability && Object.values(analytics.availability).some(status => status !== 'AVAILABLE') && match.quality !== 'VALID') return null;
  if (!hasRisk) return match.quality !== 'VALID' || match.qualityIssues.some(issue => issue.code === 'DEMO_CAPTURE_GAPS')
    ? <div className="inline-alert" role="alert"><Icon name="warning"/><p>{t('analytics-partial', 'Some metrics have limited source data')}</p></div> : null;
  const players = new Map(match.players.map(player => [player.id, player.displayName]));
  const rounds = new Map(match.rounds.map(round => [round.id, round.ordinal]));
  return <details className="inline-alert">
    <summary>{t('recovery-risk', 'Reconstructed data may affect the report')}</summary>
    {sensitivity && (sensitivity.awardsChanged || sensitivity.evpChanged || sensitivity.orderingChanged) &&
      <p>{t('recovery-rating-risk', 'An alternative reconstruction changes the ranking or awards.')}</p>}
    {events.length > 0 && <ul>{events.map(event => <li key={event.id}>
      <Link to={`${base}?round=${encodeURIComponent(event.roundId)}&event=${encodeURIComponent(event.id)}#rounds`}>
        {t('round-label', 'Round {{round}}', { round: rounds.get(event.roundId) })}{match.tickRate !== null && <> · {timeAtTick(event.tick, match.tickRate)}</>}
      </Link>{' '}{[event.actorId, event.targetId].flatMap(id => id ? [players.get(id) ?? id] : []).join(' / ')}
    </li>)}</ul>}
    {estimatedRounds.length > 0 && <ul>{estimatedRounds.map(round => <li key={round.id}>
      <Link to={`${base}?round=${encodeURIComponent(round.id)}#rounds`}>
        {t('round-label', 'Round {{round}}', { round: round.ordinal })}
      </Link>
    </li>)}</ul>}
    {uncertain.length > 0 && <ul>{uncertain.map(row => {
      const { estimatedAdrRoundIds, unresolvedAdrRoundIds, unresolvedKastRoundIds } = row.recovery!;
      return <li key={row.playerId}><bdi>{players.get(row.playerId) ?? row.playerId}</bdi>{' '}
        {[estimatedAdrRoundIds.length || unresolvedAdrRoundIds.length ? 'ADR' : null,
          unresolvedKastRoundIds.length ? 'KAST' : null].filter(Boolean).join(' / ')}
      </li>;
    })}</ul>}
  </details>;
}
