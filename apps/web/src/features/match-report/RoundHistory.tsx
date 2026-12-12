import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData, ReplayMetadata } from '@who-ruined/contracts';
import { roundPeriods, timeAtTick } from '../../entities/match/presentation.js';
import { MatchReplay } from '../match-replay/index.js';

export function RoundHistory({ match, replayRounds }: { match: MatchData; replayRounds?: ReplayMetadata['rounds'] | undefined }) {
  const { t } = useTranslation('match');
  const [params, setParams] = useSearchParams();
  const selected = params.get('round');
  const round = match.rounds.find((item) => item.id === selected);
  const recorded = replayRounds?.some(item => item.id === round?.id);
  const eventId = params.get('event');
  const focusedEvent = eventId && round ? match.events.find(event => event.id === eventId && event.roundId === round.id) : undefined;
  const halves = roundPeriods(match.rounds, match.teams[0]?.id, row => row);
  const labels = {
    first: t('mr-first', 'First half'), second: t('mr-second', 'Second half'),
    overtime: t('metrics-overtime', 'Overtime'), unknown: null,
  };
  return <div className="mr-panel mr-card mr-rounds">
    {match.rounds.length ? halves.map(half => <div key={half.rounds[0]!.id}>
      {(halves.length > 1 || half.period === 'overtime') && labels[half.period] && <h3>{labels[half.period]}</h3>}
      <div className="mr-round-track">{half.rounds.map(item => {
        const winner = match.teams.findIndex(team => team.id === item.winnerTeamId);
        const title = t('round-button', 'Round {{round}}, winner: {{winner}}', { round: item.ordinal, winner: match.teams[winner]?.label ?? t('unknown', 'Unknown') });
        const score = match.teams.map(team => item.scoreAfter[team.id] ?? '—').join(' : ');
        const label = [title, score, item.isPistol && t('metrics-pistol', 'Pistol'), !item.isValid && t('round-invalid', 'Unconfirmed round')].filter(Boolean).join(' · ');
        return <button type="button" className={`mr-round mr-team-${winner}${item.isValid ? '' : ' invalid'}`} key={item.id}
          aria-pressed={selected === item.id} title={label} aria-label={label} onClick={() => setParams(previous => {
            if (selected === item.id) previous.delete('round');
            else previous.set('round', item.id);
            previous.delete('event');
            return previous;
          }, { replace: true, preventScrollReset: true })}>
          <span>{item.ordinal}</span><b>{item.winnerSide ?? '—'}</b>
        </button>;
      })}</div>
    </div>) : <p className="mr-note">{t('no-rounds', 'No rounds available.')}</p>}
    <div className="mr-actions mr-note">{match.teams.map((team, index) => <bdi className={`team-text-${index}`} key={team.id}>{team.label}</bdi>)}
      {t('mr-round-legend', 'Color shows the winning roster. CT and T show its side in that round.')}
    </div>
    <div className="round-selection" aria-live="polite">{round ? <div className="round-detail content-reveal" key={round.id}><strong>{t('round-label', 'Round {{round}}', { round: round.ordinal })}</strong><span dir="ltr">{match.teams.map((team) => round.scoreBefore[team.id] ?? '—').join(' : ')} → {match.teams.map((team) => round.scoreAfter[team.id] ?? '—').join(' : ')}</span>{recorded && match.tickRate && <span>{timeAtTick(round.startTick, match.tickRate)}–{timeAtTick(round.endTick, match.tickRate)}</span>}<span>{round.isValid ? t('round-valid', 'Validated') : t('round-invalid', 'Unconfirmed round')}</span>{recorded && <MatchReplay matchId={match.matchId} initialRoundId={round.id} focusTick={focusedEvent?.tick ?? null} tacticalMatch={match} compact/>}</div> : null}</div>
  </div>;
}

