import type { MatchData, MatchEvent, MatchRound } from '@who-ruined/contracts';
import { byRound, firstOrderedEvent, order, relation, type ScopedEvidence } from './context.js';
import { median, roundsCoverage, type Measurements } from './measurements.js';
import { contactWindowSeconds, isGunContact } from './role-events.js';

type Point = readonly [number, number, number];
type Anchor = { site: string; point: Point };
export const distance = (a: Point, b: Point) => Math.hypot(a[0] - b[0], a[1] - b[1], a[2] - b[2]);
const near = 384;
const floorTolerance = 64;
const separation = 2 * near;
const sustainedSeconds = 5;

// Local, versioned neighbourhoods of actual plants, never fixed map rectangles.
export function prepareRoleSpace(match: MatchData) {
  const valid = new Set(match.rounds.filter(r => r.isValid).map(r => r.id));
  const teams = new Map(match.players.map(p => [p.id, p.teamId]));
  const anchors: Anchor[] = [];
  const openings = new Map<string, MatchEvent[]>();
  const triggers = new Map<string, { contact?: number; plant?: number; losses: Map<string, number[]> }>();
  const ids = new Set<string>();
  const duplicated = new Set<string>();
  for (const event of match.events) {
    if (ids.has(event.id)) duplicated.add(event.id);
    ids.add(event.id);
  }
  const live = match.events.filter(e => !duplicated.has(e.id) && valid.has(e.roundId) && e.context?.phase === 'LIVE'
    && (e.kind === 'BOMB_PLANTED' || isGunContact(e, teams) || e.kind === 'PLAYER_DEATH'));
  for (const [id, events] of byRound(live)) {
    const plants = events.filter(e => e.kind === 'BOMB_PLANTED');
    const hits = events.filter(e => e.kind === 'PLAYER_HURT').sort(order);
    const contact = firstOrderedEvent(hits);
    if (contact && match.tickRate) {
      const end = contact.tick + contactWindowSeconds * match.tickRate;
      const following = hits.filter(e => e.tick > contact.tick && e.tick <= end);
      if (following.length) openings.set(id, [contact, ...following]);
    }
    const plant = plants.length === 1 ? plants[0] : undefined;
    const losses = new Map<string, number[]>();
    for (const e of events) {
      if (e.kind !== 'PLAYER_DEATH' || relation(teams, e.actorId, e.targetId) !== 'ENEMY') continue;
      const team = teams.get(e.targetId!)!;
      losses.set(team, [...losses.get(team) ?? [], e.tick]);
    }
    triggers.set(id, { losses, ...(contact && { contact: contact.tick }), ...(plant && { plant: plant.tick }) });
    if (!plant) continue;
    const point = plantPoint(plant);
    if (point) anchors.push(point);
  }
  return { anchors, triggers, openings };
}

function plantPoint(event: MatchEvent): Anchor | null {
  const { site, plantedX: x, plantedY: y, plantedZ: z } = event.attrs;
  if (typeof site !== 'string' || !site.trim() || typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number'
    || ![x,y,z].every(Number.isFinite)) return null;
  return { site, point: [x,y,z] };
}

function nearby(a: Point, b: Point) {
  return Math.abs(a[2] - b[2]) <= floorTolerance && distance(a,b) <= near;
}

// Keep the last live snapshot immediately preceding each contact. A fatal hit
// can already have removed its victim from a frame stamped with the same tick.
export function observeEntryLinks(round: MatchRound, players: readonly Pick<MatchData['players'][number], 'id' | 'teamId'>[], contacts: MatchEvent[], maxTicks: number) {
  const index = new Map(players.map((p,i) => [p.id,i]));
  const links = new Map<string, boolean>();
  const start = contacts[0];
  const positionsAt = new Map<number, ReadonlyMap<number, Point>>();
  function sample(tick: number, positions: ReadonlyMap<number, Point>) {
    if (!start || tick < start.tick - maxTicks || tick > contacts[contacts.length - 1]!.tick) return;
    for (const hit of contacts) {
      if (hit.tick > tick + maxTicks) break;
      if (hit.tick > tick || hit.tick === tick && !positionsAt.has(hit.tick)) positionsAt.set(hit.tick, positions);
    }
  }
  function sides(hit: MatchEvent) {
    const actor = index.get(hit.actorId!)!;
    const target = index.get(hit.targetId!)!;
    return round.sideByTeamId[players[actor]!.teamId] === 'T'
      ? { attacker: actor, defender: target } : { attacker: target, defender: actor };
  }
  function finish() {
    if (!start) return links;
    const first = sides(start);
    const initial = positionsAt.get(start.tick);
    const entry = initial?.get(first.attacker);
    const opponent = initial?.get(first.defender);
    if (!entry || !opponent) return links;
    for (const hit of contacts.slice(1)) {
      const next = sides(hit);
      if (first.attacker === next.attacker || first.defender === next.defender) continue;
      const together = initial?.get(next.attacker);
      const current = positionsAt.get(hit.tick);
      const follow = current?.get(next.attacker);
      const successor = current?.get(next.defender);
      if (together && follow && successor) {
        links.set(hit.id, nearby(entry,together) && nearby(entry,follow) && nearby(opponent,successor));
      }
    }
    return links;
  }
  return { sample, finish };
}

