import type { MatchEvent, PlayerStyleMeasurement, PlayerStyleScope } from '@who-ruined/contracts';
import { playerStyleRegistry, type MetricDefinition } from './registry.js';

type Coverage = PlayerStyleMeasurement['coverage'];
export type Observation = {
  numerator: number;
  denominator?: number;
  rawValue?: number;
  coverage?: Coverage;
  events?: readonly Pick<MatchEvent, 'id' | 'roundId'>[];
  evidenceRoundIds?: readonly string[];
  status?: 'AVAILABLE' | 'PARTIAL';
  reason?: PlayerStyleMeasurement['reason'];
  aggregate?: boolean;
  source?: PlayerStyleMeasurement['source'];
};

const emptyCoverage: Coverage = { unit: 'ROUNDS', observed: null, expected: null, roundIds: null };
const limit = 64;
const ids = (values: Iterable<string>): string[] => [...new Set(values)].sort();
export const roundsCoverage = (roundIds: readonly string[], expected: number | null): Coverage =>
  ({ unit: 'ROUNDS', observed: roundIds.length, expected, roundIds: [...roundIds] });
export const opportunities = (observed: number, expected: number): Coverage =>
  ({ unit: 'OPPORTUNITIES', observed, expected, roundIds: null });

export function median(values: readonly number[]): number | null {
  const sorted = [...values].sort((a, b) => a - b);
  const mid = Math.floor(sorted.length / 2);
  if (!sorted.length) return null;
  return sorted.length % 2 ? sorted[mid]! : (sorted[mid - 1]! + sorted[mid]!) / 2;
}

function contributingRounds(row: Observation): string[] {
  return ids([...(row.events?.map(event => event.roundId) ?? []), ...(row.evidenceRoundIds ?? [])]);
}

// Historical reports without a full index can only supply complete positive sets.
// A truncated event list can still contain all rounds for a round-count metric.
export function legacyRoleRounds(rows: PlayerStyleMeasurement[]): Record<string, string[]> {
  const full: Record<string, string[]> = {};
  for (const row of rows) {
    if (!row.numerator) continue;
    const counted = row.metricId.startsWith('weapon.active.rounds.') || row.metricId.startsWith('role.');
    if (counted && row.coverage.roundIds?.length === row.numerator) {
      full[row.metricId] = row.coverage.roundIds;
    } else if (counted ? row.evidence.roundIds.length === row.numerator : !row.evidence.truncated) {
      full[row.metricId] = row.evidence.roundIds;
    }
  }
  return full;
}

export class Measurements {
  private readonly rows = new Map<string, Observation | { unavailable: PlayerStyleMeasurement['reason']; coverage?: Coverage; inapplicable?: boolean }>();

  unavailable(id: string, reason: PlayerStyleMeasurement['reason'], coverage?: Coverage, inapplicable = false): void {
    this.rows.set(id, { unavailable: reason, ...(coverage ? { coverage } : {}), inapplicable });
  }

  put(id: string, value: Observation): void {
    this.rows.set(id, value);
  }

  sum(id: string, value: number, events: Observation['events'], coverage: Coverage, partial = false): void {
    if (coverage.observed === 0 && !events?.length) {
      this.unavailable(id, 'SOURCE_MISSING', coverage);
      return;
    }
    this.put(id, { numerator: value, ...(events ? { events } : {}), coverage, status: partial ? 'PARTIAL' : 'AVAILABLE' });
  }

  rate(id: string, numerator: number, denominator: number, scale: number, coverage: Coverage, events?: Observation['events'], partial = false): void {
    if (denominator <= 0) {
      const observed = coverage.observed === 0 && coverage.expected !== 0;
      this.unavailable(id, observed ? 'SOURCE_MISSING' : 'NO_OPPORTUNITIES', coverage);
      return;
    }
    this.put(id, { numerator, denominator, rawValue: scale * numerator / denominator, coverage,
      ...(events ? { events } : {}), status: partial ? 'PARTIAL' : 'AVAILABLE' });
  }

  roleRounds(metrics: Iterable<string>): Record<string, string[]> {
    const rounds: Record<string, string[]> = {};
    for (const id of metrics) {
      const row = this.rows.get(id);
      if (row && !('unavailable' in row)) rounds[id] = row.numerator ? contributingRounds(row) : [];
    }
    return rounds;
  }

  finish(scope: PlayerStyleScope, definitions: readonly MetricDefinition[] = playerStyleRegistry): PlayerStyleMeasurement[] {
    return definitions.map(definition => this.measurement(definition, scope));
  }

  private measurement(definition: MetricDefinition, scope: PlayerStyleScope): PlayerStyleMeasurement {
    const row = this.rows.get(definition.id);
    const base = { metricId: definition.id, formulaVersion: definition.formulaVersion, unit: definition.unit, source: definition.source };
    const excluded = !definition.scopes.includes(scope) || (scope !== 'MATCH' && !definition.sides.includes(scope));
    const unavailable = row && 'unavailable' in row ? row : undefined;
    if (excluded || !row || unavailable || 'unavailable' in row) {
      return { ...base, rawValue: null, numerator: null, denominator: null,
        availability: excluded || unavailable?.inapplicable ? 'NOT_APPLICABLE' : 'UNAVAILABLE',
        reason: excluded ? 'OUTSIDE_SCOPE' : unavailable?.unavailable ?? (definition.implemented ? 'SOURCE_MISSING' : 'FUTURE_SOURCE'),
        coverage: excluded ? emptyCoverage : unavailable?.coverage ?? emptyCoverage,
        evidence: { kind: 'NONE', eventIds: [], roundIds: [], truncated: false } };
    }
    const eventIds = ids(row.events?.map(event => event.id) ?? []);
    const anchors = contributingRounds(row);
    const roundIds = anchors.length ? anchors : ids(row.coverage?.roundIds ?? []);
    const status = row.status ?? 'AVAILABLE';
    return { ...base, source: row.source ?? base.source, rawValue: row.rawValue ?? row.numerator, numerator: row.numerator,
      denominator: row.denominator ?? null, availability: status,
      reason: status === 'PARTIAL' ? row.reason ?? 'INCOMPLETE_OBSERVATIONS' : null,
      coverage: row.coverage ?? emptyCoverage,
      evidence: { eventIds: eventIds.slice(0, limit), roundIds: roundIds.slice(0, limit),
        kind: eventIds.length > 0 ? 'EVENTS' : roundIds.length > 0 ? 'ROUNDS' : row.aggregate ? 'AGGREGATE_ONLY' : 'NONE',
        truncated: eventIds.length > limit || roundIds.length > limit } };
  }
}
