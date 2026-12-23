import type { MatchData, MatchEvent } from '@who-ruined/contracts';
import { eventFitsRound } from './playback.js';
import type { ReplayEvent } from './playback.js';

type Action = MatchEvent | ReplayEvent;
type Position = { x: number; y: number; z: number | null };
type Phase = 'carried' | 'dropped' | 'planting' | 'active' | 'defusing' | 'defused' | 'exploded' | 'conflict';

function coordinates(action: Action): Position | null {
  if (!('attrs' in action)) return null;
  const a = action.attrs;
  const planted = action.kind === 'BOMB_PLANTED' && (a.plantedX != null || a.plantedY != null);
  const x = planted ? a.plantedX : a.x, y = planted ? a.plantedY : a.y, z = planted ? a.plantedZ : a.z;
  return typeof x === 'number' && typeof y === 'number' && Number.isFinite(x) && Number.isFinite(y)
    ? { x, y, z: typeof z === 'number' && Number.isFinite(z) ? z : null } : null;
}

function differentObject(a: Action, b: Action) {
  if (!('attrs' in a && 'attrs' in b)) return false;
  return ['plantedEntityId', 'plantedEntityGeneration'].some(key =>
    a.attrs[key] != null && b.attrs[key] != null && a.attrs[key] !== b.attrs[key]);
}

/** One C4 per round. Inventory and planted entities have different identities. */
export function bombHistory(facts: readonly MatchEvent[], events: readonly ReplayEvent[]) {
  const canonical = facts.filter(e => e.kind.startsWith('BOMB_'));
  const actions: Action[] = [...canonical, ...events.filter(e => e.kind.startsWith('BOMB_')
    && !canonical.some(f => f.id === e.id || (f.kind === e.kind && f.tick === e.tick)))];
  actions.sort((a,b) => a.tick - b.tick);
  const terminal = actions.filter(e => e.kind === 'BOMB_DEFUSED' || e.kind === 'BOMB_EXPLODED');
  const end = terminal[0];
  const conflict = end && terminal.some(e => e.kind !== end.kind || differentObject(e, end));
  const history: { phase: Phase; action: Action; plant: Action | null; position: Position | null;
    ended: Action | null; deadline: number | null; timingConflict: boolean }[] = [];
  let plant: Action | null = null;
  let location: Position | null = null;
  let ambiguous = false;
  function push(action: Action, phase: Phase, position: Position | null = null) {
    const ended = action === end ? action : null;
    const timingConflict = ambiguous || !!conflict || !!(plant && end && differentObject(plant, end));
    const deadline = plant && !timingConflict && !ended && end?.kind === 'BOMB_EXPLODED'
      && end.tick > action.tick ? end.tick : null;
    history.push({ phase, action, plant, position, ended, deadline, timingConflict });
  }
  for (const action of actions) {
    if (action === end) {
      push(action, conflict || ambiguous || (plant && differentObject(plant, action)) ? 'conflict'
        : action.kind === 'BOMB_DEFUSED' ? 'defused' : 'exploded');
      break;
    }
    if (action.kind === 'BOMB_PLANTED') {
      if (plant) {
        if (differentObject(plant, action)) {
          ambiguous = true;
          location = null;
          push(action, 'conflict');
        }
        continue;
      }
      plant = action;
      location = coordinates(action);
      push(action, 'active', location);
      continue;
    }
    if (ambiguous || (plant && differentObject(plant, action))) continue;
    if (action.kind === 'BOMB_BEGIN_DEFUSE') push(action, 'defusing', location);
    else if (action.kind === 'BOMB_ABORT_DEFUSE') {
      if (plant) push(action, 'active', location);
      else push(action, 'conflict');
    } else if (!plant) {
      if (action.kind === 'BOMB_PICKUP' || action.kind === 'BOMB_ABORT_PLANT') push(action, 'carried');
      if (action.kind === 'BOMB_DROPPED') push(action, 'dropped', coordinates(action));
      if (action.kind === 'BOMB_BEGIN_PLANT') push(action, 'planting');
    }
  }
  return history;
}

export function bombAt(history: ReturnType<typeof bombHistory>, tick: number) {
  for (let i = history.length - 1; i >= 0; i--) {
    if (history[i]!.action.tick <= tick) return history[i]!;
  }
  return null;
}

/** Only for display. A defused bomb has no recorded explosion deadline. */
export function observedFuseTicks(match: Pick<MatchData, 'events' | 'rounds'>) {
  const rounds = new Map(match.rounds.filter(r => r.isValid).map(r => [r.id, r]));
  const byRound = new Map<string, MatchEvent[]>();
  for (const event of match.events) {
    if (!event.kind.startsWith('BOMB_') || !event.roundId) continue;
    const round = rounds.get(event.roundId);
    if (!round || !eventFitsRound(event.tick, round)) continue;
    const actions = byRound.get(round.id) ?? [];
    actions.push(event);
    byRound.set(round.id, actions);
  }
  const durations = new Set<number>();
  for (const actions of byRound.values()) {
    if (actions.filter(e => e.kind === 'BOMB_PLANTED').length !== 1) continue;
    const plant = bombHistory(actions, []).find(row => row.phase === 'active');
    if (plant?.deadline != null) durations.add(plant.deadline - plant.action.tick);
  }
  return durations.size === 1 ? [...durations][0]! : null;
}

export function bombClock(bomb: ReturnType<typeof bombAt>, tick: number, rate: number, fuseTicks: number | null) {
  if (!bomb?.plant || bomb.timingConflict || (bomb.phase !== 'active' && bomb.phase !== 'defusing')
    || !Number.isFinite(rate) || rate <= 0 || tick < bomb.plant.tick) return null;
  const elapsed = tick - bomb.plant.tick;
  if (bomb.deadline !== null) return { kind: 'recorded', seconds: Math.ceil((bomb.deadline - tick) / rate) } as const;
  if (fuseTicks !== null && elapsed < fuseTicks) {
    return { kind: 'estimated', seconds: Math.ceil((fuseTicks - elapsed) / rate) } as const;
  }
  return { kind: 'elapsed', seconds: Math.floor(elapsed / rate) } as const;
}

/** A carrier badge is attached to a live player, never used as planted or dropped coordinates. */
export function bombCarrier(bomb: ReturnType<typeof bombAt>) {
  return bomb?.phase === 'carried' || bomb?.phase === 'planting' ? bomb.action.actorId : null;
}
