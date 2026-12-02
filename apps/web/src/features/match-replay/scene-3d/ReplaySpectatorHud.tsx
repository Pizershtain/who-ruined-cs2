import { useMemo } from 'react';
import { useTranslation } from 'react-i18next';
import type { MatchRound, ReplayMetadata } from '@who-ruined/contracts';
import type { PresentedReplayState } from '../geometry.js';
import type { replayPlayerEvidence } from '../visual-evidence.js';
import { replayEquipmentItems } from '../equipment-icons.js';
import { equipmentIconPaths } from '../equipment-icon-paths.js';

export function ReplaySpectatorHud({ metadata, binding, states, selectedIndex, snapshots, onSelect, onCycle }: {
  metadata: ReplayMetadata;
  binding: MatchRound | undefined;
  states: PresentedReplayState[];
  selectedIndex: number;
  snapshots: ReadonlyMap<number, ReturnType<ReturnType<typeof replayPlayerEvidence>['playerAt']>>;
  onSelect: (id: string) => void;
  onCycle: (step: number, otherTeam?: boolean) => void;
}) {
  const { t, i18n } = useTranslation('match');
  const numbers = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const roster = useMemo(() => metadata.teams.map(team => ({
    ...team, players: metadata.players.flatMap((player, index) => player.teamId === team.id ? [{ ...player, index }] : []),
  })), [metadata]);
  const selected = metadata.players[selectedIndex];
  const snapshot = snapshots.get(selectedIndex);
  const items = snapshot ? replayEquipmentItems(snapshot) : [];
  const health = (index: number) => {
    const state = states.find(player => player.playerIndex === index);
    if (!state?.alive) return null;
    return snapshots.get(index)?.hp ?? null;
  };

  return <div className="replay-3d-hud">
    <div className="replay-3d-player-switch">
      <button type="button" className="button secondary" onClick={() => onCycle(-1)}>{t('replay-3d-prev-player', 'Previous player')}</button>
      <button type="button" className="button secondary" onClick={() => onCycle(1)}>{t('replay-3d-next-player', 'Next player')}</button>
      {roster.length > 1 && <button type="button" className="button secondary" onClick={() => onCycle(1, true)}>{t('replay-3d-other-team', 'Switch team')}</button>}
    </div>
    <div className="replay-3d-teams">{roster.map(team => {
      const side = binding?.sideByTeamId[team.id];
      const score = binding?.isValid ? binding.scoreBefore[team.id] : undefined;
      return <div className="replay-3d-team" key={team.id} data-side={side}>
        <strong><bdi>{team.label}</bdi>{(side === 'T' || side === 'CT') && <span>{side}</span>}{score !== undefined &&
          <span title={t('replay-3d-score', 'Score at round start')}>{numbers.format(score)}</span>}</strong>
        <div>{team.players.map(player => {
          const state = states.find(item => item.playerIndex === player.index);
          const hp = health(player.index);
          const status = !state ? t('unknown', 'Unknown') : state.alive ? t('replay-3d-alive', 'Alive') : t('replay-3d-dead', 'Dead');
          return <button type="button" key={player.id} className="button secondary" aria-pressed={selectedIndex === player.index}
            onClick={() => onSelect(player.id)}><bdi>{player.displayName}</bdi><small>{hp === null ? status : t('replay-3d-hp', '{{value}} HP', { value: numbers.format(hp) })}</small></button>;
        })}</div>
      </div>;
    })}</div>
    {selected && snapshot && <div className="replay-3d-equipment">
      <strong><bdi>{selected.displayName}</bdi></strong>
      {snapshot.active && <bdi>{snapshot.active.replace(/^weapon_/, '')}</bdi>}
      {items.length > 0 && <span aria-hidden="true">{items.map((item, index) =>
        <svg key={index} data-active={item.active} viewBox="0 0 512 512"><path d={equipmentIconPaths[item.icon]}/></svg>)}</span>}
      {snapshot.inventory && snapshot.inventory.length > 0 && <span className="sr-only"><bdi>{snapshot.inventory.join(', ')}</bdi></span>}
    </div>}
  </div>;
}
