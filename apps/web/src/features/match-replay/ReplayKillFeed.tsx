import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { ReplayMetadata } from '@who-ruined/contracts';
import { Icon } from '../../shared/ui/Icon.js';
import { latestReplayEvents, type ReplayEvent } from './playback.js';

export const ReplayKillFeed = memo(function ReplayKillFeed({ metadata, events, reachedCount, time, showTime, seekEvent }: {
  metadata: ReplayMetadata;
  events: readonly ReplayEvent[];
  reachedCount: number;
  time: (tick: number) => string | null;
  showTime: boolean;
  seekEvent: (tick: number, eventId: string) => void;
}) {
  const { t } = useTranslation('match');
  const players = useMemo(() => {
    const teams = new Map(metadata.teams.map((team, index) => [team.id, index]));
    return new Map(metadata.players.map(player => [player.id, { name: player.displayName, team: teams.get(player.teamId) }]));
  }, [metadata]);
  const listRef = useRef<HTMLOListElement>(null);
  const [capacity, setCapacity] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list) return;
    const measure = () => {
      const { gridAutoRows, rowGap } = getComputedStyle(list);
      const row = Number.parseFloat(gridAutoRows);
      const gap = Number.parseFloat(rowGap);
      const height = list.getBoundingClientRect().height;
      setCapacity(row > 0 ? Math.floor((height + gap) / (row + gap)) : 0);
    };
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(list);
    return () => observer.disconnect();
  }, []);
  const visible = latestReplayEvents(events, reachedCount, capacity);
  function participant(id: string | null) {
    const player = id ? players.get(id) : undefined;
    return <bdi className="replay-feed-name" data-team={player?.team} title={player?.name}>{player?.name || '—'}</bdi>;
  }

  return <section className="replay-feed" aria-label={t('replay-kill-feed', 'Kill feed')}>
    <h3>{t('replay-kill-feed', 'Kill feed')}</h3>
    {reachedCount === 0 && <p className="muted">{t('replay-feed-empty', 'No recent events')}</p>}
    <ol ref={listRef}>{visible.map(event => {
      const stamp = showTime ? time(event.tick) : null;
      const kill = event.kind === 'KILL';
      const planted = event.kind === 'BOMB_PLANTED';
      return <li key={event.id}>
        <button type="button" onClick={() => seekEvent(event.tick, event.id)}>
          {stamp !== null && <time dir="ltr">{stamp}</time>}
          {kill ? <>
            {participant(event.actorId)}
            {event.assisterId && players.has(event.assisterId) && <>
              <span className="sr-only">{t('recorded-assist', { ns: 'translation', defaultValue: 'Recorded assist' })}</span>
              <span aria-hidden="true">+</span>{participant(event.assisterId)}
            </>}
            <Icon name="crosshair" size={14}/>
            <span className="sr-only">{t('recorded-kill', { ns: 'translation', defaultValue: 'Recorded elimination' })}</span>
            {participant(event.targetId)}
          </> : <>
            {event.actorId && players.has(event.actorId) && participant(event.actorId)}
            <Icon name={planted ? 'bolt' : 'check'} size={14}/>
            <span className="replay-feed-action">{planted
              ? t('recorded-plant', { ns: 'translation', defaultValue: 'Bomb planted' })
              : t('recorded-defuse', { ns: 'translation', defaultValue: 'Bomb defused' })}</span>
          </>}
        </button>
      </li>;
    })}</ol>
  </section>;
});
