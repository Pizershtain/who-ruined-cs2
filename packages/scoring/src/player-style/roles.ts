import { profileRoleSides } from '@who-ruined/contracts';
import type { PlayerRoleId, PlayerRoles, PlayerStyleMeasurement, PlayerStyleReport, PlayerStyleScope } from '@who-ruined/contracts';
import { legacyRoleRounds } from './measurements.js';
import { playerStyleRegistry } from './registry.js';

type Player = PlayerStyleReport['players'][number];
type Assignment = NonNullable<PlayerRoles['primary']>;
export const rolePatterns = [
  ['Entry Fragger', 'role.entry', 'open.contact.participation'],
  ['Second Entry', 'role.second', 'role.fire.follow'],
  ['Support', 'role.support', 'role.flash.cover', 'timing.first.support'],
  ['Bomb Carrier', 'role.carrier', 'role.plant.attempt'],
  ['Lurker', 'role.detached', 'position.late.rejoin'],
  ['Anchor', 'role.hold', 'position.site.dwell'],
  ['Rotator', 'role.rotation.response', 'position.rotation.observed'],
] as const;
export const roleRoundMetrics = new Set<string>([
  ...rolePatterns.flatMap(([, ...ids]) => ids),
  'weapon.active.rounds.awp', 'weapon.active.rounds.rifle', 'role.shots.awp', 'role.shots.rifle',
]);
const eligible = new Map(playerStyleRegistry.filter(m => m.role && m.implemented).map(m => [m.id, m]));
const weaponRoles = new Set<PlayerRoleId>(['AWPer','Rifler']);
export function applicableRole(role: PlayerRoleId, scope: PlayerStyleScope) {
  return scope === 'MATCH' || !profileRoleSides[role] || profileRoleSides[role] === scope;
}

export function weaponCandidate(active: PlayerStyleMeasurement, share: PlayerStyleMeasurement) {
  return share.rawValue! > 50 && active.rawValue! >= 2;
}

const byStrength = (a: Assignment, b: Assignment) => b.strength - a.strength || b.rounds.length - a.rounds.length
  || (a.role < b.role ? -1 : a.role === b.role ? 0 : 1);

export function roleInputs(player: Player, scope: PlayerStyleScope) {
  const roundsByMetric = player.roleRoundIds ?? legacyRoleRounds(player.measurements);
  const values = new Map<string, PlayerStyleMeasurement>();
  for (const row of player.measurements) {
    const def = eligible.get(row.metricId);
    if (!def || def.source !== row.source || !def.scopes.includes(scope) || def.unit !== row.unit || def.formulaVersion !== row.formulaVersion
      || row.rawValue === null || row.numerator === null || !['AVAILABLE','PARTIAL'].includes(row.availability)) continue;
    if (roleRoundMetrics.has(row.metricId) && row.numerator > 0 && !roundsByMetric[row.metricId]?.length) continue;
    values.set(row.metricId, row);
  }
  return { roundsByMetric, values };
}