function zoneAt(p: Point, anchors: Anchor[]) {
  let zone: string | null = null;
  for (const {site,point} of anchors) {
    if (!nearby(p,point)) continue;
    if (zone !== null && zone !== site) return null;
    zone = site;
  }
  return zone;
}

function clusterDistance(point: Point, peers: Point[]) {
  // At least three mutually close teammates. Two competing groups are ambiguous.
  const core = peers.filter(a => peers.some(b => b !== a && distance(a,b) <= near
    && peers.some(c => c !== a && c !== b && distance(a,c) <= near && distance(b,c) <= near)));
  if (!core.length || core.some(a => core.some(b => distance(a,b) > near))) return null;
  return Math.min(...core.map(other => distance(point, other)));
}

export function spatialObserver(round: MatchRound, space: ReturnType<typeof prepareRoleSpace>, team: string, rate: number, maxTicks: number) {
  const { contact, plant, losses } = space.triggers.get(round.id) ?? {};
  const cues = [contact, plant, ...losses?.get(team) ?? []]
    .filter((tick): tick is number => tick !== undefined).sort((a,b) => b - a);
  const data = {
    roundId: round.id, triggered: cues.length > 0, rotatable: new Set(space.anchors.map(a => a.site)).size >= 2, zoneTime: 0, dwell: 0, prePlant: 0, holds: new Map<string, number>(),
    first: null as { site: string; tick: number } | null, rank: null as number | null,
    rotations: 0, response: null as number | null, grouped: 0, split: 0, detached: false, returns: 0,
    postPlant: null as number | null, postContact: null as number | null, gap: false,
  };
  let previous: { tick: number; point: Point; zone: string | null; group: number | null } | undefined;
  let lastZone: { site: string; tick: number } | undefined;
  let apart = 0;
  let returning = false;
  function reset() {
    previous = undefined;
    lastZone = undefined;
    apart = 0;
    returning = false;
  }
  function sample(tick: number, point: Point | null, peers: Point[] | null) {
    if (tick > (round.winnerDecidedTick ?? round.endTick)) return;
    if (!point || (previous && tick - previous.tick > maxTicks)) {
      data.gap = true;
      reset();
      if (!point) return;
    }
    const zone = zoneAt(point, space.anchors);
    const group = peers ? clusterDistance(point, peers) : null;
    if (!previous && round.freezeEndTick !== null && tick - round.freezeEndTick > maxTicks) data.gap = true;
    const before = previous;
    previous = { tick, point, zone, group };
    if (!before) return;
    const dt = (tick - before.tick) / rate;
    const step = distance(point,before.point);
    if (plant !== undefined && before.tick >= plant) data.postPlant = (data.postPlant ?? 0) + step;
    if (contact !== undefined && before.tick >= contact) data.postContact = (data.postContact ?? 0) + step;
    const early = plant === undefined || tick < plant;
    if (space.anchors.length) {
      data.zoneTime += dt;
      if (early) data.prePlant += dt;
      if (zone && zone === before.zone) {
        data.dwell += dt;
        if (early) data.holds.set(zone, (data.holds.get(zone) ?? 0) + dt);
        if (!data.first && !data.gap) data.first = { site: zone, tick: before.tick };
        if (lastZone && lastZone.site !== zone) {
          data.rotations++;
          const trigger = cues.find(t => t <= lastZone!.tick);
          if (trigger !== undefined) data.response ??= (before.tick - trigger) / rate;
        }
        lastZone = { site: zone, tick };
      }
    }
    if (!early || group === null || before.group === null) {
      apart = 0;
      returning = false;
      return;
    }
    data.grouped += dt;
    if (group >= separation && before.group >= separation) {
      data.split += dt;
      apart += dt;
      if (apart >= sustainedSeconds) data.detached = returning = true;
    } else apart = 0;
    if (returning && group <= near && before.group <= near && contact !== undefined && tick > contact) {
      data.returns++;
      returning = false;
    }
  }
  return { sample, data };
}

