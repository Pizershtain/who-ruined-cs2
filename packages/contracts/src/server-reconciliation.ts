import { z } from 'zod';
import { idSchema } from './internal.js';

const tick = z.number().int().nonnegative();
const steamId = z.string().regex(/^7656119\d{10}$/u);
const side = z.union([z.literal(2), z.literal(3)]);
const count = tick.nullable();
export const serverCounterSchema = z.strictObject({
  kills: count, deaths: count, assists: count, headshotKills: count,
  damage: count, utilityDamage: count, enemiesFlashed: count,
});
const chronologySchema = serverCounterSchema.pick({ kills: true, deaths: true, assists: true, headshotKills: true });

const boundaryPlayerSchema = z.strictObject({
  playerId: steamId, side, start: serverCounterSchema, end: serverCounterSchema,
});
export const serverCounterEvidenceSchema = z.strictObject({
  version: z.literal('server-counter-evidence@1'),
  rounds: z.array(z.strictObject({
    ordinal: tick.positive(), beforeTick: tick, endTick: tick.positive(), matchEnded: z.boolean(),
    players: z.array(boundaryPlayerSchema).min(1).max(64),
  }).refine(row => row.beforeTick + 1 < row.endTick && new Set(row.players.map(player => player.playerId)).size === row.players.length)),
  killChanges: z.array(z.strictObject({ playerId: steamId, tick: tick.positive(), increment: tick.positive() })).max(2500),
});

const counterRound = z.strictObject({
  roundId: idSchema, ordinal: tick.positive(), beforeTick: tick, throughTick: tick.positive(),
  hypothesisBudgetExceeded: tick.positive().optional(),
  players: z.array(z.strictObject({
    playerId: steamId, side, official: serverCounterSchema, events: chronologySchema.nullable(),
    afterRecovery: chronologySchema.nullable(),
  })).max(64),
});
const alternatives = z.array(z.strictObject({ playerId: steamId, relativeSupport: z.number().min(0).max(1) })).max(16);
const deathReconstruction = z.strictObject({
  roundId: idSchema, victimId: steamId, tick: tick.positive(),
  transitionId: idSchema, deathStatus: z.literal('RECOVERED'),
  attacker: z.discriminatedUnion('status', [
    z.strictObject({ status: z.literal('UNAVAILABLE'), playerId: z.null(), alternatives }),
    z.strictObject({ status: z.literal('ESTIMATED'), playerId: steamId, alternatives: alternatives.min(1) }),
    z.strictObject({ status: z.literal('RECOVERED'), playerId: steamId, alternatives: alternatives.max(0), bulletImpactAnchor: idSchema }),
  ]),
}).refine(row => row.attacker.playerId !== row.victimId
  && (row.attacker.status !== 'ESTIMATED' || row.attacker.alternatives[0]?.playerId === row.attacker.playerId));
export const serverReconciliationSchema = z.strictObject({
  version: z.literal('server-reconciliation@1'),
  rounds: z.array(counterRound),
  totals: z.array(z.strictObject({
    playerId: steamId, displayName: z.string().max(160).nullable(), official: serverCounterSchema,
    consecutiveRoundIds: z.array(idSchema).min(1),
    scope: z.enum(['COMPLETE_MATCH', 'VERIFIED_BLOCK']),
  })).max(128),
  deaths: z.array(deathReconstruction),
  scenarios: z.array(z.strictObject({
    roundId: idSchema, status: z.literal('ESTIMATED'), rank: z.union([z.literal(1), z.literal(2)]),
    assignments: z.array(z.strictObject({ transitionId: idSchema, playerId: steamId.nullable() })).min(1).max(10),
  })).max(256),
});

export type ServerCounters = z.infer<typeof serverCounterSchema>;
export type ServerCounterEvidence = z.infer<typeof serverCounterEvidenceSchema>;
export type ServerReconciliation = z.infer<typeof serverReconciliationSchema>;
