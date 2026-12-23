import type { MatchEvent } from '@who-ruined/contracts';
import type { PreparedMatchStatistics } from '@who-ruined/features';
import { mergedBlindSeconds, type UtilityEvidenceContract } from '../h3/utility-evidence.js';
import { byRound, firstOrderedEvent, numeric, order, sum, type ScopedEvidence } from './context.js';
import { median, opportunities, type Measurements } from './measurements.js';
import { isGunContact, projectRoleEvents } from './role-events.js';
import { styleWeaponClass, weaponClasses } from './registry.js';

export function projectDamage(
  out: Measurements, c: ScopedEvidence, prepared: PreparedMatchStatistics, played?: ReadonlySet<string>,
) {
  const playedRounds = played ? c.valid.filter(round => played.has(round.id)) : c.measured;
  const playedIds = new Set(playedRounds.map(round => round.id));
  const observedHits: { event: MatchEvent; relation: ReturnType<typeof c.related>; hp: number | null }[] = [];
  const invalidDamageRounds = new Set(c.match.events.filter(event => event.kind === 'PLAYER_HURT'
    && playedIds.has(event.roundId) && c.doubtful(event)).map(event => event.roundId));
  const damage = prepared.damage(c.playerId, playedIds, (event, relation, hp) => {
    if (!c.doubtful(event)) observedHits.push({ event, relation, hp });
  });
  const hits = observedHits.filter(hit => c.measuredIds.has(hit.event.roundId));
  const hurts = c.live.filter(event => event.kind === 'PLAYER_HURT');
  const observed = c.withObserved('PLAYER_HURT', () => false);
  const known = hurts.filter(event => event.actorId === c.playerId && ['ENEMY','FRIENDLY'].includes(c.related(event)));
  const uncertain = hits.filter(hit => hit.relation === 'UNKNOWN' || hit.hp === null && hit.relation !== 'SELF');
  const canAffect = (event: MatchEvent, relation: string) => {
    const victimTeam = event.targetId === null ? undefined : c.teams.get(event.targetId);
    return victimTeam === undefined || (relation === 'FRIENDLY') === (victimTeam === c.teamId);
  };
  const enemy = hits.filter(hit => hit.relation === 'ENEMY' && hit.hp !== null);
  const complete = new Set(damage.filter(row => row.complete).map(row => row.roundId));
  const completeRounds = c.measured.filter(round => complete.has(round.id) && !invalidDamageRounds.has(round.id));
  const enemyCoverage = c.coverage(completeRounds);
  const partial = c.incomplete(completeRounds);
  out.sum('damage.enemy.verified', sum(enemy.map(hit => hit.hp!)), enemy.map(hit => hit.event), enemyCoverage, partial);
  if (c.counted) {
    const adrHits = observedHits.filter(hit => hit.relation === 'ENEMY' && hit.hp !== null);
    const completePlayed = playedRounds.filter(round => complete.has(round.id) && !invalidDamageRounds.has(round.id));
    const adr = c.requestedCoverage(completePlayed);
    const names = played && c.scope === 'MATCH' ? ['adr.verified', 'adr.m2'] : ['adr.verified'];
    for (const id of names) {
      if (completePlayed.length || adrHits.length) {
        out.rate(id, sum(adrHits.map(hit => hit.hp!)), playedRounds.length, 1, adr.coverage,
          adrHits.map(hit => hit.event), adr.partial);
      } else {
        out.unavailable(id, 'SOURCE_MISSING', adr.coverage);
      }
    }
  }

  const observedChannels = [
    ...weaponClasses.map(weapon => ({ id: 'combat.weapon.hp.' + weapon, relation: 'ENEMY',
      belongs: (event: MatchEvent) => styleWeaponClass(event.attrs.weapon) === weapon,
      attributed: (event: MatchEvent) => styleWeaponClass(event.attrs.weapon) !== null })),
    ...(['he', 'fire'] as const).flatMap(type => (['enemy', 'team'] as const).map(relation => ({
      id: 'utility.damage.' + type + '.' + relation + '.verified', relation: relation === 'enemy' ? 'ENEMY' : 'FRIENDLY',
      belongs: (event: MatchEvent) => event.attrs.weapon === (type === 'he' ? 'hegrenade' : 'inferno'),
      attributed: (event: MatchEvent) => typeof event.attrs.weapon === 'string',
    }))),
  ];
  for (const channel of observedChannels) {
    const confirmed = hits.filter(hit => hit.relation === channel.relation && channel.belongs(hit.event) && hit.hp !== null);
    const isIncomplete = (event: MatchEvent) => !channel.attributed(event) || channel.belongs(event);
    const unavailableRounds = new Set([
      ...uncertain.filter(hit => (hit.relation === channel.relation || hit.relation === 'UNKNOWN' && canAffect(hit.event, channel.relation))
        && isIncomplete(hit.event)).map(hit => hit.event.roundId),
      ...known.filter(event => c.related(event) === channel.relation && !channel.attributed(event)).map(event => event.roundId),
    ]);
    const channelRounds = observed.filter(round => !unavailableRounds.has(round.id));
    out.sum(channel.id, sum(confirmed.map(hit => hit.hp!)), confirmed.map(hit => hit.event),
      c.coverage(channelRounds), c.incomplete(channelRounds));
  }
  return { enemy, completeRounds };
}

