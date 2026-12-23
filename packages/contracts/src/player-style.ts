import { matchMultiKillVersion, playerSplitsSchema, sideMultiKills } from './analytics.js';
import { z } from 'zod';
import { playerRoleIdSchema, playerStyleScopeSchema } from './profile-style.js';
import { idSchema } from './internal.js';
import { profileAvailabilitySchema, profilePlayerMatchSchema, publicationRevisionSchema } from './player-profiles.js';
import { playerRadarWithConfirmedEvidenceSchema } from './player-radar.js';

export const playerStyleRegistryVersion = 'player-style-registry@1';
export const adaptiveRadarMinimumSideRounds = 4;
export const playerStyleUnitSchema = z.enum([
  'COUNT', 'PERCENT', 'RATIO', 'PER_ROUND', 'PER_10_ROUNDS', 'HP', 'HP_PER_ROUND',
  'SECONDS', 'SECONDS_PER_ROUND', 'HP_PER_USE', 'SECONDS_PER_USE', 'PER_MINUTE', 'HP_PER_MINUTE',
  'USD', 'SOURCE_UNITS', 'SOURCE_UNITS_PER_SECOND', 'POINTS', 'DEGREES', 'MILLISECONDS',
]);
const id = z.string().regex(/^[a-z0-9][a-zA-Z0-9._-]{0,127}$/u);
const count = z.number().int().nonnegative();
const sha = z.string().regex(/^[a-f0-9]{64}$/u);
const provenance = z.enum(['NORMALIZED_EVENTS', 'M2', 'H3_SEED', 'H3_TIMELINE', 'H3_RATING', 'EVP', 'FIXED_RADAR', 'MEASURED_STATS', 'REPLAY', 'NEW_SOURCE']);
export const playerStyleEvidenceSchema = z.object({
  eventIds: z.array(idSchema).max(64),
  roundIds: z.array(idSchema).max(64),
  kind: z.enum(['EVENTS', 'ROUNDS', 'AGGREGATE_ONLY', 'NONE']),
  truncated: z.boolean(),
}).strict();

const measurement = z.object({
  metricId: id,
  formulaVersion: z.enum(['1', '2']),
  unit: playerStyleUnitSchema,
  source: provenance,
  rawValue: z.number().nullable(),
  numerator: z.number().nullable(),
  denominator: z.number().positive().nullable(),
  availability: profileAvailabilitySchema,
  reason: z.enum([
    'OUTSIDE_SCOPE', 'FUTURE_SOURCE', 'SOURCE_MISSING', 'NO_OPPORTUNITIES', 'INCOMPLETE_OBSERVATIONS',
    'PARTICIPATION_UNKNOWN', 'NOT_APPLICABLE_TO_SCENARIO',
  ]).nullable(),
  coverage: z.object({
    unit: z.enum(['ROUNDS', 'OPPORTUNITIES']),
    observed: count.nullable(),
    expected: count.nullable(),
    roundIds: z.array(idSchema).nullable(),
  }).strict(),
  evidence: playerStyleEvidenceSchema,
}).strict().refine(row => {
  const unknown = row.availability === 'UNAVAILABLE' || row.availability === 'NOT_APPLICABLE';
  return (!unknown || (row.rawValue === null && row.numerator === null && row.denominator === null))
    && (row.availability !== 'AVAILABLE' || row.rawValue !== null)
    && (row.rawValue === null || row.numerator !== null)
    && (row.availability === 'AVAILABLE') === (row.reason === null)
    && (row.coverage.observed === null || row.coverage.expected === null || row.coverage.observed <= row.coverage.expected)
    && (row.coverage.roundIds === null || row.coverage.unit === 'ROUNDS' && row.coverage.roundIds.length === row.coverage.observed
      && new Set(row.coverage.roundIds).size === row.coverage.roundIds.length)
    && (row.evidence.kind === 'EVENTS' ? row.evidence.eventIds.length > 0
      : row.evidence.eventIds.length === 0)
    && (row.evidence.kind !== 'ROUNDS' || row.evidence.roundIds.length > 0);
});

const assignment = z.object({
  role: playerRoleIdSchema,
  strength: z.number().positive().max(1),
  rounds: z.array(idSchema).min(2),
  observedRounds: count.positive(),
  signals: z.array(measurement.pick({ metricId: true, formulaVersion: true, rawValue: true, coverage: true })).min(2),
}).strict().refine(value => new Set(value.rounds).size === value.rounds.length
  && new Set(value.signals.map(row => row.metricId)).size === value.signals.length
  && value.signals.every(row => row.rawValue !== null)
  && value.strength === value.rounds.length / value.observedRounds);
export const playerRolesSchema = z.object({
  version: z.literal('player-roles@1'),
  zones: z.literal('plant-neighborhoods@1').nullable(),
  availability: z.enum(['AVAILABLE', 'NO_PATTERN', 'INSUFFICIENT_DATA']),
  primary: assignment.nullable(),
  additional: z.array(assignment).max(9),
}).strict().refine(row => (row.availability === 'AVAILABLE') === (row.primary !== null)
  && (row.primary ? new Set([row.primary, ...row.additional].map(item => item.role)).size === row.additional.length + 1
    : !row.additional.length));
