import type { MatchData, ReplayMetadata, ReplayRoundWithVisuals } from '@who-ruined/contracts';
import type { ScopedEvidence } from './context.js';
import { median, opportunities, type Measurements } from './measurements.js';
import { distance, observeEntryLinks, prepareRoleSpace, projectSpace, spatialObserver, type SpaceRow } from './role-space.js';
import { styleWeaponClass, weaponClasses } from './registry.js';

type Weapon = typeof weaponClasses[number];
type Position = readonly [number, number, number];
type ReplayObservation = {
  entryLinks: ReadonlyMap<string, boolean>;
  roundId: string; recorded: ReadonlySet<Weapon>; seconds: ReadonlyMap<Weapon, number>; observed: number; expected: number;
  distance: number; movementSeconds: number; movementIntervals: number; spacing: number[]; spacingFrames: number; space: SpaceRow;
};
export type PlayerStyleReplayWeapon = ReadonlyMap<string, readonly ReplayObservation[]>;


export function observeReplayWeapons(
  match: MatchData,
  metadata: Pick<ReplayMetadata, 'matchId' | 'tickRate' | 'sampleRateHz' | 'players' | 'rounds'>,
  input: Pick<ReplayRoundWithVisuals, 'replay' | 'visuals'>,
  space = prepareRoleSpace(match),
): PlayerStyleReplayWeapon {
  const { replay, visuals } = input;
  const round = match.rounds.find(row => row.id === replay.round.id);
  const index = metadata.rounds.find(row => row.id === replay.round.id);
  const roster = new Map(match.players.map(player => [player.id, player.teamId]));
  if (!round || !index || metadata.matchId !== match.matchId || replay.binding.matchId !== match.matchId
    || replay.binding.fileSha256 !== match.fileSha256 || replay.tickRate !== match.tickRate || replay.tickRate !== metadata.tickRate
    || metadata.sampleRateHz !== replay.sampleRateHz || round.ordinal !== replay.round.ordinal || round.startTick !== replay.round.startTick
    || round.freezeEndTick !== replay.round.freezeEndTick || round.endTick !== replay.round.endTick
    || index.sampleCount !== replay.frames.length || metadata.players.length !== roster.size
    || new Set(metadata.players.map(row => row.id)).size !== roster.size
    || metadata.players.some(row => roster.get(row.id) !== row.teamId)) throw new Error('Replay source binding mismatch');
  if (round.freezeEndTick === null || !round.isValid) return new Map();
  const maxTicks = Math.ceil(replay.tickRate / replay.sampleRateHz);
  const entries = observeEntryLinks(round, metadata.players, space.openings.get(round.id) ?? [], maxTicks);
  const states = metadata.players.map(player => ({
    previous: null as { tick: number; weapon: Weapon | null; life: boolean | null; position: Position | null } | null,
    recorded: new Set<Weapon>(),
    seconds: new Map<Weapon, number>(),
    expected: 0,
    observed: 0,
    distance: 0,
    movementSeconds: 0,
    movementIntervals: 0,
    spacing: [] as number[],
    spacingFrames: 0,
    observer: spatialObserver(round, space, player.teamId, replay.tickRate, maxTicks),
  }));
  const loadouts = new Map<number, Map<number, Weapon | null>>();
  for (const [tick, playerIndex, , , active] of visuals?.loadouts ?? []) {
    if (!metadata.players[playerIndex]) throw new Error('Replay loadout roster index is invalid');
    const rows = loadouts.get(tick) ?? new Map<number, Weapon | null>();
    const weapon = styleWeaponClass(active);
    rows.set(playerIndex, rows.has(playerIndex) && rows.get(playerIndex) !== weapon ? null : weapon);
    loadouts.set(tick, rows);
  }
  let previousTick = -1;
  for (const frame of replay.frames) {
    if (frame.tick <= previousTick) throw new Error('Replay sample ticks are not strictly ordered');
    previousTick = frame.tick;
    if (frame.tick < round.freezeEndTick || frame.tick > round.endTick) continue;
    const living = new Map<number, boolean | null>();
    const positions = new Map<number, Position>();
    for (const [index, x, y, z, , , alive] of frame.states) {
      if (!metadata.players[index]) throw new Error('Replay sample roster index is invalid');
      if (living.has(index)) {
        living.set(index, null);
        positions.delete(index);
      } else {
        living.set(index, alive);
        if (alive && x !== null && y !== null && z !== null) positions.set(index, [x, y, z]);
      }
    }
    entries.sample(frame.tick, positions);
    const weapons = loadouts.get(frame.tick);
    for (const [playerIndex, state] of states.entries()) {
      const life = living.get(playerIndex) ?? null;
      const weapon = life === true ? weapons?.get(playerIndex) ?? null : null;
      const position = positions.get(playerIndex) ?? null;
      if (weapon !== null) state.recorded.add(weapon);
      const previous = state.previous;
      if (previous && previous.life !== false && life !== false) {
        const delta = frame.tick - previous.tick;
        state.expected += 1;
        if (delta <= maxTicks && position && previous.position) {
          state.distance += distance(previous.position, position);
          state.movementSeconds += delta / replay.tickRate;
          state.movementIntervals += 1;
        }
        if (delta <= maxTicks && weapon !== null && weapon === previous.weapon) {
          state.observed += 1;
          state.seconds.set(weapon, (state.seconds.get(weapon) ?? 0) + delta / replay.tickRate);
        }
      }
      if (position) {
        const teamId = metadata.players[playerIndex]!.teamId;
        const peers: Position[] = [];
        let nearest = Infinity;
        let incomplete = false;
        for (const [teammate, identity] of metadata.players.entries()) {
          if (teammate === playerIndex || identity.teamId !== teamId || living.get(teammate) === false) continue;
          const other = positions.get(teammate);
          if (other) {
            peers.push(other);
            nearest = Math.min(nearest, distance(position, other));
          }
          else incomplete = true;
        }
        state.observer.sample(frame.tick, position, incomplete ? null : peers);
        if (incomplete || Number.isFinite(nearest)) state.spacingFrames++;
        if (!incomplete && Number.isFinite(nearest)) state.spacing.push(nearest);
      } else if (life !== false) state.observer.sample(frame.tick, null, null);
      state.previous = { tick: frame.tick, life, weapon, position };
    }
  }
  const entryLinks = entries.finish();
  return new Map(metadata.players.map((player, index) => {
    const { seconds, recorded, observed, expected, distance, movementSeconds, movementIntervals, spacing, spacingFrames } = states[index]!;
    const space = states[index]!.observer.data;
    const entry = space.first;
    if (entry) {
      const group = states.filter((_,i) => metadata.players[i]!.teamId === player.teamId);
      const comparable = group.flatMap(s => s.observer.data.first?.site === entry.site ? [s.observer.data.first.tick] : []);
      if (comparable.length > 1 && group.every(s => !s.observer.data.gap)) {
        const earlier = comparable.filter(t => t < entry.tick).length;
        space.rank = 1 + earlier + (comparable.filter(t => t === entry.tick).length - 1) / 2;
      }
    }
    return [player.id, [{ roundId: round.id, entryLinks, space, seconds, recorded, observed, expected, distance, movementSeconds, movementIntervals, spacing, spacingFrames }]];
  }));
}

