import {
  profileRoleSides, profileStyleRevision, profileTraits, type ProfilePlayerMatch, type PlayerStyleScope, playerRoleIdSchema, playerStyleScopeSchema, profileStyleWindows,
  type ProfileRoleSummary, type ProfileStyle, type ProfileStyleSample, type ProfileStyleSource,
} from '@who-ruined/contracts';
import { counters } from './measurement-aggregate.js';

type Sample = NonNullable<ProfileStyleSample['roles']['AWPer']>;
type Summary = ProfileStyle['windows']['ALL']['scopes']['MATCH'];
type Role = ProfileRoleSummary['role'];
const minimumMatches = 5;
const minimumRounds = 30;
const stableFrequency = 0.6;
const maxPeriod = 10;

function periodStrength(rows: Sample[]): number | null {
  if (rows.length < 3) return null;
  let episodes = 0;
  let observed = 0;
  for (const row of rows) {
    episodes += row.episodes;
    observed += row.observed;
  }
  return episodes / observed;
}

class RoleHistory {
  private matches = 0;
  private observedMatches = 0;
  private episodes = 0;
  private observed = 0;
  private expected = 0;
  private last: { index: number; strength: number } | undefined;
  private changes = 0;
  private pairs = 0;
  private readonly recent: { index: number; sample: Sample }[] = [];

  add(index: number, sample: Sample | undefined, expected: number) {
    this.expected += sample?.expected ?? expected;
    if (!sample) return;
    this.observedMatches++;
    if (sample.episodes) this.matches++;
    this.episodes += sample.episodes;
    this.observed += sample.observed;
    const strength = sample.episodes / sample.observed;
    if (this.last && this.last.index === index - 1) {
      this.changes += Math.abs(strength - this.last.strength);
      this.pairs++;
    }
    this.last = { index, strength };
    if (index < 2 * maxPeriod) this.recent.push({ index, sample });
  }

  sufficient(matches: number) {
    return this.observedMatches >= Math.max(minimumMatches, matches / 2) && this.observed >= minimumRounds
      && this.observed >= this.expected / 2;
  }

  describe(role: Role, period: number): ProfileRoleSummary | null {
    if (!this.matches) return null;
    const strengthIn = (start: number) => periodStrength(this.recent
      .filter(r => r.index >= start && r.index < start + period).map(r => r.sample));
    const current = strengthIn(0);
    const previous = strengthIn(period);
    return {
      role, matches: this.matches, observedMatches: this.observedMatches,
      episodes: this.episodes, observedRounds: this.observed, expectedRounds: this.expected,
      frequency: this.matches / this.observedMatches, strength: this.episodes / this.observed,
      stability: this.pairs >= 3 ? 1 - this.changes / this.pairs : null,
      change: current !== null && previous !== null ? current - previous : null,
    };
  }
}

function priority(row: ProfileRoleSummary) {
  return row.strength * row.frequency * (row.observedRounds / row.expectedRounds);
}

type Exposure = Record<PlayerStyleScope, number | null> & { bombApplicable: boolean };

function exposure(player?: ProfilePlayerMatch): Exposure {
  const match = player?.measurements.verifiedRounds;
  function side(id: 'T' | 'CT') {
    const rounds = player?.sides?.[id].rounds;
    return !rounds ? null : rounds.status === 'NOT_APPLICABLE' ? 0 : rounds.numerator ?? rounds.expectedRounds;
  }
  return { MATCH: match?.status === 'NOT_APPLICABLE' ? 0 : match?.numerator ?? match?.expectedRounds ?? null, T: side('T'), CT: side('CT'),
    bombApplicable: player?.measurements.bombPlants.status !== 'NOT_APPLICABLE' };
}

class StyleScope {
  private readonly roles = new Map<Role, RoleHistory>();
  private readonly traits = counters(profileTraits);

