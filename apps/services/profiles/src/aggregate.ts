import {
  h3FamilySchema, multiKillBuckets, playerProfileSchema, playerRadarAxisIds, profileMetricIds, profileSideIds, radarNormalizationVersion,
  type ProfileMetricId, type PlayerRadarAxisId,
} from '@who-ruined/contracts';
import type { ProfileMatch } from './store.js';

import { Aggregate, counters } from './measurement-aggregate.js';
import { ProfileStyleBuilder } from './profile-style.js';

const ratios = new Set<ProfileMetricId>(['kd', 'adr', 'kast']);
type Specialization = NonNullable<ProfileMatch['player']['awards']['evp']>[number];
type Family = typeof h3FamilySchema.options[number];

export class ProfileAggregateBuilder {
  private readonly style = new ProfileStyleBuilder();
  private readonly measured = counters(profileMetricIds);
  private readonly sides = { T: counters(profileSideIds), CT: counters(profileSideIds) };
  private hasSides = false;
  private readonly axes = counters(playerRadarAxisIds);
  private readonly awards = counters(['mvp', 'whoRuined', 'evp']);
  private readonly specializations: Partial<Record<Specialization, number>> = {};
  private readonly policies = new Map<string, { policy: ProfileMatch['policy']; ratings: Aggregate; families: Record<Family, Aggregate> }>();
  private readonly winRate = new Aggregate();
  private readonly outcomes = { wins: 0, losses: 0, draws: 0, unknown: 0 };
  private matchCount = 0;
  private displayName: string | null = null;

  constructor(private readonly steamId: string) {}

  add(match: Pick<ProfileMatch, 'player' | 'policy'> & Partial<Pick<ProfileMatch, 'playedAt'>>): void {
    const { player, policy } = match;
    this.matchCount += 1;
    this.style.add(player.styleSource, player, match.playedAt);
    this.displayName ??= player.displayName;
    const outcome = player.outcome;
    this.outcomes[outcome === 'WIN' ? 'wins' : outcome === 'LOSS' ? 'losses' : outcome === 'DRAW' ? 'draws' : 'unknown'] += 1;
    this.winRate.addMatch(outcome === 'UNKNOWN' ? null : Number(outcome === 'WIN'), true);
    for (const metric of profileMetricIds) this.measured[metric].add(player.measurements[metric], ratios.has(metric));
    this.hasSides ||= !!player.sides;
    for (const side of ['CT','T'] as const) for (const key of profileSideIds) {
      this.sides[side][key].add(player.sides?.[side][key] ?? {
        status: 'UNAVAILABLE', numerator: null, denominator: null, observedRounds: null, expectedRounds: 0,
      }, key === 'adr' || key === 'kast');
    }
    for (const axis of playerRadarAxisIds) this.axes[axis].add(player.radar?.axes[axis] ?? {
      status: 'UNAVAILABLE', numerator: null, denominator: null, observedRounds: null,
      expectedRounds: player.measurements.verifiedRounds.expectedRounds,
    }, true);
    const scoring = this.policies.get(policy.digest) ?? { policy, ratings: new Aggregate(), families: counters(h3FamilySchema.options) };
    this.policies.set(policy.digest, scoring);
    scoring.ratings.addMatch(player.rating?.value ?? null, true);
    for (const key of h3FamilySchema.options) {
      scoring.families[key].addMatch(player.rating?.families.find(value => value.family === key)?.finalAttribution ?? null, true);
    }
    this.awards.mvp.addMatch(player.awards.mvp === null ? null : Number(player.awards.mvp));
    this.awards.whoRuined.addMatch(player.awards.whoRuined === null ? null : Number(player.awards.whoRuined));
    this.awards.evp.addMatch(player.awards.evp === null ? null : Number(player.awards.evp.length > 0));
    for (const id of new Set(player.awards.evp ?? [])) this.specializations[id] = (this.specializations[id] ?? 0) + 1;
  }

  build() {
    const matches = this.matchCount;
    if (!matches) return null;
    const axisSummary = (axis: PlayerRadarAxisId) => this.axes[axis].summary(matches, true, axis === 'FLASH' || axis === 'UTILITY' ? 1 : 10);
    const style = this.style.build();
    return playerProfileSchema.parse({
      ...(style && { style }),
      schemaVersion: 'player-profile@1', steamId: this.steamId, displayName: this.displayName, matchCount: matches,
      results: { ...this.outcomes, winRate: this.winRate.summary(matches, true, 100) },
      ...(this.hasSides ? { sides: Object.fromEntries((['CT','T'] as const).map(side => [side,
        Object.fromEntries(profileSideIds.map(key => [key, this.sides[side][key].summary(matches,
          key === 'adr' || key === 'kast', key === 'kast' ? 100 : 1)])),
      ])) } : {}),
      measurements: Object.fromEntries(profileMetricIds.map(key => {
        const row = this.measured[key].summary(matches, ratios.has(key), key === 'kast' ? 100 : 1);
        // A zero in one match cannot exclude a bucket in another unobserved one.
        if (row.status === 'PARTIAL' && row.value === 0 && multiKillBuckets.some(b => b.profile === key)) {
          return [key, { ...row, value: null, numerator: null, status: 'UNAVAILABLE' }];
        }
        return [key, row];
      })),
      ratings: [...this.policies.values()].map(({ policy, ratings, families }) => ({
        policy, rating: ratings.summary(matches, true),
        families: h3FamilySchema.options.map(family => ({ family, contribution: families[family].summary(matches, true) })),
      })),
      awards: {
        mvp: this.awards.mvp.summary(matches), whoRuined: this.awards.whoRuined.summary(matches),
        evp: this.awards.evp.summary(matches), evpSpecializations: this.specializations,
      },
      radar: { normalizationVersion: radarNormalizationVersion, axes: Object.fromEntries(playerRadarAxisIds.map(axis => [axis, axisSummary(axis)])) },
    });
  }
}
