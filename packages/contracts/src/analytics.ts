import { z } from 'zod';
import { idSchema as id } from './internal.js';
import { matchDataSchema } from './matches.js';

export const availabilitySchema = z.enum(['AVAILABLE', 'PARTIAL', 'UNAVAILABLE']);
const nullableCount = z.number().int().nonnegative().nullable();
const nullableMetric = z.number().nonnegative().nullable();
export const playerAnalyticsSchema = z.object({
  playerId: id, teamId: id, roundsPlayed: z.number().int().nonnegative(),
  kills: nullableCount, deaths: nullableCount, assists: nullableCount, kdaRatio: nullableMetric,
  enemyDamage: nullableCount, teamDamage: nullableCount, adr: nullableMetric,
  recovery: z.strictObject({
    estimatedAdrRoundIds: z.array(id), unresolvedAdrRoundIds: z.array(id),
    estimatedDamage: z.array(z.strictObject({ roundId: id, amount: z.number().int().nonnegative() })).optional(),
    unresolvedKastRoundIds: z.array(id),
  }).optional(),
  kastRounds: nullableCount, kastPercent: nullableMetric, survivedRounds: nullableCount,
  openingKills: nullableCount, openingDeaths: nullableCount,
  tradeKills: nullableCount, deathsTraded: nullableCount, untradedDeaths: nullableCount, tradeParticipation: nullableCount,
  multiKills: z.object({ two: z.number().int().nonnegative(), three: z.number().int().nonnegative(), four: z.number().int().nonnegative(), five: z.number().int().nonnegative() }),
  clutches: z.record(z.string(), z.number().int().nonnegative()),
  killsWithAdvantage: nullableCount, killsAtDisadvantage: nullableCount,
  teamKills: nullableCount, suicides: nullableCount,
  bomb: z.object({ plants: nullableCount, defuses: nullableCount, explosions: nullableCount }),
  grenades: z.object({
    flashesThrown: nullableCount, enemiesFlashed: nullableCount, teammatesFlashed: nullableCount,
    enemyBlindSeconds: nullableMetric, teamBlindSeconds: nullableMetric,
    heThrown: nullableCount, heEnemyDamage: nullableCount, heTeamDamage: nullableCount,
    infernosStarted: nullableCount, infernoEnemyDamage: nullableCount, infernoTeamDamage: nullableCount,
    smokesThrown: nullableCount, smokeEffectiveness: z.null()
  }),
  economy: z.object({ availability: availabilitySchema, freezeEquipmentValueTotal: nullableCount, freezeRoundsObserved: nullableCount, money: z.null() }),
  facts: z.array(z.object({ category: z.enum(['POSITIVE_CONTRIBUTION','ERROR','NEUTRAL']), kind: z.string(), roundId: id, eventId: id.nullable(), value: z.number().nullable() }))
});
export type PlayerAnalytics = z.infer<typeof playerAnalyticsSchema>;

export const matchAnalyticsSchema = z.object({
  schemaVersion: z.literal('m2-1'), featureVersion: z.literal('m2-0.1.0'), matchId: id,
  generatedAt: z.string().datetime(), tradeWindowSeconds: z.literal(5),
  roundScope: z.literal('PARTICIPATION').optional(),
  factBasis: z.literal('CANONICAL_HISTORY').optional(),
  availability: z.object({ damage: availabilitySchema, flashes: availabilitySchema, economy: availabilitySchema, aliveContext: availabilitySchema }),
  players: z.array(playerAnalyticsSchema),
  limitations: z.array(z.string())
});
export type MatchAnalytics = z.infer<typeof matchAnalyticsSchema>;

/** Stored beside M2. Optional on legacy analytics responses. */
const playerSplitSchema = z.strictObject({
  roundsPlayed: z.number().int().nonnegative(),
  kills: nullableCount, deaths: nullableCount, assists: nullableCount, headshots: nullableCount,
  enemyDamage: nullableCount, adr: nullableMetric, heDamage: nullableCount, partial: z.boolean(),
  kastRounds: nullableCount.optional(), kastPercent: nullableMetric.optional(),
});
export type PlayerSplit = z.infer<typeof playerSplitSchema>;
export const playerSplitsSchema = z.strictObject({
  schemaVersion: z.literal('player-splits@1'),
  CT: playerSplitSchema, T: playerSplitSchema,
  // Cumulative through roundId, only for rounds in the player's measured scope.
  timeline: z.array(playerSplitSchema.extend({ roundId: id, roundKills: nullableCount })),
}).refine(({ timeline, CT, T }) => CT.roundsPlayed + T.roundsPlayed <= timeline.length
  && new Set(timeline.map(row => row.roundId)).size === timeline.length
  && timeline.every((row, i) => row.roundsPlayed === i + 1));
