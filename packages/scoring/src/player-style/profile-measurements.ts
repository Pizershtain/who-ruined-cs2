import {
  eventHistoryComplete, matchMultiKillVersion, multiKillBuckets,
  playerRadarAxisIds,
  profileSteamIdSchema,
  type EvpReport,
  type MatchPublicationState,
  type PlayerMeasurement, type PlayerStyleReport,
  type PlayerRadarAxisId,
  type PlayerRadarWithConfirmedEvidence,
  type ProfilePlayerMatch,
} from '@who-ruined/contracts';
import { computeMatchAnalytics, measureKastRounds, playerRoundScope, prepareMatchStatistics, storedKastRoundCount, type PreparedMatchStatistics } from '@who-ruined/features';
import { buildPlayerRadar } from '../player-radar.js';
import type { CanonicalMatchResult } from '@who-ruined/contracts';

type H3Result = Extract<CanonicalMatchResult, { schemaVersion: 'match-result@2' }>;
const radarNumerators = {
  MULTIKILL: ['DOUBLE_KILL_ROUNDS', 'TRIPLE_KILL_ROUNDS', 'QUAD_KILL_ROUNDS', 'ACE_ROUNDS'],
  ASSISTS: ['NON_FLASH_ASSISTS'], FLASH: ['ENEMY_BLIND_SECONDS'], TRADES: ['TRADE_KILLS'],
  CLUTCH: ['CLUTCH_WINS'], ENTRY: ['OPENING_KILLS'],
  UTILITY: ['HE_ENEMY_DAMAGE', 'INFERNO_ENEMY_DAMAGE'], OBJECTIVES: ['BOMB_PLANTS', 'BOMB_DEFUSES'],
} satisfies Record<PlayerRadarAxisId, string[]>;

function measurement(
  numerator: number | null, observedRounds: number | null, expectedRounds: number,
  options: { denominator?: number; partial?: boolean; notApplicable?: boolean } = {},
): PlayerMeasurement {
  return {
    status: options.notApplicable ? 'NOT_APPLICABLE' : numerator === null ? 'UNAVAILABLE'
      : options.partial || (observedRounds !== null && observedRounds < expectedRounds) ? 'PARTIAL' : 'AVAILABLE',
    numerator: options.notApplicable ? null : numerator,
    denominator: numerator !== null && !options.notApplicable ? options.denominator ?? null : null,
    observedRounds, expectedRounds,
  };
}

/** Profile measurements share the in-match facts and remain aggregatable across matches. */
export type Published = Extract<MatchPublicationState, { state: 'PUBLISHED' }>;
export type ProfileInputs = Omit<ProfilePlayerMatch, 'measurements'> & {
  measurements: Omit<ProfilePlayerMatch['measurements'], typeof multiKillBuckets[number]['profile']>;
};
export type ProfilePreparation = Omit<Published, 'players'> & { players: ProfileInputs[] };