export function projectReplayWeapons(out: Measurements, c: ScopedEvidence, source: PlayerStyleReplayWeapon | undefined): void {
  if (!source) return;
  const rows = source.get(c.playerId)?.filter(row => c.measuredIds.has(row.roundId)) ?? [];
  projectSpace(out, c, rows.map(row => row.space));
  const observedRounds = c.measured.filter(round => rows.some(row => row.roundId === round.id && row.recorded.size > 0));
  const participating = c.coverage(observedRounds);
  const observed = rows.reduce((total, row) => total + row.observed, 0);
  const expected = rows.reduce((total, row) => total + row.expected, 0);
  const seconds = rows.reduce((total, row) => total + [...row.seconds.values()].reduce((sum, value) => sum + value, 0), 0);
  const partiallyObserved = observed !== expected || c.incomplete(observedRounds);
  const movement = rows.filter(row => row.movementIntervals > 0);
  if (movement.length) {
    const moved = movement.reduce((total, row) => total + row.distance, 0);
    const elapsed = movement.reduce((total, row) => total + row.movementSeconds, 0);
    const intervals = movement.reduce((total, row) => total + row.movementIntervals, 0);
    const coverage = opportunities(intervals, expected);
    const anchors = movement.map(row => row.roundId);
    const status = intervals < expected || movement.length < c.measured.length ? 'PARTIAL' : 'AVAILABLE';
    out.put('movement.distance.sampled', { numerator: moved, coverage, evidenceRoundIds: anchors, status });
    out.put('movement.speed.sampled', { numerator: moved, denominator: elapsed, rawValue: moved / elapsed, coverage, evidenceRoundIds: anchors, status });
  }
  const spacing = rows.filter(row => row.spacing.length > 0);
  const center = median(spacing.flatMap(row => row.spacing));
  if (center !== null) {
    const complete = c.measured.filter(round => spacing.some(row => row.roundId === round.id));
    const observed = spacing.reduce((count, row) => count + row.spacing.length, 0);
    const expected = rows.reduce((count, row) => count + row.spacingFrames, 0);
    out.put('position.team.spacing', { numerator: center, coverage: opportunities(observed, expected),
      evidenceRoundIds: complete.map(round => round.id), status: c.incomplete(complete) || observed < expected ? 'PARTIAL' : 'AVAILABLE' });
  }
  for (const weapon of weaponClasses) {
    const positive = rows.filter(row => row.recorded.has(weapon)).map(row => row.roundId);
    if (observedRounds.length) out.put('weapon.active.rounds.' + weapon, { numerator: positive.length, coverage: participating,
      evidenceRoundIds: positive, status: partiallyObserved ? 'PARTIAL' : 'AVAILABLE' });
    const covered = rows.filter(row => row.seconds.has(weapon));
    const duration = covered.reduce((total, row) => total + row.seconds.get(weapon)!, 0);
    if (seconds > 0) out.put('weapon.active.share.' + weapon, { numerator: duration, denominator: seconds,
      rawValue: 100 * duration / seconds, coverage: opportunities(observed, expected),
      evidenceRoundIds: covered.map(row => row.roundId), status: partiallyObserved ? 'PARTIAL' : 'AVAILABLE' });
  }
}
