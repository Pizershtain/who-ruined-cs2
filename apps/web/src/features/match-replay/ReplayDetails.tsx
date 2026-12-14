import { useTranslation } from 'react-i18next';
import type { MatchData, MatchEvent, ReplayMetadata, ReplayRoundArtifact } from '@who-ruined/contracts';
import { roundPeriods } from '../../entities/match/presentation.js';
import type { ReplayEvent } from './playback.js';

type Player = ReplayMetadata['players'][number];

export function firstDuel(events: readonly ReplayEvent[], players: Player[], frames: ReplayRoundArtifact['frames']) {
  for (const event of events) {
    if (event.kind !== 'KILL') continue;
    const actor = players.findIndex(item => item.id === event.actorId);
    const target = players.findIndex(item => item.id === event.targetId);
    const first = players[actor];
    const second = players[target];
    if (!first || !second || first.teamId === second.teamId) continue;
    const nearest = frames.reduce<typeof frames[number] | undefined>((best, frame) =>
      !best || Math.abs(frame.tick - event.tick) < Math.abs(best.tick - event.tick) ? frame : best, undefined);
    if (!nearest || ![actor, target].every(index =>
      nearest.states.some(state => state[0] === index && state[1] !== null && state[2] !== null))) return;
    return { tick: nearest.tick, actor, target, first, second };
  }
}

export function ReplayRoundStrip({ metadata, match, selected, select }: {
  metadata: ReplayMetadata; match: MatchData | undefined; selected: string; select: (id: string) => void;
}) {
  const { t, i18n } = useTranslation('match');
  const label = t('round-history-short', 'Rounds');
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  const reference = metadata.teams[0]?.id;
  const revision = metadata.schemaVersion === 'm4.7-replay-metadata@2' ? metadata.replayRevision ?? undefined : undefined;
  const valid = match?.matchId === metadata.matchId && match.unifiedRecovery?.replayRevision === revision;
  const confirmed = new Map((valid ? match.rounds : []).map(round => [round.id, round]));
  for (const row of metadata.rounds) {
    const round = confirmed.get(row.id);
    if (round && (row.startTick !== round.startTick || row.endTick !== round.endTick || row.ordinal !== round.ordinal)) confirmed.delete(row.id);
  }
  const sections = roundPeriods(metadata.rounds, reference, row => confirmed.get(row.id));
  return <section className="wr-replay-strip">
    <h2>{label}</h2>
    <div>{sections.map((group, index) => <div key={index} className="wr-round-group">
      {(sections.length > 1 || group.period === 'overtime') && <h3>{
        group.period === 'overtime' ? t('metrics-overtime', 'Overtime') :
        group.period === 'first' ? t('replay-first-half', 'First half') :
        group.period === 'second' ? t('replay-second-half', 'Second half') :
        t('replay-period', 'Period {{number}}', { number: number.format(index + 1) })}</h3>}
      <div>{group.rounds.map(item => {
        const round = confirmed.get(item.id);
        const winner = metadata.teams.findIndex(team => team.id === round?.winnerTeamId);
        const winnerSide = round?.winnerSide;
        return <button type="button" key={item.id} data-team={winner} aria-pressed={selected === item.id}
          aria-label={t('round-button', 'Round {{round}}, winner: {{winner}}', {
            round: number.format(item.ordinal), winner: [metadata.teams[winner]?.label, winnerSide].filter(Boolean).join(' · ') || '—',
          })} disabled={(item.sampleCount === 0 && item.eventCount === 0) || item.endTick < item.startTick} onClick={() => select(item.id)}>
          <b>{number.format(item.ordinal)}</b><span>{winnerSide ?? '—'}</span>
        </button>;
      })}</div>
    </div>)}</div>
    <p>{t('replay-team-key', 'Color shows the winning roster. CT and T show its side in that round.')}</p>
  </section>;
}

