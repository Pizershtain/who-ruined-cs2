import { memo, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { MatchRound, ReplayMetadata } from '@who-ruined/contracts';
import { Icon } from '../../shared/ui/Icon.js';
import { latestReplayEvents, type ReplayEvent } from './playback.js';

export const ReplayKillFeed = memo(function ReplayKillFeed({ full = false, overlay = false, metadata, binding, events, reachedCount, time, showTime, seekEvent }: {
  full?: boolean;
  overlay?: boolean;
  metadata: ReplayMetadata;
  binding: MatchRound | undefined;
  events: readonly ReplayEvent[];
  reachedCount: number;
  time: (tick: number) => string | null;
  showTime: boolean;
  seekEvent: (tick: number, eventId: string) => void;
}) {
  const { t } = useTranslation('match');
  const players = useMemo(() => {
    return new Map(metadata.players.map(player => [player.id, {
      name: player.displayName, side: binding?.sideByTeamId[player.teamId], team: metadata.teams.findIndex(team => team.id === player.teamId),
    }]));
  }, [metadata, binding]);
  const listRef = useRef<HTMLOListElement>(null);
  const [capacity, setCapacity] = useState(0);
  useLayoutEffect(() => {
    const list = listRef.current;
    if (!list || full || overlay) return;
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
  }, [full, overlay]);
  const visible = full ? events : latestReplayEvents(events, reachedCount, overlay ? 4 : capacity);
  function participant(id: string | null) {
    const player = id ? players.get(id) : undefined;
    return <bdi className="replay-feed-name" data-team={player?.team} data-side={player?.side} title={player?.name}>{player?.name || '—'}</bdi>;
  }

  return <section className={full ? 'replay-feed wr-event-list' : overlay ? 'replay-feed rb-feed' : 'replay-feed'} aria-label={t('replay-kill-feed', 'Kill feed')}>
    <h3 className={overlay ? 'sr-only' : undefined}>{t('replay-kill-feed', 'Kill feed')}</h3>
    {!overlay && (full ? events.length === 0 : reachedCount === 0) && <p className="muted">{t('replay-feed-empty', 'No recent events')}</p>}
    <ol ref={listRef}>{visible.map((event, index) => {
      const stamp = showTime ? time(event.tick) : null;
      const kill = event.kind === 'KILL';
      const planted = event.kind === 'BOMB_PLANTED';
      const action = kill ? t('recorded-kill', { ns: 'translation', defaultValue: 'Recorded elimination' })
        : planted ? t('recorded-plant', { ns: 'translation', defaultValue: 'Bomb planted' })
        : t('recorded-defuse', { ns: 'translation', defaultValue: 'Bomb defused' });
      return <li key={event.id} aria-current={full && index === reachedCount - 1 ? 'step' : undefined}>
        <button type="button" onClick={() => seekEvent(event.tick, event.id)}>
          {stamp !== null && <time dir="ltr">{stamp}</time>}
          {full && <span className="wr-event-type">{action}</span>}
          {kill ? <>
            {participant(event.actorId)}
            {event.assisterId && players.has(event.assisterId) && <>
              <span className="sr-only">{t('recorded-assist', { ns: 'translation', defaultValue: 'Recorded assist' })}</span>
              <span aria-hidden="true">+</span>{participant(event.assisterId)}
            </>}
            {overlay ? <span aria-hidden="true">×</span> : <Icon name="crosshair" size={14}/>}
            {!full && <span className="sr-only">{action}</span>}
            {participant(event.targetId)}
          </> : <>
            {event.actorId && players.has(event.actorId) && participant(event.actorId)}
            {!full && <><Icon name={planted ? 'bolt' : 'check'} size={14}/><span className="replay-feed-action">{action}</span></>}
          </>}
        </button>
      </li>;
    })}</ol>
  </section>;
});
