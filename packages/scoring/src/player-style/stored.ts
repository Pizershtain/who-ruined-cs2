import { eventHistoryComplete, type EvpReport, type MatchAnalytics, type StoredPlayerRadarReport } from '@who-ruined/contracts';
import { storedKastRoundCount } from '@who-ruined/features';
import type { ProfileInputs } from './profile-measurements.js';
import type { ScopedEvidence } from './context.js';
import type { Measurements, Observation } from './measurements.js';

export function projectStoredAnalytics(out: Measurements, c: ScopedEvidence, analytics: MatchAnalytics | null): void {
  if (c.scope !== 'MATCH') return;
  const m = analytics?.players.find(row => row.playerId === c.playerId);
  if (!m || !analytics) return;
  const historicRounds = { unit: 'ROUNDS', expected: m.roundsPlayed, observed: null, roundIds: null } as const;
  const stored = (id: string, value: number | null | undefined, availability: 'AVAILABLE' | 'PARTIAL' | 'UNAVAILABLE', observed?: number) => {
    if (value == null || (availability === 'UNAVAILABLE' && value === 0)) return;
    out.put(id, { numerator: value, status: availability === 'AVAILABLE' ? 'AVAILABLE' : 'PARTIAL', aggregate: true,
      coverage: { ...historicRounds, observed: observed ?? null } });
  };
  if (m.roundsPlayed > 0) {
    const combatRounds = c.measured.filter(round => eventHistoryComplete(round, 'PLAYER_DEATH')).length;
    const status = combatRounds === c.match.rounds.length ? 'AVAILABLE' : 'PARTIAL';
    Object.entries({
      'kills.m2': m.kills, 'deaths.m2': m.deaths, 'assists.m2': m.assists,
      'open.kills.m2': m.openingKills, 'open.deaths.m2': m.openingDeaths, 'survival.m2': m.survivedRounds,
      'kill.context.lead.m2': analytics.availability.aliveContext === 'AVAILABLE' ? m.killsWithAdvantage : null,
      'kill.context.deficit.m2': analytics.availability.aliveContext === 'AVAILABLE' ? m.killsAtDisadvantage : null,
      ...Object.fromEntries([1, 2, 3, 4, 5].map(n => ['clutch.wins.1v' + n + '.m2', m.clutches['1v' + n] ?? (combatRounds ? 0 : null)])),
    }).forEach(([id, value]) => stored(id, value, status));
    if (c.match.tickRate !== null) Object.entries({
      'trade.kills.m2': m.tradeKills, 'trade.deaths.m2': m.deathsTraded, 'death.untraded.m2': m.untradedDeaths,
      'trade.participation.m2': m.tradeParticipation,
    }).forEach(([id, value]) => stored(id, value, status));
    const rate = (id: string, numerator: number | null, denominator: number, scale: number, partial = false) => {
      if (numerator !== null && denominator > 0) out.put(id, { numerator, denominator,
        rawValue: scale * numerator / denominator, aggregate: true, coverage: historicRounds, status: partial ? 'PARTIAL' : status });
    };
    if (m.kills !== null && m.assists !== null && m.deaths !== null) rate('kda.m2', m.kills + m.assists, m.deaths, 1);
    const unresolvedKast = m.recovery?.unresolvedKastRoundIds.length ?? 0;
    rate('kast.m2', storedKastRoundCount(m), m.roundsPlayed, 100, unresolvedKast > 0);
  }
  for (const [id, value] of Object.entries({
    'damage.enemy.m2': m.enemyDamage, 'damage.team.m2': m.teamDamage,
    'utility.damage.he.enemy.m2': m.grenades.heEnemyDamage, 'utility.damage.he.team.m2': m.grenades.heTeamDamage,
    'utility.damage.fire.enemy.m2': m.grenades.infernoEnemyDamage, 'utility.damage.fire.team.m2': m.grenades.infernoTeamDamage,
  })) stored(id, value, analytics.availability.damage);
  if (m.adr !== null && m.roundsPlayed > 0 && (m.adr > 0 || analytics.availability.damage === 'AVAILABLE')) {
    out.put('adr.m2', { numerator: m.adr * m.roundsPlayed, denominator: m.roundsPlayed, rawValue: m.adr,
      coverage: historicRounds, aggregate: true, status: m.recovery?.estimatedAdrRoundIds.length || analytics.availability.damage !== 'AVAILABLE' ? 'PARTIAL' : 'AVAILABLE' });
  }
  stored('economy.freeze.total.m2', m.economy.freezeEquipmentValueTotal, m.economy.availability, m.economy.freezeRoundsObserved ?? undefined);
  stored('economy.freeze.rounds.m2', m.economy.freezeRoundsObserved, m.economy.availability, m.economy.freezeRoundsObserved ?? undefined);
}