export type PlayerRoles = z.infer<typeof playerRolesSchema>;

export const playerStyleReportSchema = z.object({
  multiKillVersion: z.literal(matchMultiKillVersion).optional(),
  schemaVersion: z.literal('player-style-measurements@1'),
  registryVersion: z.literal(playerStyleRegistryVersion),
  matchId: idSchema,
  sourceBinding: z.object({
    fileSha256: sha,
    canonicalVersion: z.enum(['match-result@1', 'match-result@2']).nullable(),
    analyticsVersion: z.literal('m2-1').nullable(),
    publishedRevision: publicationRevisionSchema.nullable(),
  }).strict(),
  scope: playerStyleScopeSchema,
  players: z.array(z.object({
    playerId: idSchema, teamId: idSchema,
    exposure: z.object({
      matchRounds: count, scopeRounds: count, validRounds: count, verifiedRounds: count.nullable(), unknownSideRounds: count,
    }).strict(),
    measurements: z.array(measurement),
    // Full round membership for classifier inputs. Older artifacts have only diagnostic links.
    roleRoundIds: z.record(id, z.array(idSchema).refine(ids => new Set(ids).size === ids.length)).optional(),
    roles: playerRolesSchema.optional(),
  }).strict()).max(64),
}).strict().refine(report => new Set(report.players.map(p => p.playerId)).size === report.players.length
  && report.players.every(p => new Set(p.measurements.map(m => m.metricId)).size === p.measurements.length
    && p.exposure.validRounds <= p.exposure.scopeRounds && p.exposure.scopeRounds <= p.exposure.matchRounds
    && (p.exposure.verifiedRounds === null || p.exposure.verifiedRounds <= p.exposure.validRounds)));
export type PlayerStyleReport = z.infer<typeof playerStyleReportSchema>;
export type PlayerStyleMeasurement = z.infer<typeof measurement>;
export type PlayerStyleScope = z.infer<typeof playerStyleScopeSchema>;
export type PlayerStyleUnit = z.infer<typeof playerStyleUnitSchema>;

export const matchStatisticsSchema = z.strictObject({
  schemaVersion: z.literal('match-statistics@1'),
  style: z.record(playerStyleScopeSchema, playerStyleReportSchema),
  breakdowns: z.array(z.strictObject({
    playerId: idSchema, teamId: idSchema, splits: playerSplitsSchema, multiKillsBySide: sideMultiKills.optional(),
  })).max(64).optional(),
  profilePlayers: z.array(profilePlayerMatchSchema).max(64),
  classicRadar: playerRadarWithConfirmedEvidenceSchema.optional(),
}).refine(statistics => playerStyleScopeSchema.options.every(scope => statistics.style[scope].scope === scope));
export type MatchStatistics = z.infer<typeof matchStatisticsSchema>;

const direction = z.enum(['HIGHER', 'LOWER', 'STYLE']);
const availableMetric = measurement.safeExtend({
  rawValue: z.number(), numerator: z.number(), availability: z.enum(['AVAILABLE', 'PARTIAL']),
});

export const adaptivePlayerStyleSchema = z.object({
  schemaVersion: z.literal('player-style@1'),
  registryVersion: z.literal(playerStyleRegistryVersion),
  matchId: idSchema,
  playerId: idSchema,
  scope: playerStyleScopeSchema,
  sourceBinding: playerStyleReportSchema.shape.sourceBinding,
  exposure: playerStyleReportSchema.shape.players.element.shape.exposure,
  roles: playerRolesSchema.optional(),
  normalization: z.object({
    version: z.literal('player-style-match-midrank@1'),
    source: z.literal('MATCH_PARTICIPANTS'),
    minimum: z.literal(0), maximum: z.literal(5),
  }).strict(),
  axes: z.array(z.object({
    metricId: id,
    geometryValue: z.number().min(0).max(5),
    poolSize: z.number().int().min(2).max(64),
    poolMedian: z.number(),
    reason: z.enum(['STRENGTH', 'WEAKNESS', 'STYLE_HIGH', 'STYLE_LOW', 'RARE_ACHIEVEMENT']),
  }).strict()).max(8),
  metrics: z.array(z.object({
    measurement: availableMetric,
    label: z.string().min(1),
    category: z.string().min(1),
    formula: z.string().min(1),
    direction,
  }).strict()),
}).strict().refine(report => {
  const metricIds = new Set(report.metrics.map(row => row.measurement.metricId));
  const axisIds = new Set(report.axes.map(axis => axis.metricId));
  return metricIds.size === report.metrics.length && axisIds.size === report.axes.length
    && report.axes.every(axis => metricIds.has(axis.metricId));
});

export const adaptivePlayerStyleOpenApiSchema = z.toJSONSchema(adaptivePlayerStyleSchema, { target: 'openapi-3.0' });
export type AdaptivePlayerStyle = z.infer<typeof adaptivePlayerStyleSchema>;