  add(index: number, source: ProfileStyleSample | undefined, scope: PlayerStyleScope, rounds: Exposure) {
    for (const role of playerRoleIdSchema.options) {
      if (!rounds.bombApplicable && (role === 'Bomb Carrier' || role === 'Anchor' || role === 'Rotator')) continue;
      const side = profileRoleSides[role];
      if (scope !== 'MATCH' && side && scope !== side) continue;
      const row = source?.roles[role];
      const expected = rounds[side ?? scope] ?? 0;
      if (!row && !expected) continue;
      const history = this.roles.get(role) ?? new RoleHistory();
      history.add(index, row, expected);
      this.roles.set(role, history);
    }
    for (const metric of profileTraits) {
      const value = source?.traits[metric];
      if (!value) continue;
      this.traits[metric].add({
        numerator: value.numerator, denominator: value.denominator,
        expectedRounds: 0, observedRounds: null, status: value.partial ? 'PARTIAL' : 'AVAILABLE',
      }, true);
    }
  }

  build(matches: number, period: number): Summary {
    const stable: ProfileRoleSummary[] = [];
    const situational: ProfileRoleSummary[] = [];
    let assessed = false;
    for (const [role, history] of this.roles) {
      if (!history.sufficient(matches)) continue;
      assessed = true;
      const row = history.describe(role, period);
      if (row) (row.frequency >= stableFrequency ? stable : situational).push(row);
    }
    const compare = (a: ProfileRoleSummary, b: ProfileRoleSummary) =>
      priority(b) - priority(a) || b.episodes - a.episodes || (a.role < b.role ? -1 : a.role === b.role ? 0 : 1);
    stable.sort(compare);
    situational.sort(compare);
    const traits: Summary['traits'] = {};
    for (const key of profileTraits) {
      const row = this.traits[key].summary(matches, true, 100);
      if (row.value !== null) traits[key] = {
        percent: row.value, observedMatches: row.observedMatches,
        partial: row.status === 'PARTIAL' || row.observedMatches < matches,
      };
    }
    return {
      availability: stable.length ? 'STABLE' : situational.length ? 'SITUATIONAL' : assessed ? 'NO_PATTERN' : 'INSUFFICIENT_DATA',
      primary: stable[0] ?? null, additional: stable.slice(1), situational, traits,
    };
  }
}

function windowScopes() {
  return { MATCH: new StyleScope(), T: new StyleScope(), CT: new StyleScope() };
}

// The store streams one representative per SHA, newest first. Even a match
// without style occupies its real place in the latest 10 and 20.
export class ProfileStyleBuilder {
  private readonly windows = { ALL: windowScopes(), '10': windowScopes(), '20': windowScopes() };
  private readonly uploads = { ALL: 0, '10': 0, '20': 0 };
  private count = 0;
  private hasSource = false;

  add(source: ProfileStyleSource | undefined, player?: ProfilePlayerMatch, playedAt?: string | null): void {
    const index = this.count++;
    const compatible = source?.version === 'profile-style-source@1' && source.classifier === 'player-roles@1'
      && source.projectionRevision === profileStyleRevision ? source : undefined;
    this.hasSource ||= !!compatible;
    const rounds = exposure(player);
    for (const window of profileStyleWindows) {
      if (window !== 'ALL' && index >= Number(window)) continue;
      if (!playedAt) this.uploads[window]++;
      for (const scope of playerStyleScopeSchema.options) {
        this.windows[window][scope].add(index, compatible?.scopes[scope], scope, rounds);
      }
    }
  }

  build(): ProfileStyle | undefined {
    if (!this.hasSource) return undefined;
    const report = (key: typeof profileStyleWindows[number]): ProfileStyle['windows']['ALL'] => {
      const matches = key === 'ALL' ? this.count : Math.min(this.count, Number(key));
      const comparisonMatches = Math.min(maxPeriod, Math.floor(matches / 2));
      const { MATCH, T, CT } = this.windows[key];
      const ordering = !this.uploads[key] ? 'PLAYED' : this.uploads[key] === matches ? 'UPLOADED' : 'MIXED';
      return { matches, comparisonMatches, ordering, scopes: {
        MATCH: MATCH.build(matches, comparisonMatches), T: T.build(matches, comparisonMatches),
        CT: CT.build(matches, comparisonMatches),
      } };
    };
    return { version: 'profile-style@1', source: 'profile-style-source@1',
      windows: { ALL: report('ALL'), '10': report('10'), '20': report('20') } };
  }
}