export function replayBombState(facts: MatchEvent[], events: ReplayEvent[], tick: number) {
  const starts = facts.filter(event => event.tick <= tick && (event.kind === 'BOMB_BEGIN_PLANT' || event.kind === 'BOMB_ABORT_PLANT'));
  const plant = events.find(event => event.kind === 'BOMB_PLANTED' && event.tick <= tick)
    ?? facts.find(event => event.kind === 'BOMB_PLANTED' && event.tick <= tick);
  const defused = events.find(event => event.kind === 'BOMB_DEFUSED')
    ?? facts.find(event => event.kind === 'BOMB_DEFUSED');
  const exploded = facts.find(event => event.kind === 'BOMB_EXPLODED');
  const terminal = defused && exploded ? null : defused ?? exploded;
  const ended = terminal && terminal.tick <= tick ? terminal : null;
  const action = ended ?? plant ?? (starts.at(-1)?.kind === 'BOMB_BEGIN_PLANT' ? starts.at(-1) : null);
  if (!action) return null;
  const source = plant && facts.find(event => event.kind === 'BOMB_PLANTED' && event.tick === plant.tick);
  const attrs = source?.attrs;
  const x = attrs?.plantedX ?? attrs?.x, y = attrs?.plantedY ?? attrs?.y, z = attrs?.plantedZ ?? attrs?.z;
  const position = !ended && typeof x === 'number' && typeof y === 'number' &&
    Number.isFinite(x) && Number.isFinite(y) ? { x, y, z: typeof z === 'number' && Number.isFinite(z) ? z : null } : null;
  // A verified defuse closes the state but is never a detonation deadline.
  const deadline = plant && terminal?.kind === 'BOMB_EXPLODED' && terminal.tick > tick ? terminal.tick : null;
  return { action, plant, position, deadline, ended };
}

export function BombIndicator({ tick, bomb, metadata, rate, playing, speed, time, binding, hp }: {
  tick: number; bomb: ReturnType<typeof replayBombState>; metadata: ReplayMetadata; rate: number; playing: boolean; speed: number;
  time: (value: number) => string | null;
  binding: MatchData['rounds'][number] | undefined;
  hp: number | null;
}) {
  const { t, i18n } = useTranslation();
  const { t: tm } = useTranslation('match');
  if (!bomb) return null;
  const { action, plant, deadline, ended } = bomb;
  const actor = metadata.players.find(player => player.id === action.actorId);
  const team = metadata.teams.find(item => item.id === actor?.teamId);
  const side = team && binding?.sideByTeamId[team.id];
  const remaining = deadline === null ? null : (deadline - tick) / rate;
  const state = ended?.kind === 'BOMB_DEFUSED' ? 'defused' : ended ? 'exploded' : plant ? 'active' : 'planting';
  const countdown = tm('replay-until-explosion', 'Time to explosion');
  const duration = remaining === null ? '—' :
    new Intl.NumberFormat(i18n.resolvedLanguage, { style: 'unit', unit: 'second' }).format(Math.ceil(remaining));
  const text = state === 'defused' ? t('recorded-defuse', 'Bomb defused') : state === 'exploded'
    ? t('recorded-explosion', 'Bomb exploded') : plant ? t('recorded-plant', 'Bomb planted') : tm('replay-planting', 'Planting C4');
  return <details className="rb-bomb-panel">
    <summary className="wr-replay-bomb" data-state={state}>
    <i aria-hidden="true" style={{ animationPlayState: playing ? 'running' : 'paused',
      animationDuration: (remaining === null ? 1 : Math.max(.25, Math.min(1, remaining / 15))) / speed + 's' }}/>
    <strong>{text}</strong>{actor && <bdi>{actor.displayName}</bdi>}
    {!ended && plant && deadline !== null && remaining !== null && <><progress aria-label={countdown} value={tick - plant.tick}
      max={deadline - plant.tick}/>
      <bdi>{duration}</bdi></>}
    </summary>
    <dl>
      {team && <div><dt><bdi>{team.label}</bdi>{(side === 'CT' || side === 'T') && <> · {side}</>}</dt>
        <dd>{hp !== null ? tm('replay-3d-hp', '{{value}} HP', { value: new Intl.NumberFormat(i18n.resolvedLanguage).format(hp) }) : '—'}</dd>
      </div>}
      {binding && <div><dt>{tm('replay-round', 'Round')}</dt><dd>{new Intl.NumberFormat(i18n.resolvedLanguage).format(binding.ordinal)}</dd></div>}
      {plant && <div><dt>{t('recorded-plant', 'Bomb planted')}</dt><dd dir="ltr">{time(plant.tick) ?? '—'}</dd></div>}
      {!ended && plant && <div><dt>{countdown}</dt><dd>{duration}</dd></div>}
      {ended && <div><dt>{text}</dt><dd dir="ltr">{time(ended.tick) ?? '—'}</dd></div>}
    </dl>
  </details>;
}