export type PlayerSplits = z.infer<typeof playerSplitsSchema>;
const completeBuckets = z.strictObject({
  schemaVersion: z.literal('side-multi-kills@1'),
  CT: playerAnalyticsSchema.shape.multiKills.nullable(),
  T: playerAnalyticsSchema.shape.multiKills.nullable(),
});
export const matchMultiKillVersion = 'match-multi-kills@1' as const;
export const multiKillBuckets = [
  { bucket: 'two', profile: 'doubleKills', count: 2, metricId: 'multikill.rounds.2.m2' },
  { bucket: 'three', profile: 'tripleKills', count: 3, metricId: 'multikill.rounds.3.m2' },
  { bucket: 'four', profile: 'quadKills', count: 4, metricId: 'multikill.rounds.4.m2' },
  { bucket: 'five', profile: 'aces', count: 5, metricId: 'multikill.rounds.5plus.m2' },
] as const;
const bucketValues = z.strictObject({ two: nullableCount, three: nullableCount, four: nullableCount, five: nullableCount });
const measuredBuckets = bucketValues.refine(counts => Object.values(counts).some(value => value !== null));
export type MeasuredBuckets = z.infer<typeof measuredBuckets>;
export const sideMultiKills = z.discriminatedUnion('schemaVersion', [
  completeBuckets,
  z.strictObject({ schemaVersion: z.literal('side-multi-kills@2'), CT: measuredBuckets.nullable(), T: measuredBuckets.nullable() }),
]);

/** Unavailable buckets cannot contribute to the lower bound on occupied rounds. */
export function validSideBuckets(counts: MeasuredBuckets | null | undefined, rounds: number): boolean {
  if (!counts) return true;
  const known = Object.values(counts).filter(value => value !== null);
  return rounds > 0 && known.reduce((sum, value) => sum + value, 0) <= rounds;
}
const playerAnalyticsResponseSchema = playerAnalyticsSchema.extend({
  // Frozen M2 multiKills remains the scoring input. Only the response exposes the measured sample.
  matchMultiKills: z.strictObject({
    schemaVersion: z.literal(matchMultiKillVersion), counts: bucketValues, partial: z.boolean(),
  }).optional(),
  splits: playerSplitsSchema.optional(), multiKillsBySide: sideMultiKills.optional(),
}).refine(player => {
  const measured = player.matchMultiKills;
  if (measured) {
    const values = Object.values(measured.counts);
    if (!measured.partial && values.includes(null)) return false;
    if (values.some(value => value !== null) && !validSideBuckets(measured.counts, player.roundsPlayed)) return false;
  }
  const { splits, multiKillsBySide } = player;
  if (!splits) return !multiKillsBySide;
  if (splits.timeline.length !== player.roundsPlayed) return false;
  return (['CT', 'T'] as const).every(side => validSideBuckets(multiKillsBySide?.[side], splits[side].roundsPlayed));
});
export type PlayerAnalyticsResponse = z.infer<typeof playerAnalyticsResponseSchema>;
export const matchAnalyticsResponseSchema = matchAnalyticsSchema.extend({ players: z.array(playerAnalyticsResponseSchema) });
export type MatchAnalyticsResponse = z.infer<typeof matchAnalyticsResponseSchema>;
export const matchAnalyticsResponseOpenApiSchema = z.toJSONSchema(matchAnalyticsResponseSchema, { target: 'openapi-3.0' });
export const playerAnalyticsResponseOpenApiSchema = z.toJSONSchema(matchAnalyticsSchema
  .pick({ schemaVersion: true, featureVersion: true, matchId: true }).extend({ player: playerAnalyticsResponseSchema }),
{ target: 'openapi-3.0' });

export const matchArtifactSchema = z.object({ schemaVersion: z.literal('m2-artifact-1'), match: matchDataSchema, analytics: matchAnalyticsSchema });
export type MatchArtifact = z.infer<typeof matchArtifactSchema>;
