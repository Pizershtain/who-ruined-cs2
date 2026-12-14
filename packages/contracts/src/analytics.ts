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
    estimatedAdrRoundIds: z.array(id).max(128), unresolvedAdrRoundIds: z.array(id).max(128),
    estimatedDamage: z.array(z.strictObject({ roundId: id, amount: z.number().int().nonnegative() })).max(128).optional(),
    unresolvedKastRoundIds: z.array(id).max(128),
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

/** API-only projection. Stored M2 artifacts and clients predating the projection stay compatible. */
const playerSplitSchema = z.strictObject({
  roundsPlayed: z.number().int().nonnegative(),
  kills: nullableCount, deaths: nullableCount, assists: nullableCount, headshots: nullableCount,
  enemyDamage: nullableCount, adr: nullableMetric, heDamage: nullableCount, partial: z.boolean(),
});
export type PlayerSplit = z.infer<typeof playerSplitSchema>;
export const playerSplitsSchema = z.strictObject({
  schemaVersion: z.literal('player-splits@1'),
  CT: playerSplitSchema, T: playerSplitSchema,
  // Cumulative through roundId, only for rounds in the player's measured scope.
  timeline: z.array(playerSplitSchema.extend({ roundId: id, roundKills: nullableCount })).max(128),
}).refine(({ timeline, CT, T }) => CT.roundsPlayed + T.roundsPlayed <= timeline.length
  && new Set(timeline.map(row => row.roundId)).size === timeline.length
  && timeline.every((row, i) => row.roundsPlayed === i + 1));
export type PlayerSplits = z.infer<typeof playerSplitsSchema>;
// Keep player-splits@1 strict. Older API readers strip this optional sibling field.
const sideMultiKills = z.strictObject({
  schemaVersion: z.literal('side-multi-kills@1'),
  CT: playerAnalyticsSchema.shape.multiKills.nullable(),
  T: playerAnalyticsSchema.shape.multiKills.nullable(),
});
const playerAnalyticsResponseSchema = playerAnalyticsSchema.extend({
  splits: playerSplitsSchema.optional(), multiKillsBySide: sideMultiKills.optional(),
}).refine(player => {
  const { splits, multiKillsBySide } = player;
  if (!splits) return !multiKillsBySide;
  if (splits.timeline.length !== player.roundsPlayed) return false;
  return !multiKillsBySide || (['CT', 'T'] as const).every(side => {
    const counts = multiKillsBySide[side];
    return !counts || (splits[side].roundsPlayed > 0
      && counts.two + counts.three + counts.four + counts.five <= splits[side].roundsPlayed);
  });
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
