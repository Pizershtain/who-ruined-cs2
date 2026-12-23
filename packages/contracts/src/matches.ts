import { z } from 'zod';
import { eventPhaseSchema, qualitySchema, sideSchema } from './common.js';
import { idSchema as id } from './internal.js';
import { eventFieldRecoverySchema, reconstructedLifeStateSchema } from './event-field-recovery.js';
import { stateReconstructionSchema } from './state-reconstruction.js';
import { serverReconciliationSchema } from './server-reconciliation.js';
import { combatContextSchema, primaryDemoEvidenceSchema, type ReplayProjectileOwner } from './primary-demo-evidence.js';

const scoreRecord = z.record(z.string(), z.number().int().nonnegative());
const sideRecord = z.record(z.string(), sideSchema);

export const teamSchema = z.object({ id, playerIds: z.array(id), label: z.string().max(160) });
export const scoreboardStatsSchema = z.object({
  kills: z.number().int().nonnegative(), deaths: z.number().int().nonnegative(),
  assists: z.number().int().nonnegative(), teamKills: z.number().int().nonnegative(),
  source: z.literal('PARSED_DEATH_EVENTS_SCOREBOARD_PHASES')
});
export const playerSchema = z.object({
  id, steamId: z.string().regex(/^7656119\d{10}$/).nullable(),
  displayName: z.string().max(160), teamId: id, scoreboard: scoreboardStatsSchema.optional()
});
export const roundRecoveryVersion = 'round-recovery@1';
export const infernoThrowWindowSeconds = 4;
export const smokeResetOriginTolerance = 1;
export const smokeRoundResetSchema = z.strictObject({
  entityId: z.number().int().positive(),
  playerId: id,
  startTick: z.number().int().nonnegative(),
  lastObservedTick: z.number().int().positive(),
  resetTick: z.number().int().positive(),
  position: z.tuple([z.number(), z.number(), z.number()]),
}).refine(row => row.startTick < row.lastObservedTick - 1 && row.resetTick === row.lastObservedTick + 1);
export type SmokeRoundReset = z.infer<typeof smokeRoundResetSchema>;
export function isExternalDamageWeapon(value: unknown): boolean {
  return typeof value === 'string' && /^(?:planted_c4|c4|world(?:ent)?|fall|trigger_hurt|env_.+)$/u.test(value);
}
export function isPlayerDamageWeapon(value: unknown): value is string {
  return typeof value === 'string' && value.length > 0 && !isExternalDamageWeapon(value);
}
export const grenadeLifecycleKinds = [
  ['SMOKE_DETONATE', 'SMOKE_EXPIRE'],
  ['INFERNO_START', 'INFERNO_EXPIRE'],
  ['DECOY_START', 'DECOY_EXPIRE'],
] as const;
const boundaryEvidence = z.object({
  status: z.literal('RECOVERED'),
  source: z.enum(['GAME_RULES_TRANSITION', 'ROUND_POSTSTART', 'ROUND_END_WITH_SCORE']),
  ticks: z.array(z.number().int().nonnegative()).min(1).max(2),
}).strict();
const roundRecovery = z.object({
  version: z.literal(roundRecoveryVersion),
  start: z.union([boundaryEvidence, z.object({ status: z.literal('UNAVAILABLE'), reason: z.literal('PRE_LIVE_START_UNOBSERVED') }).strict()]).optional(),
  freezeEnd: boundaryEvidence.optional(),
  liveEnd: z.union([boundaryEvidence, z.strictObject({
    status: z.literal('ESTIMATED'), source: z.literal('NEXT_START_WITH_SCORE'),
    afterTick: z.number().int().nonnegative(), throughTick: z.number().int().positive(),
  }).refine(proof => proof.afterTick + 1 < proof.throughTick)]).optional(),
}).strict();
export const roundSchema = z.object({
  id,
  ordinal: z.number().int().positive(),
  startTick: z.number().int().nonnegative(),
  freezeEndTick: z.number().int().nonnegative().nullable(),
  endTick: z.number().int().nonnegative(),
  winnerDecidedTick: z.number().int().nonnegative().optional(),
  unresolvedEventKinds: z.array(z.string().min(1).max(64)).max(64).optional(),
  winnerTeamId: id.nullable(),
  winnerSide: sideSchema.nullable(),
  sideByTeamId: sideRecord,
  scoreBefore: scoreRecord,
  scoreAfter: scoreRecord,
  liveStartPlayerIds: z.array(id).min(2).optional(),
  isPistol: z.boolean().optional(),
  isOvertime: z.boolean().optional(),
  isValid: z.boolean(),
  issues: z.array(z.string()),
  recovery: roundRecovery.optional(),
}).refine(round => {
  if (round.winnerDecidedTick !== undefined && (round.freezeEndTick === null
    || round.winnerDecidedTick < round.freezeEndTick || round.winnerDecidedTick > round.endTick || round.winnerTeamId === null)) return false;
  const { recovery } = round;
  if (!recovery) return true;
  const exact = (proof: z.infer<typeof boundaryEvidence> | undefined, tick: number | null) => (
    !proof || (proof.ticks.at(-1) === tick && (proof.source !== 'GAME_RULES_TRANSITION'
      || (tick !== null && proof.ticks.length === 2 && proof.ticks[0] === tick - 1)))
  );
  const startMatches = recovery.start?.status === 'UNAVAILABLE' ? round.startTick === round.freezeEndTick : exact(recovery.start, round.startTick);
  const end = recovery.liveEnd;
  const endMatches = end?.status === 'ESTIMATED'
    ? end.afterTick === round.freezeEndTick && end.throughTick === round.endTick + 1
    : exact(end, round.endTick);
  return Boolean(recovery.start || recovery.freezeEnd || recovery.liveEnd)
    && startMatches && exact(recovery.freezeEnd, round.freezeEndTick) && endMatches;
}, { path: ['recovery'], message: 'Recovery evidence does not bind to round boundaries' });
export function nativeLocalTarget(name: string, kind: string): boolean {
  return (name === 'player_death' && (kind === 'PLAYER_DEATH' || kind === 'PLAYER_DEATH_NONLIVE'))
    || (name === 'player_hurt' && kind === 'PLAYER_HURT')
    || (name === 'player_blind' && kind === 'PLAYER_BLIND');
}

