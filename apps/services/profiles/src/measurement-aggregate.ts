import type { ProfileAggregate, PlayerMeasurement } from '@who-ruined/contracts';

export function counters<K extends string>(keys: readonly K[]): Record<K, Aggregate> {
  return Object.fromEntries(keys.map(key => [key, new Aggregate()])) as Record<K, Aggregate>;
}

export class Aggregate {
  private numerator = 0;
  private denominator = 0;
  private observedMatches = 0;
  private applicableMatches = 0;
  private expectedRounds = 0;
  private observedRounds = 0;
  private scopeKnown = true;
  private partial = false;

  add(row: PlayerMeasurement, ratio = false): void {
    if (row.status === 'NOT_APPLICABLE') return;
    this.applicableMatches += 1;
    this.expectedRounds += row.expectedRounds;
    if (row.numerator === null || (ratio && row.denominator === null)) return;
    this.observedMatches += 1;
    this.numerator += row.numerator;
    this.denominator += row.denominator ?? 0;
    if (row.observedRounds === null) this.scopeKnown = false;
    else this.observedRounds += row.observedRounds;
    this.partial ||= row.status === 'PARTIAL';
  }

  addMatch(value: number | null, ratio = false): void {
    this.add({
      numerator: value, denominator: value !== null && ratio ? 1 : null,
      status: value === null ? 'UNAVAILABLE' : 'AVAILABLE', expectedRounds: 0, observedRounds: null,
    }, ratio);
  }

  summary(totalMatches: number, ratio = false, scale = 1): ProfileAggregate {
    const available = this.observedMatches > 0 && (!ratio || this.denominator > 0);
    return {
      status: available
        ? this.partial || this.observedMatches < this.applicableMatches ? 'PARTIAL' : 'AVAILABLE'
        : this.applicableMatches === 0 ? 'NOT_APPLICABLE' : 'UNAVAILABLE',
      value: available ? ratio ? this.numerator / this.denominator * scale : this.numerator : null,
      numerator: available ? this.numerator : null, denominator: available && ratio ? this.denominator : null,
      observedMatches: this.observedMatches, applicableMatches: this.applicableMatches, totalMatches,
      expectedRounds: this.expectedRounds, observedRounds: this.scopeKnown && this.observedMatches > 0 ? this.observedRounds : null,
    };
  }
}
