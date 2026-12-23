import { eventHistoryComplete, type MatchEvent } from '@who-ruined/contracts';
import { firstOrderedEvent, order, relation, type ScopedEvidence } from './context.js';
import { median, opportunities, type Measurements } from './measurements.js';
import { styleWeaponClass } from './registry.js';

function firearm(event: MatchEvent) {
  const weapon = styleWeaponClass(event.attrs.weapon);
  return weapon !== null && !['knife', 'grenade', 'taser'].includes(weapon);
}

export function isGunContact(event: MatchEvent, teams: ReadonlyMap<string, string>) {
  return event.kind === 'PLAYER_HURT' && firearm(event)
    && relation(teams, event.actorId, event.targetId) === 'ENEMY';
}

export const contactWindowSeconds = 5;
const utilityKinds = new Set(['FLASH_DETONATE','SMOKE_DETONATE','INFERNO_START','HE_DETONATE']);

function pair(event: MatchEvent, c: ScopedEvidence) {
  return c.teams.get(event.actorId!) === c.teamId
    ? { ally: event.actorId!, enemy: event.targetId! } : { ally: event.targetId!, enemy: event.actorId! };
}

// Count rounds, not bursts, pellets, or repeated attempts.
export function projectRoleEvents(out: Measurements, c: ScopedEvidence, first: ReadonlyMap<string, MatchEvent>,
  entryLinks: ReadonlyMap<string, boolean>) {
  if (!c.counted) return;
  const rate = c.match.tickRate;
  const unknownEntry = new Set<string>();
  const support: { delay: number; events: MatchEvent[] }[] = [];
  const evidence = new Map<string, MatchEvent[][]>();
  function record(id: string, ...actions: MatchEvent[]) {
    const rows = evidence.get(id) ?? [];
    rows.push(actions);
    evidence.set(id, rows);
  }
  for (const round of c.measured) {
    const events = [...c.liveByRound.get(round.id) ?? []].sort(order);
    const own = events.filter(e => e.actorId === c.playerId);
    const shots = own.filter(e => e.kind === 'WEAPON_FIRE' && firearm(e));
    for (const weapon of ['awp','rifle']) {
      const shot = shots.find(e => styleWeaponClass(e.attrs.weapon) === weapon);
      if (shot) record('role.shots.' + weapon, shot);
    }
    const attack = round.sideByTeamId[c.teamId] === 'T';
    if (attack) {
      const attempt = own.find(e => e.kind === 'BOMB_BEGIN_PLANT' || e.kind === 'BOMB_PLANTED');
      if (attempt) {
        record('role.plant.attempt', attempt);
        const transfers = events.filter(e => e.tick <= attempt.tick && ['BOMB_PICKUP','BOMB_DROPPED'].includes(e.kind));
        const last = transfers.at(-1);
        if (last?.kind === 'BOMB_PICKUP' && last.actorId === c.playerId && last.tick < attempt.tick
          && transfers.at(-2)?.tick !== last.tick) record('role.carrier', last, attempt);
      }
    }
    if (!rate) continue;
    const contacts = events.filter(e => isGunContact(e, c.teams));
    const opening = first.get(round.id);
    if (opening) {
      const { ally, enemy } = pair(opening, c);
      const kill = events.find(e => e.kind === 'PLAYER_DEATH' && e.actorId === ally
        && e.targetId === enemy && e.tick >= opening.tick);
      const reply = (e: MatchEvent) => {
        if (!kill) return false;
        const teammate = pair(e,c).ally;
        const fired = events.some(shot => shot.kind === 'WEAPON_FIRE' && firearm(shot)
          && shot.actorId === teammate && shot.tick > kill.tick && shot.tick <= e.tick);
        if (!fired) return false;
        const linked = entryLinks.get(e.id);
        if (linked === undefined && (ally === c.playerId || teammate === c.playerId)) unknownEntry.add(round.id);
        return linked === true;
      };
      const follow = firstOrderedEvent(contacts.filter(e => e.tick > opening.tick && e.tick <= opening.tick + contactWindowSeconds * rate
        && pair(e,c).ally !== ally && (pair(e,c).enemy === enemy || reply(e))));
      if (attack && follow) {
        const chain = kill && pair(follow,c).enemy !== enemy ? [opening, kill, follow] : [opening, follow];
        if (ally === c.playerId) record('role.entry', ...chain);
        if (pair(follow,c).ally === c.playerId) record('role.second', ...chain);
      }
      const shot = shots.find(e => e.tick > opening.tick && e.tick <= opening.tick + contactWindowSeconds * rate);
      if (ally !== c.playerId && shot && follow && shot.tick <= follow.tick) record('role.fire.follow', opening, shot);
    }
    const allied = contacts.filter(e => pair(e,c).ally !== c.playerId);
    const blind = own.find(e => e.kind === 'PLAYER_BLIND' && c.related(e) === 'ENEMY'
      && typeof e.attrs.blindDuration === 'number' && e.attrs.blindDuration > 0
      && allied.some(hit => pair(hit,c).enemy === e.targetId && hit.tick > e.tick
        && hit.tick < e.tick + Number(e.attrs.blindDuration) * rate));
    const covered = blind && allied.find(e => pair(e,c).enemy === blind.targetId && e.tick > blind.tick);
    if (blind && covered) record('role.flash.cover', blind, covered);
    const allyContact = allied[0];
    if (!allyContact) continue;
    const action = own.find(e => utilityKinds.has(e.kind)
      && e.tick > allyContact.tick && e.tick <= allyContact.tick + contactWindowSeconds * rate);
    // A linked flash or a sequence of distinct utility types around a teammate's contact.
    const setup = action && own.find(e => utilityKinds.has(e.kind)
      && e.kind !== action.kind && e.tick < allyContact.tick && e.tick >= allyContact.tick - contactWindowSeconds * rate);
    if (blind && covered) record('role.support', blind, covered);
    else if (setup && action) record('role.support', setup, allyContact, action);
    if (action) support.push({ delay: (action.tick - allyContact.tick) / rate, events: [allyContact, action] });
  }
  const channels: Record<string,string[]> = {
    'role.entry': ['PLAYER_HURT'], 'role.second': ['PLAYER_HURT'],
    'role.carrier': ['BOMB_PICKUP','BOMB_DROPPED','BOMB_BEGIN_PLANT'],
    'role.plant.attempt': ['BOMB_BEGIN_PLANT','BOMB_PLANTED'],
    'role.shots.awp': ['WEAPON_FIRE'], 'role.shots.rifle': ['WEAPON_FIRE'],
    'role.fire.follow': ['WEAPON_FIRE','PLAYER_HURT'],
    'role.flash.cover': ['PLAYER_BLIND','PLAYER_HURT'],
    'role.support': ['PLAYER_BLIND','PLAYER_HURT','SMOKE_DETONATE','FLASH_DETONATE','HE_DETONATE','INFERNO_START'],
  };
  for (const [id, kinds] of Object.entries(channels)) {
    const rows = evidence.get(id) ?? [];
    const attacking = ['role.entry','role.second','role.plant.attempt','role.carrier'].includes(id);
    const applicable = c.measured.filter(r => !attacking || r.sideByTeamId[c.teamId] === 'T');
    const positive = new Set(rows.map(row => row[0]!.roundId));
    const needsLink = ['role.entry','role.second','role.fire.follow'].includes(id);
    const known = applicable.filter(r => positive.has(r.id) || !(needsLink && unknownEntry.has(r.id))
      && (c.match.tickRate || !kinds.includes('PLAYER_HURT'))
      && kinds.every(kind => eventHistoryComplete(r, kind)) && (c.liveByRound.get(r.id) ?? []).some(e => kinds.includes(e.kind))
      && !(c.liveByRound.get(r.id) ?? []).some(e => kinds.includes(e.kind)
        && (!e.actorId || !c.teams.has(e.actorId) || (e.kind === 'PLAYER_HURT' && c.related(e) === 'UNKNOWN')
          || e.kind === 'WEAPON_FIRE' && !styleWeaponClass(e.attrs.weapon))));
    if (!known.length) continue;
    out.put(id, { numerator: rows.length, events: rows.flat(), coverage: {
      unit: 'ROUNDS', observed: known.length, expected: applicable.length, roundIds: known.map(r => r.id),
    }, status: known.length < applicable.length || c.missingSide ? 'PARTIAL' : 'AVAILABLE' });
  }
  const delay = median(support.map(s => s.delay));
  if (delay !== null) out.put('timing.first.support', { numerator: delay, events: support.flatMap(s => s.events),
    source: 'NORMALIZED_EVENTS', coverage: opportunities(support.length, c.measured.length),
    status: support.length < c.measured.length || c.missingSide ? 'PARTIAL' : 'AVAILABLE' });
}