const localActorKinds: Readonly<Record<string, string>> = {
  bomb_planted: 'BOMB_PLANTED', item_equip: 'ITEM_EQUIP', weapon_reload: 'WEAPON_RELOAD',
  smokegrenade_detonate: 'SMOKE_DETONATE', inferno_startburn: 'INFERNO_START', decoy_started: 'DECOY_START',
  flashbang_detonate: 'FLASH_DETONATE', hegrenade_detonate: 'HE_DETONATE',
  hostage_follows: 'HOSTAGE_FOLLOWS', hostage_stops_following: 'HOSTAGE_STOPS_FOLLOWING',
  hostage_hurt: 'HOSTAGE_HURT', hostage_killed: 'HOSTAGE_KILLED', hostage_rescued: 'HOSTAGE_RESCUED',
};

export function nativeLocalActor(name: string, kind: string): boolean {
  return nativeLocalTarget(name, kind) || localActorKinds[name] === kind;
}

export const matchEventSchema = z.object({
  id,
  kind: z.string(),
  roundId: id,
  tick: z.number().int().nonnegative(),
  actorId: id.nullable(),
  targetId: id.nullable(),
  assisterId: id.nullable(),
  attrs: z.record(z.string(), z.union([z.string(), z.number(), z.boolean(), z.array(z.string()), z.null()])),
  combatContext: combatContextSchema.optional(),
  context: z.object({
    phase: eventPhaseSchema,
    actorTeamId: id.nullable(), targetTeamId: id.nullable(), actorSide: sideSchema.nullable(), targetSide: sideSchema.nullable(),
    aliveByTeamId: z.record(z.string(), z.number().int().nonnegative()).nullable(),
    secondsFromFreezeEnd: z.number().nullable(), bombState: z.enum(['NOT_PLANTED','PLANTED','DEFUSED','EXPLODED']).nullable(),
    actorEquipmentValue: z.number().int().nonnegative().nullable(), actorMoney: z.number().int().nonnegative().nullable()
  }).optional(),
  source: z.object({ eventName: z.string(), rowIndex: z.number().int().nonnegative(),
    channel: z.enum(['SOURCE2_GAME_EVENT', 'DEMOPARSER2_DERIVED']).optional(),
    channelRowIndex: z.number().int().nonnegative().optional(),
  }),
  fieldRecovery: eventFieldRecoverySchema.optional(),
  localParticipants: z.strictObject({
    source: z.literal('NATIVE_DEMO_EVENT'), actorId: z.string().regex(/^7656119\d{10}$/u).optional(),
    targetId: z.string().regex(/^7656119\d{10}$/u).optional(),
  }).refine(row => row.actorId !== undefined || row.targetId !== undefined).optional(),
  lifeStateRecovery: reconstructedLifeStateSchema.optional(),
  stateTransitionId: id.optional(),
  assistRecovery: z.strictObject({
    method: z.literal('SERVER_ASSIST_AND_EFFECT'), status: z.literal('ESTIMATED'),
    playerId: z.string().regex(/^7656119\d{10}$/u), eventId: id, effect: z.enum(['FLASH', 'DAMAGE']),
  }).optional(),
  linkedRecovery: z.discriminatedUnion('method', [
    z.strictObject({ method: z.literal('FATAL_HIT_ATTACKER'), deathEventId: id, healthTransitionId: id,
      certainty: z.enum(['RECOVERED', 'ESTIMATED']) }),
    z.strictObject({ method: z.literal('DEATH_WEAPON_FROM_FATAL_HIT'), hurtEventId: id }),
    z.strictObject({ method: z.literal('BLIND_FROM_FLASH_STATE'), detonationEventId: id, flashStateEventId: id }),
    z.strictObject({ method: z.literal('DEFUSE_START_FROM_STATE'), plantEventId: id, terminalEventId: id, transitionId: id }),
    z.strictObject({ method: z.literal('DEFUSE_STOP_FROM_STATE'), plantEventId: id, observationIndex: z.number().int().min(0).max(127) }),
    z.strictObject({ method: z.literal('EQUIP_FROM_WEAPON_STATE'), transitionId: id }),
    z.strictObject({ method: z.literal('EQUIP_FIELDS_FROM_WEAPON_STATE'), transitionId: id }),
    z.strictObject({ method: z.literal('HURT_FROM_NATIVE_FALL'), fallEventId: id }),
    z.strictObject({ method: z.literal('HURT_FROM_NATIVE_EXTERNAL_DEATH'), deathEventId: id }),
    z.strictObject({ method: z.literal('SMOKE_END_AT_ROUND_RESET'), detonationEventId: id, observation: smokeRoundResetSchema }),
    z.strictObject({ method: z.literal('SMOKE_END_FROM_RESET_PATTERN'), detonationEventId: id, sampledResetEventId: id, status: z.literal('ESTIMATED') }),
    z.strictObject({ method: z.literal('GRENADE_END_FROM_RULES'), startEventId: id,
      mode: z.enum(['NOMINAL', 'ROUND_RESET', 'FIRE_OUT']), nominalTicks: z.number().int().nonnegative(),
      status: z.enum(['ESTIMATED', 'RECOVERED']) }),
    z.strictObject({ method: z.literal('HIT_FROM_SCANNED_IMPACT'), healthTransitionId: id }),
    z.strictObject({ method: z.literal('DEATH_FROM_FATAL_HURT_AND_COUNTER'), hurtEventId: id }),
    z.strictObject({ method: z.literal('REPLAY_PROJECTILE_OWNER'), evidenceIndex: z.number().int().min(0).max(511) }),
    z.strictObject({ method: z.literal('PLANTED_BOMB_ENTITY') }),
    z.strictObject({ method: z.literal('INFERNO_EXTINGUISHED_BY_SMOKE'), startEventId: id, smokeEventId: id, status: z.literal('ESTIMATED') }),
    z.strictObject({ method: z.literal('HOSTAGE_ENTITY_STATE'), observationIndex: z.number().int().min(0).max(511) }),
    z.strictObject({ method: z.literal('ITEM_OWNER_TRANSFER'), observationIndex: z.number().int().min(0).max(4095) }),
    z.strictObject({ method: z.literal('REFUND_FROM_BALANCE'), observationIndex: z.number().int().min(0).max(4095) }),
    z.strictObject({ method: z.literal('RECORDED_DEATH_FROM_HURT'), hurtEventId: id,
      fields: z.array(z.enum(['ATTACKER', 'HEADSHOT'])).min(1).max(2)
        .refine(fields => new Set(fields).size === fields.length) }),
  ]).optional(),
  damageSourceEstimate: z.strictObject({
    status: z.literal('ESTIMATED'), cause: z.literal('C4_BLAST'),
    deathEventId: id, explosionEventId: id, peerHurtEventId: id,
    alternative: z.literal('OTHER_SOURCE'),
  }).optional(),
  recoveryAccepted: z.literal(true).optional(),
  circumstanceEstimate: z.discriminatedUnion('method', [
    z.strictObject({
      status: z.literal('ESTIMATED'), method: z.literal('C4_WAVE'), explosionEventId: id,
      zeroHp: z.boolean(), alternative: z.literal('OTHER_SOURCE'),
    }),
      z.strictObject({
        status: z.literal('ESTIMATED'), method: z.literal('ENEMY_DAMAGE_LEDGER'),
        actorId: z.string().regex(/^7656119\d{10}$/u), actualHp: z.number().int().positive().max(100),
        alternative: z.literal('OTHER_SOURCE'),
      }),
    z.strictObject({
      status: z.literal('ESTIMATED'), method: z.literal('PROJECTILE_ENCOUNTER'),
      model: z.literal('projectile-encounter@1'), actorId: z.string().regex(/^7656119\d{10}$/u),
      shotRowIndex: z.number().int().nonnegative(), shotTick: z.number().int().nonnegative(),
      weaponDefinition: z.number().int().positive(),
      alternative: z.literal('OTHER_SOURCE'),
    }),
      z.strictObject({
        status: z.literal('ESTIMATED'), method: z.literal('PROJECTILE_WINDOW'),
        model: z.literal('projectile-encounter@2'), actorId: z.string().regex(/^7656119\d{10}$/u),
        shotRowIndex: z.number().int().nonnegative(), shotTick: z.number().int().nonnegative(),
        weaponDefinition: z.number().int().positive(), weaponFireEventId: id.optional(),
        alternative: z.literal('OTHER_SOURCE'),
      }),
      z.strictObject({
        status: z.literal('ESTIMATED'), method: z.literal('FALL_LANDING'),
        landingTick: z.number().int().positive(), enemyCountersClosed: z.literal(true).optional(), alternative: z.literal('OTHER_SOURCE'),
      }),
      z.strictObject({ status: z.literal('ESTIMATED'), method: z.literal('FALL_BEFORE_ROUND_RESET'),
        alternative: z.literal('OTHER_SOURCE') }),
      z.strictObject({
        status: z.literal('ESTIMATED'), method: z.literal('C4_EXPLOSION_WINDOW'),
        explosionEventId: id, peerHurtEventId: id.optional(), enemyCountersClosed: z.literal(true).optional(),
        alternative: z.literal('OTHER_SOURCE'),
      }),
    z.strictObject({
      status: z.literal('ESTIMATED'), method: z.literal('FATAL_ENCOUNTER_LINK'), hurtEventId: id,
    }),
    z.strictObject({
      status: z.literal('ESTIMATED'), method: z.literal('BOMB_PLANT_ATTEMPT'),
      actorId: z.string().regex(/^7656119\d{10}$/u), attemptEventId: id, beforeTick: z.number().int().nonnegative(),
      alternative: z.literal('OTHER_PLANTER'),
    }),
    z.strictObject({
      status: z.literal('ESTIMATED'), method: z.literal('C4_BURST_PEER'),
      supportedHurtEventId: id, alternative: z.literal('OTHER_SOURCE'),
    }),
    z.strictObject({
      status: z.literal('ESTIMATED'), method: z.literal('FLASH_ENCOUNTER'),
      actorId: z.string().regex(/^7656119\d{10}$/u), targetId: z.string().regex(/^7656119\d{10}$/u),
      detonationEventId: id, alternative: z.literal('OTHER_FLASH_OR_TARGET'),
    }),
  ]).optional(),
  grenadeLifetimeEstimate: z.strictObject({
    boundary: z.enum(['START', 'END']), counterpartEventId: id, durationTicks: z.number().int().positive(),
    durationModel: z.literal('OBSERVED_COMMON_INFERNO').optional(),
    throwEventId: id.optional(),
    anchors: z.array(z.strictObject({ startEventId: id, endEventId: id, throwEventId: id.optional() })).length(3),
  }).optional(),
  smokeOriginFromEventId: id.optional(),
  reconstruction: z.enum(['SERVER_CONFIRMED_DEATH', 'SERVER_ESTIMATED_ATTACKER', 'OBSERVED_HP_LOSS', 'BULLET_IMPACT_HP_LOSS']).optional(),
  recovery: z.object({
    version: z.literal('player-state-recovery@1'),
    method: z.enum(['ADJACENT_HEALTH_TICKS', 'ADJACENT_FLASH_TICKS']),
    beforeTick: z.number().int().nonnegative(),
    before: z.number().nonnegative(),
    after: z.number().nonnegative(),
  }).strict().optional(),
}).refine(event => {
  const local = event.localParticipants;
  return local === undefined || ((nativeLocalTarget(event.source.eventName, event.kind)
    || nativeLocalActor(event.source.eventName, event.kind) && local.targetId === undefined)
    && (local.actorId === undefined || event.actorId === null)
    && (local.targetId === undefined || event.targetId === null));
}, { path: ['localParticipants'], message: 'Local identities must bind to an unattributed native role' })
  .refine(event => {
    if (event.recoveryAccepted && !event.circumstanceEstimate && !event.damageSourceEstimate
      && event.reconstruction !== 'SERVER_ESTIMATED_ATTACKER' && event.reconstruction !== 'OBSERVED_HP_LOSS'
      && !(event.linkedRecovery?.method === 'FATAL_HIT_ATTACKER' && event.linkedRecovery.certainty === 'ESTIMATED')) return false;
    return true;
  }, { path: ['recoveryAccepted'], message: 'Accepted reconstruction must retain its evidence' })
  .refine(event => {
  const { recovery } = event;
  if (!recovery) return event.kind !== 'PLAYER_FLASH_STATE';
  if (recovery.beforeTick + 1 !== event.tick || event.targetId === null || event.context?.phase !== 'LIVE') return false;
  if (recovery.method === 'ADJACENT_FLASH_TICKS') {
    return event.kind === 'PLAYER_FLASH_STATE' && event.actorId === null && event.assisterId === null
      && recovery.before < recovery.after && event.attrs.blindDuration === recovery.after;
  }
  return event.kind === 'PLAYER_HURT' && event.actorId !== null && event.actorId !== event.targetId
    && Number.isInteger(recovery.before) && recovery.before <= 100 && Number.isInteger(recovery.after)
    && recovery.after > 0 && recovery.after === event.attrs.healthAfter
    && typeof event.attrs.rawHealthDamage === 'number' && event.attrs.rawHealthDamage >= 0
    && recovery.before - recovery.after === event.attrs.rawHealthDamage + 1;
}, { path: ['recovery'], message: 'Player-state evidence does not bind to the event' })
  .refine(event => {
    const proof = event.lifeStateRecovery;
    if (!proof) return event.kind !== 'PLAYER_LIFE_STATE';
    return event.kind === 'PLAYER_LIFE_STATE' && event.source.eventName === 'parseTicks:is_alive'
      && event.tick === proof.tick && event.actorId === null && event.targetId === proof.playerId
      && event.assisterId === null && event.attrs.alive === proof.alive
      && event.attrs.observedSideNumber === proof.observedSideNumber;
  }, { path: ['lifeStateRecovery'], message: 'Life-state evidence does not bind to the event' })
  .refine(event => {
    if (event.reconstruction === 'OBSERVED_HP_LOSS' || event.reconstruction === 'BULLET_IMPACT_HP_LOSS') {
      return event.kind === 'PLAYER_HURT' && event.stateTransitionId !== undefined;
    }
    if (event.reconstruction) return event.kind === 'PLAYER_DEATH' && event.stateTransitionId !== undefined;
    return ['STATE_TRANSITION', 'RECOVERED_WEAPON_DISCHARGE', 'RECOVERED_BULLET_IMPACT', 'PLAYER_DEATH_CONFIRMED_STATE'].includes(event.kind)
      === (event.stateTransitionId !== undefined);
  }, { path: ['stateTransitionId'], message: 'Missing or unexpected scan source' });
