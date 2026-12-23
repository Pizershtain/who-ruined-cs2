import {
  profileRoleSides, profileStyleRevision, profileTraits, type PlayerStyleMeasurement, type MatchStatistics, type PlayerRoleId, type PlayerStyleReport, type PlayerStyleScope,
  type ProfilePlayerMatch, type ProfileStyleSample, type ProfileStyleSource,
} from '@who-ruined/contracts';
import { applicableRole, classifyRoles, roleInputs, rolePatterns, weaponCandidate } from './roles.js';

// Frozen inputs to profile-style-source@1. A formula change needs a separate cohort.
const secondVersion = new Set(['role.entry','role.second','role.fire.follow','open.contact.participation',
  'weapon.freeze.share.awp','weapon.freeze.share.rifle']);

// A count of opportunities (seconds, samples, delays) is not a set of rounds.
// It may certify a complete weapon-time share but cannot establish a round join.
function completeRounds(metric: PlayerStyleMeasurement | undefined, expected: number) {
  if (!metric || metric.availability !== 'AVAILABLE') return null;
  const { unit, observed, expected: total, roundIds } = metric.coverage;
  if (unit !== 'ROUNDS' || !roundIds || observed !== total || observed === null || observed < expected) return null;
  return new Set(roundIds);
}

export function profileStyleSample(
  player: PlayerStyleReport['players'][number], scope: PlayerStyleScope,
  sides?: { T: number | null; CT: number | null },
): ProfileStyleSample {
  const sample: ProfileStyleSample = { roles: {}, traits: {} };
  const played = player.exposure.verifiedRounds;
  if (!played || player.roles && player.roles.version !== 'player-roles@1') return sample;
  const { values } = roleInputs(player, scope);
  for (const [id, row] of values) {
    if (row.formulaVersion !== (secondVersion.has(id) ? '2' : '1')) values.delete(id);
  }
  for (const id of profileTraits) {
    const row = values.get(id);
    if (!row?.denominator || row.numerator === null || row.numerator < 0 || row.numerator > row.denominator) continue;
    sample.traits[id] = { numerator: row.numerator, denominator: row.denominator, partial: row.availability === 'PARTIAL' };
  }

  const result = player.roles ?? classifyRoles(player, scope);
  if (result.availability === 'INSUFFICIENT_DATA') return sample;
  const assignments = result.primary ? [result.primary, ...result.additional] : [];
  function record(role: PlayerRoleId, main: string, supporting: readonly string[], weapon?: string) {
    if (!applicableRole(role, scope) || !played) return;
    const metric = values.get(main);
    if (!metric || metric.coverage.unit !== 'ROUNDS') return;
    const side = profileRoleSides[role];
    const expected = (side && sides?.[side]) ?? played;
    const observed = metric.coverage.observed;
    if (!observed || observed < 2 || observed > expected || expected > played) return;
    const assigned = assignments.find(a => a.role === role);
    if (assigned) {
      // Preserve direct positive episodes even when the remaining rounds are incomplete.
      if (assigned.observedRounds !== observed || assigned.signals.some(s => values.get(s.metricId)?.formulaVersion !== s.formulaVersion)) return;
      sample.roles[role] = { episodes: assigned.rounds.length, observed, expected };
      return;
    }

    const anchor = completeRounds(metric, expected);
    if (!anchor || observed !== expected) return;
    const coversAnchor = (id: string) => {
      const covered = completeRounds(values.get(id), expected);
      return covered && [...anchor].every(round => covered.has(round));
    };
    if (!supporting.some(coversAnchor)) return;
    if (weapon) {
      const shareId = 'weapon.active.share.' + weapon;
      const share = values.get(shareId);
      if (!share || share.availability !== 'AVAILABLE' || !share.coverage.observed
        || share.coverage.observed !== share.coverage.expected
        || (share.coverage.unit === 'ROUNDS' && !coversAnchor(shareId))) return;
      // Either firing or freeze equipment can still qualify a majority user.
      if (weaponCandidate(metric, share) && !supporting.every(coversAnchor)) return;
    } else if (metric.numerator && !supporting.every(coversAnchor)) {
      // A missing alternative could still corroborate the observed action.
      return;
    }
    sample.roles[role] = { episodes: 0, observed, expected };
  }

  for (const [role, main, ...supporting] of rolePatterns) record(role, main, supporting);
  if (scope !== 'MATCH') {
    const flex = assignments.find(a => a.role === 'Flex');
    if (flex && flex.observedRounds === played
      && flex.signals.every(s => values.get(s.metricId)?.formulaVersion === s.formulaVersion)) {
      sample.roles.Flex = { episodes: flex.rounds.length, observed: flex.observedRounds, expected: played };
    } else if (!flex) {
      // Two known functions cannot rule out a different pair involving an unknown one.
      const tactical = rolePatterns.filter(([role]) => applicableRole(role, scope));
      const first = completeRounds(values.get(tactical[0]![1]), played);
      const closed = first && tactical.every(([role, main, ...supporting]) => {
        if (sample.roles[role]?.observed !== played) return false;
        return [main, ...supporting].every(id => {
          if (id !== main && !values.get(main)?.numerator) return true;
          const rounds = completeRounds(values.get(id), played);
          return rounds?.size === played && [...first].every(r => rounds.has(r));
        });
      });
      if (closed) sample.roles.Flex = { episodes: 0, observed: played, expected: played };
    }
  }
  for (const [role, weapon] of [['AWPer','awp'],['Rifler','rifle']] as const) {
    record(role, 'weapon.active.rounds.' + weapon, ['role.shots.' + weapon, 'weapon.freeze.share.' + weapon], weapon);
  }
  return sample;
}

export function withProfileStyle(players: ProfilePlayerMatch[], style: MatchStatistics['style']): ProfilePlayerMatch[] {
  return players.map(player => {
    const find = (scope: PlayerStyleScope) => style[scope].players.find(p =>
      p.playerId === player.playerId && p.teamId === player.teamId);
    const match = find('MATCH');
    const t = find('T');
    const ct = find('CT');
    const sides = { T: t?.exposure.verifiedRounds ?? null, CT: ct?.exposure.verifiedRounds ?? null };
    const empty = (): ProfileStyleSample => ({ roles: {}, traits: {} });
    const scopes = {
      MATCH: match ? profileStyleSample(match, 'MATCH', sides) : empty(),
      T: t ? profileStyleSample(t, 'T') : empty(),
      CT: ct ? profileStyleSample(ct, 'CT') : empty(),
    };
    // A negative MATCH observation must also exclude the role on every applicable side.
    for (const [role] of rolePatterns) {
      const side = profileRoleSides[role];
      if (!side || scopes.MATCH.roles[role]?.episodes) continue;
      const specific = scopes[side].roles[role];
      if (specific?.episodes === 0) scopes.MATCH.roles[role] = specific;
      else delete scopes.MATCH.roles[role];
    }
    const flex = [scopes.T.roles.Flex, scopes.CT.roles.Flex].flatMap(row => row ? [row] : []);
    const expected = match?.exposure.verifiedRounds;
    const episodes = flex.reduce((sum, row) => sum + row.episodes, 0);
    const observed = flex.reduce((sum, row) => sum + row.observed, 0);
    if (expected && observed <= expected && (episodes > 0 || observed === expected)) {
      scopes.MATCH.roles.Flex = { episodes, observed, expected };
    }
    const styleSource: ProfileStyleSource = { version: 'profile-style-source@1', projectionRevision: profileStyleRevision,
      classifier: 'player-roles@1', scopes };
    return { ...player, styleSource };
  });
}