export function projectUtility(out: Measurements, c: ScopedEvidence, entryLinks: ReadonlyMap<string, boolean>): void {
  const byId = new Map(c.measured.map(round => [round.id, round]));
  const firstContact = new Map<string, MatchEvent>();
  const ambiguousContacts = new Set<string>();
  const possibleContacts = c.live.filter(event => event.kind === 'PLAYER_HURT').sort(order);
  for (const [roundId, events] of byRound(possibleContacts)) {
    const valid = events.filter(event => isGunContact(event, c.teams));
    const first = firstOrderedEvent(valid);
    if (first) firstContact.set(roundId, first);
    else if (valid.length) ambiguousContacts.add(roundId);
  }
  projectRoleEvents(out, c, firstContact, entryLinks);
  const contacts = [...firstContact.values()];
  const ownContacts = contacts.filter(event => [event.actorId, event.targetId].includes(c.playerId));
  const closedContact = c.withObserved('PLAYER_HURT', event => c.related(event) === 'UNKNOWN'
    || c.related(event) === 'ENEMY' && styleWeaponClass(event.attrs.weapon) === null)
    .filter(round => !ambiguousContacts.has(round.id));
  const contactCoverage = c.coverage(closedContact);
  if (c.counted && (contacts.length || closedContact.length)) out.rate('open.contact.participation', ownContacts.length, c.measured.length, 100,
    contactCoverage, ownContacts, c.incomplete(closedContact));
  const tickRate = c.match.tickRate;
  const timedContacts = tickRate === null ? [] : ownContacts.flatMap(event => {
    const start = byId.get(event.roundId)?.freezeEndTick;
    return start == null || start > event.tick ? [] : [{ event, seconds: (event.tick - start) / tickRate }];
  });
  const latency = median(timedContacts.map(item => item.seconds));
  if (latency !== null) out.put('open.contact.latency', { numerator: latency,
    coverage: opportunities(timedContacts.length, ownContacts.length), events: timedContacts.map(item => item.event),
    status: c.incomplete(closedContact) || timedContacts.length < ownContacts.length ? 'PARTIAL' : 'AVAILABLE' });

  const kinds = { flash: 'FLASH_DETONATE', he: 'HE_DETONATE', fire: 'INFERNO_START', smoke: 'SMOKE_DETONATE' };
  const relevantKinds = new Set<string>(Object.values(kinds));
  const allUses = c.live.filter(event => relevantKinds.has(event.kind) && event.actorId === c.playerId);
  const usageByKind = Object.entries(kinds).map(([type, kind]) => ({
    type, kind, observed: c.withObserved(kind, event => !event.actorId || !c.teams.has(event.actorId)),
  }));
  const partialShare = usageByKind.some(({ observed }) => c.incomplete(observed));
  for (const { type, kind, observed } of usageByKind) {
    const uses = allUses.filter(event => event.kind === kind);
    const countScope = c.coverage(observed);
    const partial = c.incomplete(observed);
    out.sum('utility.use.' + type + '.m2', uses.length, uses, countScope, partial);
    if (c.counted && (uses.length || observed.length)) out.rate('utility.use.rate.' + type, uses.length, c.measured.length, 1, countScope, uses, partial);
    out.rate('utility.type.share.' + type, uses.length, allUses.length, 100, opportunities(allUses.length, allUses.length),
      uses, partialShare);
    const paired = uses.filter(event => firstContact.has(event.roundId) && event.tick !== firstContact.get(event.roundId)?.tick);
    const early = paired.filter(event => event.tick < firstContact.get(event.roundId)!.tick);
    out.rate('utility.opening.use.' + type, early.length, paired.length, 100, opportunities(paired.length, uses.length),
      [...early, ...early.map(event => firstContact.get(event.roundId)!)], partial || paired.length !== uses.length);
  }

  const blinds = c.live.filter(event => event.kind === 'PLAYER_BLIND' && event.actorId === c.playerId);
  const relationRows = c.withObserved('PLAYER_BLIND', event => !event.actorId || !c.teams.has(event.actorId)
    || event.actorId === c.playerId && c.related(event) === 'UNKNOWN');
  const relationCoverage = c.coverage(relationRows);
  for (const [label, relation] of [['enemy','ENEMY'], ['team','FRIENDLY'], ['self','SELF']] as const) {
    const attributed = blinds.filter(event => c.related(event) === relation);
    if (label !== 'self') out.sum('utility.blind.count.' + label + '.m2', attributed.length, attributed, relationCoverage, c.incomplete(relationRows));
    const timed = attributed.filter(event => numeric(event.attrs.blindDuration) !== null);
    const missingDurations = new Set(attributed.filter(event => numeric(event.attrs.blindDuration) === null).map(event => event.roundId));
    const timeRounds = relationRows.filter(round => !missingDurations.has(round.id));
    const covered = c.coverage(timeRounds);
    const durationId = label === 'self' ? 'utility.flash.self.seconds' : 'utility.blind.seconds.' + label + '.m2';
    if (timed.length || !attributed.length) out.sum(durationId, sum(timed.map(event => numeric(event.attrs.blindDuration)!)),
      timed, covered, c.incomplete(timeRounds));
    if (label !== 'enemy' || c.match.tickRate === null) continue;
    const rate = c.match.tickRate;
    const clips = new Map<string, { eventId: string; targetId: string; tick: number; duration: number }[]>();
    const evidence = timed.filter(event => {
      const round = byId.get(event.roundId);
      if (!event.targetId || !round || round.freezeEndTick === null || event.tick < round.freezeEndTick || event.tick > round.endTick) return false;
      const rows = clips.get(round.id) ?? [];
      rows.push({ eventId: event.id, targetId: event.targetId, tick: event.tick,
        duration: Math.min((round.endTick - event.tick) / rate, numeric(event.attrs.blindDuration)!) });
      clips.set(round.id, rows);
      return true;
    });
    const unknownClips = new Set(timed.filter(event => !evidence.includes(event)).map(event => event.roundId));
    const unionRounds = timeRounds.filter(round => round.freezeEndTick !== null && !unknownClips.has(round.id));
    if (evidence.length || !attributed.length) out.sum('utility.flash.enemy.union.seconds', sum([...clips.values()].map(rows => mergedBlindSeconds(rows, rate))),
      evidence, c.coverage(unionRounds), c.incomplete(unionRounds));
  }
}