export const qualityIssueSchema = z.object({ code: z.string(), message: z.string(), roundOrdinal: z.number().int().positive().optional() });
export const matchDataSchema = z.object({
  schemaVersion: z.literal('1'), matchId: id, fileSha256: z.string().regex(/^[a-f0-9]{64}$/),
  map: z.string().nullable(), tickRate: z.number().positive().nullable(),
  teams: z.array(teamSchema), players: z.array(playerSchema), rounds: z.array(roundSchema), events: z.array(matchEventSchema),
  quality: qualitySchema, qualityIssues: z.array(qualityIssueSchema),
  primaryEvidence: primaryDemoEvidenceSchema.optional(),
  stateReconstruction: stateReconstructionSchema.optional(),
  serverReconciliation: serverReconciliationSchema.optional(),
  unifiedRecovery: z.strictObject({
    version: z.literal('unified-recovery@1'),
    replayRevision: z.string().regex(/^[a-f0-9]{64}$/).optional(),
    propagation: z.strictObject({
      revision: z.enum(['round-feedback@1', 'round-feedback@2']).optional(),
      waves: z.number().int().nonnegative(), evaluatedRules: z.number().int().nonnegative(),
      firstWaveFacts: z.number().int().nonnegative(), laterWaveFacts: z.number().int().nonnegative(),
      retractedFacts: z.number().int().nonnegative(), conflicts: z.number().int().nonnegative(),
      limitReached: z.boolean(),
      reconsideredConflicts: z.number().int().nonnegative().optional(),
    }).optional(),
    sensitivity: z.strictObject({
      compared: z.number().int().positive(), maxRatingDelta: z.number().nonnegative(),
      orderingChanged: z.boolean(), awardsChanged: z.boolean(), evpChanged: z.boolean(),
      exhaustive: z.literal(false),
    }).optional(),
  }).optional(),
  capture: z.strictObject({
    version: z.literal('demo-capture@1'),
    listedEventNames: z.array(z.string().min(1).max(64)).max(256),
    serverCompletedRounds: z.number().int().positive().nullable(),
    matchEnd: z.strictObject({ roundId: id, tick: z.number().int().nonnegative(),
      source: z.literal('WIN_PANEL') }).nullable().optional(),
  }).optional(),
  provenance: z.object({ parser: z.string(), parserVersion: z.string(), normalizedAt: z.string().datetime(),
    // Only an authoritative absolute match time belongs here. Historical captures usually omit it.
    playedAt: z.string().datetime().optional(),
    unreadEventNames: z.array(z.string().max(64)).max(32).optional() })
});
export type MatchData = z.infer<typeof matchDataSchema>;