export function prepareProfileMeasurements(
  canonical: H3Result,
  uploadedAt: Date,
  revision: string,
  evp: EvpReport | null,
  preparedRadar?: PlayerRadarWithConfirmedEvidence | null,
  prepared?: PreparedMatchStatistics,
): ProfilePreparation {
  const { match, analytics } = canonical.artifact;
  const rating = canonical.activeRating;
  const seed = canonical.internal.recomputeSeed;
  const scope = prepared?.participation ?? playerRoundScope(seed.profiles, seed.roundStarts);
  const facts = prepared ?? prepareMatchStatistics(match, scope);
  const expected = match.rounds.length;
  const validRounds = match.rounds.filter(round => round.isValid);
  const teamById = new Map(match.players.map(player => [player.id, player.teamId]));
  const live = facts.live;
  const faultyDeathRounds = new Set(live.flatMap(event => event.kind === 'PLAYER_DEATH'
    && (!event.targetId || !teamById.has(event.targetId) || !event.actorId && event.attrs.weapon == null) ? [event.roundId] : []));
  const flashEvents = live.filter(event => event.kind === 'PLAYER_BLIND');
  const flashKeys = new Set(flashEvents.map(event => `${event.roundId}:${event.tick}:${event.targetId}`));
  const unknownFlashRounds = new Set(live.filter(event => event.kind === 'PLAYER_FLASH_STATE'
    && !flashKeys.has(`${event.roundId}:${event.tick}:${event.targetId}`)).map(event => event.roundId));
  const currentAnalytics = analytics.factBasis === 'CANONICAL_HISTORY';
  const scopedAnalytics = currentAnalytics ? analytics : computeMatchAnalytics(match, analytics.generatedAt, scope, facts);
  // Only an unbound exposure uses independently attributable positive facts.
  let unscopedAnalytics: ReturnType<typeof computeMatchAnalytics> | undefined;

  // Radar is optional in this projection. A projection-size or shape failure does
  // not discard independently verified statistics from the canonical source.
  let radar = preparedRadar ?? undefined;
  if (preparedRadar === undefined) {
    try {
      radar = buildPlayerRadar(canonical, null, true);
    } catch (error) {
      if (!(error instanceof Error && error.name === 'ZodError')) throw error;
    }
  }
  const players: ProfileInputs[] = match.players.flatMap(identity => {
    const steamId = profileSteamIdSchema.safeParse(identity.steamId);
    if (!steamId.success || identity.id !== steamId.data) return [];
    const participant = rating.players.find(row => row.playerId === identity.id);
    const verifiedRounds = seed.profiles.find(row => row.playerId === identity.id)?.countedRoundIds.length ?? 0;
    const counted = scope.played.get(identity.id) ?? new Set<string>();
    const measuredRounds = validRounds.filter(round => counted.has(round.id));
    const observed = measuredRounds.length;
    if (observed === 0 && validRounds.length > 0
      && validRounds.every(round => seed.roundStarts.some(start => start.roundId === round.id && start.boundaryComplete
        && start.players.some(row => row.playerId === identity.id && (row.classification === 'ABSENT_FULL_ROUND_VERIFIED' || row.leftBeforeDeath))))) {
      return [];
    }
    // Known positive facts can still be shown when participation does not permit a rate.
    const factual = observed > 0 ? measuredRounds : validRounds;
    if (!observed && !unscopedAnalytics) {
      const unscopedKast = measureKastRounds(match, undefined, facts.trades.links, facts.enemyKillIds);
      unscopedAnalytics = computeMatchAnalytics(match, analytics.generatedAt, undefined, { ...facts, kast: unscopedKast });
    }
    const scoped = (observed ? scopedAnalytics : unscopedAnalytics)?.players.find(row => row.playerId === identity.id);
    const count = (value: number | null | undefined, kind = 'PLAYER_DEATH') => {
      const covered = factual.filter(round => eventHistoryComplete(round, kind) && (kind !== 'PLAYER_DEATH' || !faultyDeathRounds.has(round.id))).length;
      return measurement(value === 0 && observed === 0 ? null : value ?? null, observed === 0 ? null : covered, expected,
        { partial: observed === 0 || covered < observed });
    };
    const kastIncomplete = scoped?.recovery?.unresolvedKastRoundIds.length ?? 0;
    const kastRounds = observed && scoped ? storedKastRoundCount(scoped) : null;
    const damageRounds = facts.damage(identity.id, counted);
    const completeDamageRounds = damageRounds.filter(round => round.complete).length;
    const total = (rows: typeof damageRounds, key: 'damage' | 'he' | 'fire') => rows.reduce((sum, round) => sum + round[key], 0);
    const sum = (key: 'damage' | 'he' | 'fire', hitKey: 'hits' | 'heHits' | 'fireHits') => {
      const complete = damageRounds.filter(round => key === 'damage' ? round.complete : key === 'he' ? round.heComplete : round.fireComplete).length;
      const amount = total(damageRounds, key);
      return measurement(complete > 0 || damageRounds.some(round => round[hitKey] > 0) ? amount : null, complete, expected,
        { partial: complete < damageRounds.length });
    };
    const playerRadar = radar?.players.find(player => player.playerId === identity.id);
    const axes: NonNullable<ProfilePlayerMatch['radar']>['axes'] = {} as NonNullable<ProfilePlayerMatch['radar']>['axes'];
    for (const axisId of playerRadarAxisIds) {
      const axis = playerRadar?.axes.find(row => row.axisId === axisId);
      const values = radarNumerators[axisId].map(id => axis?.secondaryMetrics.find(metric => metric.metricId === id)?.value ?? null);
      const numerator = values.every(value => value !== null) ? values.reduce((sum, value) => sum + value, 0) : null;
      const rounds = axis?.availability === 'AVAILABLE' ? axis.verifiedRounds : null;
      axes[axisId] = measurement(numerator, rounds, expected, {
          ...(rounds === null ? {} : { denominator: rounds }),
          notApplicable: axisId === 'OBJECTIVES' && rating.scenario !== 'BOMB' && rating.scenario !== 'UNKNOWN',
        });
    }
    const observedFlashes = flashEvents.filter(event => counted.has(event.roundId));
    const ownBlinds = observedFlashes.filter(event => event.actorId === identity.id);
    const enemyBlinds = ownBlinds.filter(event => event.targetId !== null
      && teamById.has(event.targetId) && teamById.get(event.targetId) !== identity.teamId);
    const unboundBlinds = new Set(observedFlashes.filter(event => !event.actorId || !teamById.has(event.actorId)
      || (event.actorId === identity.id && (!event.targetId || !teamById.has(event.targetId)))).map(event => event.roundId));
    const flashRounds = measuredRounds.filter(round => eventHistoryComplete(round, 'PLAYER_BLIND')
      && !unboundBlinds.has(round.id) && !unknownFlashRounds.has(round.id));
    const missingDurations = new Set<string>();
    let timedBlindCount = 0;
    let seconds = 0;
    for (const event of enemyBlinds) {
      const { blindDuration } = event.attrs;
      if (typeof blindDuration === 'number' && Number.isFinite(blindDuration) && blindDuration >= 0) {
        timedBlindCount++;
        seconds += blindDuration;
      } else {
        missingDurations.add(event.roundId);
      }
    }
    const timedRounds = flashRounds.filter(round => !missingDurations.has(round.id)).length;
    const objective = (value: number | null | undefined, applicable: boolean, kind: string) => applicable ? count(value, kind)
      : measurement(null, null, expected, { notApplicable: rating.scenario !== 'UNKNOWN' });
    const canonRescues = live.filter(event => event.kind === 'HOSTAGE_RESCUED' && counted.has(event.roundId));
    const hostageRescues = (match.unifiedRecovery || canonRescues.length > 0 ? canonRescues : seed.roundStarts
      .filter(round => round.boundaryComplete && counted.has(round.roundId))
      .flatMap(round => round.supplementalEvents.filter(event => event.tick >= round.liveStart && event.tick <= round.liveEnd))
      .filter(event => event.kind === 'HOSTAGE_RESCUED')).filter(event => event.actorId === identity.id).length;
    const team = match.teams.find(row => row.id === identity.teamId);
    const outcome = rating.awards.outcome;
    const end = match.rounds.at(-1);
    const ownScore = end?.scoreAfter[identity.teamId];
    const other = match.teams.find(row => row.id !== identity.teamId);
    const theirScore = other ? end?.scoreAfter[other.id] : undefined;
    const result = !team ? 'UNKNOWN' : outcome === 'DRAW' ? 'DRAW'
      : outcome === 'DECIDED' && ownScore !== undefined && theirScore !== undefined && ownScore !== theirScore
        ? (ownScore > theirScore ? 'WIN' : 'LOSS') : 'UNKNOWN';
    const explanation = canonical.explanation.players.find(row => row.playerId === identity.id);
    const evpPlayer = evp?.players.find(row => row.playerId === identity.id);
    return [{
      playerId: identity.id, steamId: steamId.data, displayName: identity.displayName || null,
      teamId: identity.teamId, teamLabel: team?.label ?? null, outcome: result,
      measurements: {
        verifiedRounds: measurement(participant ? verifiedRounds : null, participant ? verifiedRounds : null, expected),
        kills: count(scoped?.kills), deaths: count(scoped?.deaths), assists: count(scoped?.assists),
        kd: measurement(scoped?.kills == null || scoped.deaths === null || observed === 0 ? null : scoped.kills,
          observed === 0 ? null : factual.length, expected, { ...(scoped?.deaths == null ? {} : { denominator: scoped.deaths }) }),
        damage: sum('damage', 'hits'),
        adr: measurement(damageRounds.some(round => round.complete || round.hits > 0) ? total(damageRounds, 'damage') : null, completeDamageRounds, expected,
          { denominator: observed, partial: completeDamageRounds < observed }),
        kast: measurement(kastRounds, observed ? observed - kastIncomplete : 0, expected, { denominator: observed }),
        openingKills: count(scoped?.openingKills), openingDeaths: count(scoped?.openingDeaths), tradeKills: count(match.tickRate === null ? null : scoped?.tradeKills),
        clutchWins: measurement(axes.CLUTCH.numerator, axes.CLUTCH.observedRounds, expected),
        enemiesFlashed: measurement(enemyBlinds.length || flashRounds.length ? enemyBlinds.length : null, flashRounds.length, expected),
        enemyBlindSeconds: measurement(timedBlindCount || timedRounds ? seconds : null, timedRounds, expected),
        heDamage: sum('he', 'heHits'), fireDamage: sum('fire', 'fireHits'),
        bombPlants: objective(scoped?.bomb.plants, rating.scenario === 'BOMB', 'BOMB_PLANTED'),
        bombDefuses: objective(scoped?.bomb.defuses, rating.scenario === 'BOMB', 'BOMB_DEFUSED'),
        hostageRescues: objective(hostageRescues || (measuredRounds.some(round => eventHistoryComplete(round, 'HOSTAGE_RESCUED')) ? 0 : null),
          rating.scenario === 'HOSTAGE', 'HOSTAGE_RESCUED'),
      },
      radar: playerRadar ? { normalizationVersion: 'radar-normalization@1', axes } : null,
      rating: participant?.rating && explanation?.rating ? {
        value: participant.rating.value,
        families: explanation.rating.families.map(({ family, finalAttribution }) => ({ family, finalAttribution })),
      } : null,
      awards: {
        mvp: rating.awards.mvp.playerId === null ? null : rating.awards.mvp.playerId === identity.id,
        whoRuined: rating.awards.whoRuined.playerId === null ? null : rating.awards.whoRuined.playerId === identity.id,
        evp: evp?.applicability.applicable && evpPlayer
          ? evpPlayer.status === 'AWARDED'
            ? [evpPlayer.primarySpecializationId, evpPlayer.secondarySpecializationId].filter(id => id !== null) : []
          : null,
      },
    }];
  });
  return {
    schemaVersion: 'match-publication-state@1', revision, matchId: match.matchId, state: 'PUBLISHED',
    fileSha256: match.fileSha256, uploadedAt: uploadedAt.toISOString(), playedAt: match.provenance.playedAt ?? null,
    map: match.map, quality: match.quality, policy: rating.policy, players,
  };
}

export function withProfileMultiKills(players: ProfileInputs[], rows: Pick<PlayerStyleReport['players'][number], 'playerId' | 'teamId' | 'measurements'>[]): ProfilePlayerMatch[] {
  return players.map(player => {
    const source = rows.find(row => row.playerId === player.playerId && row.teamId === player.teamId);
    const counts = Object.fromEntries(multiKillBuckets.map(({ profile, metricId }) => {
      const row = source?.measurements.find(metric => metric.metricId === metricId);
      const measured = measurement(row?.rawValue ?? null, row?.coverage.observed ?? null, row?.coverage.expected ?? 0,
        { partial: row?.availability === 'PARTIAL', notApplicable: row?.availability === 'NOT_APPLICABLE' });
      return [profile, measured];
    })) as Pick<ProfilePlayerMatch['measurements'], typeof multiKillBuckets[number]['profile']>;
    return { ...player, multiKillVersion: matchMultiKillVersion, measurements: { ...player.measurements, ...counts } };
  });
}