export type DamageEvidence = ReturnType<typeof projectDamage>;

export function projectLinkedFlash(out: Measurements, c: ScopedEvidence, evidence: UtilityEvidenceContract): void {
  const uses = evidence.uses.filter(use => use.playerId === c.playerId && use.utilityType === 'FLASH' && c.measuredIds.has(use.roundId));
  if (uses.length === 0) return;
  const useIds = new Set(uses.map(use => use.eventId));
  const rows = evidence.rounds.filter(row => row.playerId === c.playerId && row.utilityType === 'FLASH' && c.measuredIds.has(row.roundId));
  const known = new Set(rows.flatMap(row => row.linkedUsageEventIds).filter(id => useIds.has(id)));
  const coverage = opportunities(known.size, uses.length);
  if (known.size === 0) {
    out.unavailable('utility.effect.linked.rate.flash', 'INCOMPLETE_OBSERVATIONS', coverage);
    out.unavailable('utility.impact.peruse.flash', 'INCOMPLETE_OBSERVATIONS', coverage);
    return;
  }
  const useByEntity = new Map(uses.filter(use => known.has(use.eventId)).map(use => [`${use.roundId}:${use.entityId}`, use]));
  const effectIds = new Set(rows.flatMap(row => row.effectEventIds));
  const linkedBlinds = c.live.filter(event => event.kind === 'PLAYER_BLIND' && effectIds.has(event.id)
    && typeof event.attrs.entityId === 'number' && useByEntity.has(`${event.roundId}:${event.attrs.entityId}`)
    && numeric(event.attrs.blindDuration) !== null && event.targetId !== null);
  const events = [...c.live.filter(event => known.has(event.id)), ...linkedBlinds];
  const partial = known.size < uses.length || !c.counted || c.missingSide
    || evidence.diagnostics.unknownOwnerEventIds.some(id => c.live.some(event => event.id === id));
  out.rate('utility.effect.linked.rate.flash', known.size, uses.length, 100, coverage, events, partial);
  const tickRate = c.match.tickRate;
  if (tickRate !== null && linkedBlinds.length) {
    const seconds = sum([...byRound(linkedBlinds).values()].map(blinds => mergedBlindSeconds(blinds.map(event => ({
      eventId: event.id, targetId: event.targetId!, tick: event.tick, duration: numeric(event.attrs.blindDuration)!,
    })), tickRate)));
    out.rate('utility.impact.peruse.flash', seconds, uses.length, 1, coverage, events,
      partial || rows.some(row => row.effectLinkage === 'UNAVAILABLE' || row.effectLinkage === 'ROUND_LEVEL_ONLY'));
  }
}