export function eventHistoryComplete(round: MatchData['rounds'][number] | undefined, kind: string): boolean {
  return round?.isValid === true && !round.unresolvedEventKinds?.includes(kind);
}

export function isDeathState(kind: string): boolean {
  return kind === 'PLAYER_DEATH' || kind === 'PLAYER_DEATH_CONFIRMED_STATE';
}

/** The last complete scoring round is not necessarily the end of recorded gameplay. */
export function gameplayEnd(match: Pick<MatchData, 'capture' | 'rounds' | 'serverReconciliation'>) {
  const round = match.rounds.at(-1);
  const capture = match.capture;
  if (!round?.isValid || !round.winnerTeamId || !capture) return;
  if (capture.matchEnd === null) return;
  if (capture.matchEnd) {
    const proof = capture.matchEnd;
    if (proof.roundId === round.id && proof.tick >= (round.winnerDecidedTick ?? round.endTick)
      && proof.tick >= round.endTick && (capture.serverCompletedRounds === null || capture.serverCompletedRounds === round.ordinal)) {
      return { roundId: round.id, tick: proof.tick, source: proof.source } as const;
    }
    return;
  }
  // Historical captures lack the event tick. The server transition and the
  // complete-match counter scope corroborate the declared final-panel stream.
  if (capture.serverCompletedRounds === round.ordinal && capture.listedEventNames.includes('cs_win_panel_match')
    && match.serverReconciliation?.totals.some(row => row.scope === 'COMPLETE_MATCH' && row.consecutiveRoundIds.at(-1) === round.id)) {
    return { roundId: round.id, tick: round.endTick, source: 'HISTORICAL_SERVER_AND_WIN_PANEL' } as const;
  }
}
export type MatchRound = z.infer<typeof roundSchema>;
export type MatchEvent = z.infer<typeof matchEventSchema>;