export type SpaceRow = ReturnType<typeof spatialObserver>['data'];

export function projectSpace(out: Measurements, c: ScopedEvidence, rows: SpaceRow[]) {
  const measured = (key: string, selected: SpaceRow[], value: number, denominator?: number, positive = selected) => {
    if (!selected.length) return;
    out.put(key, { numerator: value, ...(denominator ? { denominator, rawValue: 100 * value / denominator } : {}),
      status: c.missingSide || selected.length < c.measured.length || selected.some(r => r.gap) ? 'PARTIAL' : 'AVAILABLE',
      coverage: roundsCoverage(selected.map(r => r.roundId), c.counted ? c.measured.length : null),
      evidenceRoundIds: positive.map(r => r.roundId) });
  };
  const zoned = rows.filter(r => r.zoneTime > 0);
  const sum = (list: SpaceRow[], get: (r: SpaceRow) => number) => list.reduce((n,r) => n + get(r), 0);
  measured('position.site.dwell', zoned, sum(zoned,r => r.dwell), sum(zoned,r => r.zoneTime), zoned.filter(r => r.dwell > 0));
  const arrivals = rows.filter(r => r.rank !== null);
  const rank = median(arrivals.map(r => r.rank!));
  if (rank !== null) measured('position.site.arrival.rank', arrivals, rank);
  const ct = new Set(c.measured.filter(r => r.sideByTeamId[c.teamId] === 'CT').map(r => r.id));
  const holds = new Map<string, SpaceRow[]>();
  for (const row of zoned) if (ct.has(row.roundId) && !row.rotations && row.prePlant >= sustainedSeconds) {
    for (const [site, time] of row.holds) if (time > row.prePlant / 2 && time >= sustainedSeconds) {
      holds.set(site, [...holds.get(site) ?? [], row]);
    }
  }
  const recurring = [...holds.values()].sort((a,b) => b.length - a.length)[0];
  measured('role.hold', zoned.filter(r => ct.has(r.roundId) && r.prePlant >= sustainedSeconds),
    recurring?.length ?? 0, undefined, recurring ?? []);
  const rotations = zoned.filter(r => r.rotations > 0);
  measured('position.rotation.observed', zoned.filter(r => r.rotatable), sum(rotations,r => r.rotations), undefined, rotations);
  const responses = rows.filter(r => r.response !== null);
  const delay = median(responses.map(r => r.response!));
  if (delay !== null) measured('timing.first.rotation', responses, delay);
  const responding = responses.filter(r => ct.has(r.roundId));
  measured('role.rotation.response', zoned.filter(r => r.rotatable && ct.has(r.roundId) && r.triggered), responding.length, undefined, responding);
  const grouped = rows.filter(r => r.grouped > 0);
  measured('position.split.share', grouped, sum(grouped,r => r.split), sum(grouped,r => r.grouped), grouped.filter(r => r.split > 0));
  const t = new Set(c.measured.filter(r => r.sideByTeamId[c.teamId] === 'T').map(r => r.id));
  const detached = grouped.filter(r => t.has(r.roundId) && r.detached);
  measured('role.detached', grouped.filter(r => t.has(r.roundId)), detached.length, undefined, detached);
  const contacts = grouped.filter(r => r.postContact !== null);
  measured('position.late.rejoin', contacts, sum(contacts,r => r.returns), undefined, contacts.filter(r => r.returns > 0));
  for (const key of ['postPlant','postContact'] as const) {
    const moved = rows.filter(r => r[key] !== null);
    measured(key === 'postPlant' ? 'role.postplant.move' : 'role.contact.move', moved, sum(moved,r => r[key]!));
  }
}
