import { useMemo } from 'react';
import type { MatchRound, ReplayMetadata } from '@who-ruined/contracts';
import { worldToRadar, type PresentedReplayState } from './geometry.js';

// The replay contract exposes no portrait URL. Resolve the same grapheme once
// per roster so Unicode names stay intact during playback and after side changes.
export function useReplayAvatars(players: ReplayMetadata['players'], binding: MatchRound | undefined) {
  return useMemo(() => {
    const segmenter = new Intl.Segmenter(undefined, { granularity: 'grapheme' });
    return players.map(({ displayName, teamId }) => {
      const side = binding?.sideByTeamId[teamId];
      return {
        mark: segmenter.segment(displayName.trim()).containing(0)?.segment ?? '—',
        side: side === 'CT' || side === 'T' ? side : null,
      };
    });
  }, [players, binding]);
}

type Position = { x: number; y: number };

// All floors share one XY projection and one portrait collision pass, including hit testing.
export function projectPlayerPortraits(
  states: readonly PresentedReplayState[], players: ReplayMetadata['players'], avatars: ReturnType<typeof useReplayAvatars>,
  calibration: Parameters<typeof worldToRadar>[0], selectedPlayerId: string | null, size: number,
) {
  const avatarRadius = size < 480 ? 8.5 : 11.5;
  return positionPortraits(states.flatMap(state => {
    if (state.x === null || state.y === null) return [];
    const player = players[state.playerIndex];
    const avatar = avatars[state.playerIndex];
    if (!player || !avatar) return [];
    const point = worldToRadar(calibration, state.x, state.y);
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return [];
    const selected = player.id === selectedPlayerId;
    const radius = state.alive ? avatarRadius + (selected ? 2 : 0) : size < 480 ? 6.5 : 8.5;
    return [{ state, player, avatar, point, selected, radius }];
  }), size);
}

// Resolve collisions in screen space only. The original points remain immutable
// for connector dots and picking. Index order also resolves exact coincidences.
export function positionPortraits<T extends { point: Position; radius: number }>(pins: T[], size: number) {
  const portraits = pins.map(pin => ({ ...pin, center: { x: pin.point.x * size, y: pin.point.y * size } }));
  for (let pass = 0; pass < 10; pass++) {
    let moved = false;
    for (let i = 0; i < portraits.length; i++) {
      const a = portraits[i]!;
      for (let j = 0; j < i; j++) {
        const b = portraits[j]!;
        const dx = a.center.x - b.center.x, dy = a.center.y - b.center.y;
        const distance = Math.hypot(dx, dy);
        const overlap = a.radius + b.radius + 3 - distance;
        if (overlap < .1) continue;
        const x = distance > .01 ? dx / distance : Math.cos(i * 2.4);
        const y = distance > .01 ? dy / distance : Math.sin(i * 2.4);
        a.center.x += x * overlap / 2;
        a.center.y += y * overlap / 2;
        b.center.x -= x * overlap / 2;
        b.center.y -= y * overlap / 2;
        moved = true;
      }
    }
    for (const { center, radius } of portraits) {
      center.x = Math.min(size - radius, Math.max(radius, center.x));
      center.y = Math.min(size - radius, Math.max(radius, center.y));
    }
    if (!moved) break;
  }
  return portraits;
}
