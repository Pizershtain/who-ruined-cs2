import type { MatchData, MatchEvent, ReplayRadarCalibration, ReplayRadarLayer, ReplayRoundArtifact } from '@who-ruined/contracts';
import { isOnRadarLayer, worldToRadar } from './geometry.js';
import { countReplayEventsAtTick, eventFitsRound } from './playback.js';

export const tacticalAppearance = {
  FLASH_DETONATE: { glyph: '✦', color: '--text' },
  HE_DETONATE: { glyph: '✷', color: '--warning' },
  SMOKE_DETONATE: { glyph: '≈', color: '--text-2' },
  INFERNO_START: { glyph: '▲', color: '--team-b' },
  INFERNO_EXPIRE: { glyph: '▽', color: '--muted' },
  BOMB_EXPLODED: { glyph: '×', color: '--danger' },
} as const;

export type TacticalKind = keyof typeof tacticalAppearance;
type WorldPoint = { x: number; y: number; z: number | null };
export type TacticalEvent = { id: string; kind: TacticalKind; tick: number; position: WorldPoint | null };
export type TacticalMark = { kind: TacticalKind; tick: number; point: { x: number; y: number } };

function isTacticalKind(kind: string): kind is TacticalKind {
  return Object.hasOwn(tacticalAppearance, kind);
}

function coordinate(value: unknown): number | null {
  return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

export function boundReplayRound(match: MatchData | undefined, replay: ReplayRoundArtifact): MatchData['rounds'][number] | undefined {
  if (!match || match.matchId !== replay.binding.matchId || match.fileSha256 !== replay.binding.fileSha256 || match.tickRate !== replay.tickRate
    || match.unifiedRecovery?.replayRevision !== replay.binding.revision) return;
  const round = match.rounds.find(item => item.id === replay.round.id);
  if (!round || round.ordinal !== replay.round.ordinal || round.startTick !== replay.round.startTick || round.endTick !== replay.round.endTick
    || round.freezeEndTick !== replay.round.freezeEndTick) return;
  return round;
}

export function boundReplayEvents(match: MatchData | undefined, replay: ReplayRoundArtifact): MatchEvent[] {
  const round = boundReplayRound(match, replay);
  if (!match || !round) return [];
  const seen = new Set<string>();
  const events: MatchEvent[] = [];
  for (const event of match.events) {
    if (event.roundId !== round.id || !eventFitsRound(event.tick, replay.round) || seen.has(event.id)) continue;
    seen.add(event.id);
    events.push(event);
  }
  return events.sort((a, b) => a.tick - b.tick);
}

export function roundTacticalEvents(match: MatchData | undefined, replay: ReplayRoundArtifact): TacticalEvent[] {
  return tacticalEventsFrom(boundReplayEvents(match, replay), replay.round.freezeEndTick ?? replay.round.startTick);
}

export function tacticalEventsFrom(events: readonly MatchEvent[], firstVisibleTick: number): TacticalEvent[] {
  return events.flatMap(event => {
    if (event.tick < firstVisibleTick || !isTacticalKind(event.kind)) return [];
    const x = coordinate(event.attrs.x);
    const y = coordinate(event.attrs.y);
    return [{ id: event.id, tick: event.tick, kind: event.kind, position: x === null || y === null ? null : { x, y, z: coordinate(event.attrs.z) } }];
  });
}

export function activeTacticalEvents(events: readonly TacticalEvent[], tick: number, tickRate: number): TacticalEvent[] {
  // This is a presentation window for the recorded moment, independent of the effect's duration.
  const from = countReplayEventsAtTick(events, tick - 1.25 * tickRate);
  return events.slice(from, countReplayEventsAtTick(events, tick));
}

export function tacticalMarks(events: readonly TacticalEvent[], calibration: ReplayRadarCalibration, layer: ReplayRadarLayer): TacticalMark[] {
  return events.flatMap(({ kind, position, tick }) => {
    if (!position || !isOnRadarLayer(position.z, layer, calibration.layers.length > 1)) return [];
    const point = worldToRadar(calibration, position.x, position.y);
    return point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1 ? [{ kind, tick, point }] : [];
  });
}