export function projectMeasuredProfile(out: Measurements, c: ScopedEvidence, player: ProfileInputs | undefined): void {
  if (c.scope !== 'MATCH' || !player) return;
  const { measurements } = player;
  const selected = {
    'kast.verified': { value: measurements.kast, scale: 100 },
    'combat.kpr.measured': { value: measurements.kills, scale: 1 },
    'combat.dpr.measured': { value: measurements.deaths, scale: 1 },
    'combat.apr.measured': { value: measurements.assists, scale: 1 },
    'trade.kills.m2.measured': { value: measurements.tradeKills, scale: null },
    'utility.blind.count.enemy.measured': { value: measurements.enemiesFlashed, scale: null },
  } as const;
  for (const [id, { value, scale }] of Object.entries(selected)) {
    if ((value.status !== 'AVAILABLE' && value.status !== 'PARTIAL') || value.numerator === null) continue;
    const denominator = scale === 1 ? value.observedRounds : value.denominator;
    if (scale !== null && (denominator === null || denominator <= 0)) continue;
    const coverage = { unit: 'ROUNDS', expected: value.expectedRounds, observed: value.observedRounds, roundIds: null } as const;
    out.put(id, { numerator: value.numerator, ...(denominator ? { denominator } : {}),
      rawValue: scale === null ? value.numerator : scale * value.numerator / denominator!,
      status: value.status, aggregate: true, coverage });
  }
}

export function projectRadar(out: Measurements, c: ScopedEvidence, radar: StoredPlayerRadarReport | null): void {
  if (c.scope !== 'MATCH' || radar === null) return;
  const player = radar.players.find(row => row.playerId === c.playerId);
  if (!player) return;
  const definitions = [
    { axisId: 'MULTIKILL', metricId: null, id: 'multikill.rate.fixed', rate: true },
    { axisId: 'ASSISTS', metricId: 'NON_FLASH_ASSISTS', id: 'assists.nonflash.fixed', rate: true },
    { axisId: 'CLUTCH', metricId: 'CLUTCH_POINTS', id: 'clutch.points.fixed', rate: false },
    { axisId: 'CLUTCH', metricId: 'CLUTCH_WINS', id: 'clutch.wins.fixed', rate: true },
  ] as const;
  for (const definition of definitions) {
    const axis = player.axes.find(row => row.axisId === definition.axisId);
    if (!axis || axis.availability !== 'AVAILABLE') continue;
    const numerator = definition.metricId === null
      ? axis.secondaryMetrics.reduce((total, metric) => total + (metric.value ?? 0), 0)
      : axis.secondaryMetrics.find(metric => metric.metricId === definition.metricId)?.value;
    if (typeof numerator !== 'number' || (definition.rate && axis.verifiedRounds === 0)) continue;
    const events = c.live.filter(event => axis.evidenceEventIds.includes(event.id));
    const observed = axis.verifiedRounds;
    const coverage = { unit: 'ROUNDS', observed, expected: observed, roundIds: null } as const;
    const numbers: Observation = definition.rate
      ? { numerator, denominator: observed, rawValue: 10 * numerator / observed } : { numerator };
    const roundIds = new Set(axis.evidenceRoundIds);
    const roundAnchors = c.measured.filter(round => roundIds.has(round.id)).map(round => round.id);
    out.put(definition.id, { ...numbers, coverage, aggregate: true, events,
      ...(roundAnchors.length ? { evidenceRoundIds: roundAnchors } : {}) });
  }
  if ('ratingExplanation' in player && player.ratingExplanation.availability === 'AVAILABLE') {
    const { ratingValue, families } = player.ratingExplanation;
    if (ratingValue !== null) out.put('rating.h3', { numerator: ratingValue, aggregate: true });
    for (const family of families) {
      if (family.finalAttribution !== null) out.put('rating.h3.family.' + family.family.toLowerCase(), {
        numerator: family.finalAttribution, aggregate: true,
        events: c.live.filter(event => family.sources.some(source => source.evidenceEventIds.includes(event.id))),
      });
    }
  }
}

export function projectEvp(out: Measurements, c: ScopedEvidence, evp: EvpReport | null): void {
  if (c.scope !== 'MATCH' || !evp) return;
  const award = evp.awards.find(row => row.playerId === c.playerId);
  if (award) out.put('award.evp.' + award.specializationId.toLowerCase().replaceAll('_', '-'), {
    numerator: award.achievementStrength, aggregate: true,
  });
}