export function replayProjectileMatches(event: MatchEvent, evidence: ReplayProjectileOwner): boolean {
  const kind = { FLASH: 'FLASH_DETONATE', HE: 'HE_DETONATE', SMOKE: 'SMOKE_DETONATE', DECOY: 'DECOY_START' }[evidence.kind];
  if (event.kind !== kind || event.tick !== evidence.detonationTick || event.attrs.entityId !== evidence.entityId) return false;
  const [before, end] = evidence.observations;
  const { x, y, z } = event.attrs;
  if (typeof x !== 'number' || typeof y !== 'number' || typeof z !== 'number') return true;
  const movement = Math.hypot(...end.position.map((value, i) => value - before.position[i]!));
  const tolerance = smokeResetOriginTolerance + (end.tick < event.tick ? movement : 0);
  return Math.hypot(end.position[0] - x, end.position[1] - y, end.position[2] - z) <= tolerance;
}

/** Effective HP of a lethal hit backed by its own paired pawn observations. */
export function lethalHurtHealthLoss(event: MatchEvent): number | null {
  const { healthBefore, healthAfter, rawHealthDamage } = event.attrs;
  return event.kind === 'PLAYER_HURT' && healthAfter === 0 && typeof healthBefore === 'number'
    && healthBefore > 0 && healthBefore <= 100 && typeof rawHealthDamage === 'number'
    && rawHealthDamage + 1 === healthBefore && !event.fieldRecovery?.conflicts.some(row => row.field === 'healthBefore')
    && event.fieldRecovery?.fields.some(row => row.field === 'healthBefore' && row.method === 'LETHAL_HURT_HP_FROM_PAWN')
    ? healthBefore : null;
}

