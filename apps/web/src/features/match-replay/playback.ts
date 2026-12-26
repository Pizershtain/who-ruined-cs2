import type { ReplayRoundArtifact } from '@who-ruined/contracts';

const PRE_ROLL_SECONDS = 5;

export type ReplayEvent = ReplayRoundArtifact['events'][number];
export type ReplayRange = Pick<ReplayRoundArtifact['round'], 'startTick' | 'endTick'>;

export function visibleReplayRange({ startTick, freezeEndTick, endTick }: ReplayRange & { freezeEndTick: number | null }): ReplayRange {
  return {
    startTick: freezeEndTick !== null && Number.isSafeInteger(freezeEndTick) && freezeEndTick >= startTick && freezeEndTick < endTick
      ? freezeEndTick : startTick,
    endTick,
  };
}

export function clampReplayTick(tick: number, startTick: number, endTick: number): number {
  return Math.max(startTick, Math.min(endTick, tick));
}

export function resumeReplayTick(tick: number, startTick: number, endTick: number): number {
  return tick >= endTick ? startTick : tick;
}

export function advanceReplayTick(tick: number, elapsedMs: number, tickRate: number, speed: number, endTick: number): number {
  // The first animation frame timestamp can predate the play or speed-change handler.
  const elapsed = Math.max(0, Math.min(250, elapsedMs));
  return Math.min(endTick, tick + elapsed / 1000 * tickRate * speed);
}

export function eventFitsRound(tick: number, { startTick, endTick }: { startTick: number; endTick: number }): boolean {
  return Number.isSafeInteger(tick) && tick >= startTick && tick <= endTick;
}

export function replayPath(matchId: string, focus?: { roundId: string; tick: number; playerId: string | null }): string {
  const base = `/matches/${encodeURIComponent(matchId)}/replay`;
  if (!focus) return base;
  const search = new URLSearchParams({ round: focus.roundId, tick: String(Math.floor(focus.tick)) });
  if (focus.playerId) search.set('player', focus.playerId);
  return `${base}?${search}`;
}

export function parseReplayTick(value: string | null): number | null {
  const tick = value !== null && /^\d+$/u.test(value) ? Number(value) : NaN;
  return Number.isSafeInteger(tick) ? tick : null;
}

export function initialReplayTick(startTick: number, endTick: number, tickRate: number, focusTick: number | null): number {
  const requested = focusTick === null ? startTick : focusTick - tickRate * PRE_ROLL_SECONDS;
  return clampReplayTick(requested, startTick, endTick);
}

export function eventReplayTick(startTick: number, tickRate: number, eventTick: number): number {
  return Math.max(startTick, eventTick - tickRate * PRE_ROLL_SECONDS);
}

export function orderedReplayEvents(round: ReplayRoundArtifact): ReplayEvent[] {
  const seen = new Set<string>();
  return round.events.filter(event => {
    if (!eventFitsRound(event.tick, round.round) || seen.has(event.id)) return false;
    seen.add(event.id);
    return true;
  }).sort((a, b) => a.tick - b.tick);
}

export function countReplayEventsAtTick(events: readonly { tick: number }[], tick: number): number {
  let start = 0;
  let end = events.length;
  while (start < end) {
    const middle = Math.floor((start + end) / 2);
    if (events[middle]!.tick <= tick) start = middle + 1;
    else end = middle;
  }
  return start;
}

export function latestReplayEvents(events: readonly ReplayEvent[], reachedCount: number, capacity: number): ReplayEvent[] {
  return events.slice(Math.max(0, reachedCount - capacity), reachedCount).reverse();
}

export function elapsedReplaySeconds(tick: number, startTick: number, tickRate: number): number | null {
  const seconds = (tick - startTick) / tickRate;
  return tickRate > 0 && Number.isFinite(seconds) && seconds >= 0 ? Math.floor(seconds) : null;
}