// Positive evidence is counted once per round, irrespective of how many supporting
// measurements describe it. A match with no repeated pattern needs no best guess.
export function classifyRoles(player: Player, scope: PlayerStyleScope): PlayerRoles {
  const { roundsByMetric, values } = roleInputs(player, scope);
  const found: Assignment[] = [];
  let assessable = false;
  function assign(role: PlayerRoleId, rounds: string[], ids: string[], observed: number) {
    const unique = [...new Set(rounds)].sort();
    if (unique.length < 2 || observed < unique.length) return;
    const signals = [...new Set(ids)].map(id => {
      const { metricId, formulaVersion, rawValue, coverage } = values.get(id)!;
      return { metricId, formulaVersion, rawValue, coverage };
    });
    found.push({ role, strength: unique.length / observed, observedRounds: observed, rounds: unique, signals });
  }
  function pattern(role: PlayerRoleId, main: string, ...corroboration: string[]) {
    if (!applicableRole(role, scope)) return;
    const anchor = values.get(main);
    if (!anchor) return;
    const others = corroboration.filter(id => values.has(id));
    const observed = anchor.coverage.observed;
    if (!others.length || observed === null || observed < 2) return;
    assessable = true;
    if (!anchor.numerator) return;
    const rounds = new Set(roundsByMetric[main]);
    const matches = new Set<string>();
    const signals = others.filter(id => {
      const row = values.get(id)!;
      if (!row.numerator) return false;
      const linked = (roundsByMetric[id] ?? []).filter(r => rounds.has(r));
      for (const r of linked) matches.add(r);
      return linked.length > 0;
    });
    if (signals.length) assign(role, [...matches], [main, ...signals], observed);
  }
  for (const [role, main, ...supporting] of rolePatterns) pattern(role, main, ...supporting);

  for (const [role, weapon] of [['AWPer','awp'],['Rifler','rifle']] as const) {
    const share = values.get('weapon.active.share.' + weapon);
    const active = values.get('weapon.active.rounds.' + weapon);
    const freeze = values.get('weapon.freeze.share.' + weapon);
    const shots = values.get('role.shots.' + weapon);
    if (!active || !share || !active.coverage.observed || active.coverage.observed < 2 || (!shots && !freeze)) continue;
    assessable = true;
    // A majority of measured weapon time, corroborated by firing or repeated freeze equipment.
    if (!weaponCandidate(active, share)) continue;
    const ids = [active.metricId, share.metricId];
    const used = new Set(roundsByMetric[active.metricId]);
    const fired = shots && shots.numerator ? (roundsByMetric[shots.metricId] ?? []).filter(r => used.has(r)) : [];
    if (shots && fired.length >= 2) assign(role, fired, [...ids, shots.metricId], active.coverage.observed);
    else if (freeze && freeze.numerator! >= 2 && freeze.rawValue! > 50) {
      assign(role, [...used], [...ids, freeze.metricId], active.coverage.observed);
    }
  }

  const tactical = found.filter(row => !weaponRoles.has(row.role)).sort(byStrength);
  // Two independently recurring functions in different rounds. A single
  // combined manoeuvre and a weapon specialisation cannot create Flex.
  if (player.exposure.verifiedRounds) for (const [index, first] of tactical.entries()) {
    const next = tactical.slice(index + 1).find(row =>
      row.rounds.filter(r => !first.rounds.includes(r)).length >= 2 && first.rounds.filter(r => !row.rounds.includes(r)).length >= 2);
    if (!next) continue;
    assign('Flex', [...first.rounds,...next.rounds], [...first.signals,...next.signals].map(s => s.metricId),
      player.exposure.verifiedRounds);
    break;
  }
  found.sort((a,b) => Number(weaponRoles.has(a.role)) - Number(weaponRoles.has(b.role)) || byStrength(a,b));
  return { version: 'player-roles@1', zones: values.has('position.site.dwell') ? 'plant-neighborhoods@1' : null,
    availability: found.length ? 'AVAILABLE' : assessable ? 'NO_PATTERN' : 'INSUFFICIENT_DATA',
    primary: found[0] ?? null, additional: found.slice(1) };
}

const preferred: Record<PlayerRoleId, string[]> = {
  'Entry Fragger': ['open.contact.participation','open.duel.participation'],
  'Second Entry': ['trade.kills.canonical','trade.delay.canonical'],
  Support: ['utility.use.rate.flash','utility.use.rate.smoke','utility.opening.use.flash','utility.use.flash.m2','utility.use.smoke.m2'],
  'Bomb Carrier': ['objective.bomb.plant.m2'],
  Anchor: ['position.team.spacing'], Rotator: ['movement.distance.sampled'], Lurker: ['position.team.spacing'],
  Flex: [], AWPer: ['weapon.active.share.awp'], Rifler: ['weapon.active.share.rifle'],
};

export function rolePreferences(result: PlayerRoles): Set<string> {
  const roles = result.primary ? [result.primary, ...result.additional] : [];
  return new Set(roles.flatMap(row => preferred[row.role]));
}