/** Read an effective HP amount already established by the canonical event. */
export function observedHurtHealthLoss(event: MatchEvent): number | null {
  const { healthAfter, healthBefore, rawHealthDamage } = event.attrs;
  if (event.kind !== 'PLAYER_HURT' || typeof healthAfter !== 'number' || !Number.isFinite(healthAfter)
    || healthAfter < 0 || healthAfter > 100) return null;
  if (event.recoveryAccepted && event.circumstanceEstimate?.method === 'ENEMY_DAMAGE_LEDGER') {
    return event.circumstanceEstimate.actualHp;
  }
  const lethal = lethalHurtHealthLoss(event);
  if (lethal !== null) return lethal;
  const method = event.linkedRecovery?.method;
  if ((method === 'FATAL_HIT_ATTACKER' || method === 'HIT_FROM_SCANNED_IMPACT' || method === undefined
    && event.circumstanceEstimate?.method === 'FALL_BEFORE_ROUND_RESET' && event.recoveryAccepted)
    && typeof healthBefore === 'number' && healthBefore >= healthAfter && healthBefore <= 100) {
    return healthBefore - healthAfter;
  }
  const proof = event.recovery;
  if (proof?.method === 'ADJACENT_HEALTH_TICKS' && proof.after === healthAfter) return proof.before - proof.after;
  if ((event.reconstruction === 'OBSERVED_HP_LOSS' || event.reconstruction === 'BULLET_IMPACT_HP_LOSS')
    && typeof rawHealthDamage === 'number' && Number.isFinite(rawHealthDamage) && rawHealthDamage >= 0) return rawHealthDamage;
  return null;
}

