import {
  playerRadarAxisIds,
  radarMaximums,
  type PlayerMeasurement,
  type PlayerRadarAxisId,
} from '@who-ruined/contracts';
import type { PlayerProfileHistory } from '../api.js';

export type Row = PlayerProfileHistory['matches'][number];
export type Outcome = Row['player']['outcome'];
export const metrics = ['rating', 'kd', 'adr', 'kast', 'kills', 'deaths', 'assists', 'winRate'] as const;
export type MetricId = (typeof metrics)[number];
export const axes = playerRadarAxisIds.filter((id) => id !== 'OBJECTIVES');
export type Period = 'half' | '1' | '10' | '20' | 'none';
export type Filters = { limit: number; map: string; outcome: Outcome | ''; from: string; to: string };
export const initialFilters: Filters = { limit: 0, map: '', outcome: '', from: '', to: '' };
export function sample(history: readonly Row[], f: Filters) {
  const seen = new Set<string>();
  const result = history.filter((m) => {
    if (seen.has(m.fileSha256)) return false;
    seen.add(m.fileSha256);
    const day = m.playedAt?.slice(0, 10);
    return (
      (!f.map || m.map === f.map) &&
      (!f.outcome || m.player.outcome === f.outcome) &&
      (!f.from || (!!day && day >= f.from)) &&
      (!f.to || (!!day && day <= f.to))
    );
  });
  return f.limit ? result.slice(0, f.limit) : result;
}

export function periods(rows: readonly Row[], mode: Period) {
  if (mode === 'none' || rows.length < 2) return { recent: rows, previous: [] as Row[] };
  const n = mode === 'half' ? Math.ceil(rows.length / 2) : Number(mode);
  return { recent: rows.slice(0, n), previous: rows.slice(n, n * 2) };
}

function measure(data: readonly (PlayerMeasurement | undefined)[], ratio: boolean, scale = 1) {
  let numerator = 0,
    denominator = 0,
    observed = 0,
    incomplete = false;
  const applicable = data.filter((row) => row?.status !== 'NOT_APPLICABLE').length;
  for (const row of data) {
    if (!row || row.numerator === null || (ratio && row.denominator === null)) continue;
    numerator += row.numerator;
    denominator += row.denominator ?? 0;
    observed++;
    incomplete ||= row.status === 'PARTIAL';
  }
  return {
    value: !observed || (ratio && denominator === 0) ? null : ratio ? (scale * numerator) / denominator : numerator,
    numerator: observed ? numerator : null,
    denominator: ratio && observed ? denominator : null,
    observed,
    total: data.length,
    applicable,
    partial: incomplete || observed < applicable,
  };
}
export function verifiedRounds(rows: readonly Row[]) {
  return measure(
    rows.map((row) => row.player.measurements.verifiedRounds),
    false,
  );
}
export function metric(rows: readonly Row[], id: MetricId) {
  if (id === 'rating' || id === 'winRate') {
    if (id === 'rating' && new Set(rows.filter(r => r.player.rating).map(r => r.policy.id + '/' + r.policy.digest)).size > 1)
      return measure(rows.map(() => undefined), true);
    const values = rows.flatMap(({ player }) =>
      id === 'rating'
        ? player.rating
          ? [player.rating.value]
          : []
        : player.outcome === 'UNKNOWN'
          ? []
          : [Number(player.outcome === 'WIN')],
    );
    const n = values.length,
      sum = values.reduce((a, b) => a + b, 0);
    return {
      value: n ? (sum / n) * (id === 'winRate' ? 100 : 1) : null,
      observed: n,
      total: rows.length,
      applicable: rows.length,
      numerator: n ? sum : null,
      denominator: n || null,
      partial: n < rows.length,
    };
  }
  return measure(
    rows.map((m) => m.player.measurements[id]),
    ['adr', 'kast', 'kd'].includes(id),
    id === 'kast' ? 100 : 1,
  );
}
export function axis(rows: readonly Row[], id: PlayerRadarAxisId) {
  const result = measure(
    rows.map((m) => m.player.radar?.axes[id]),
    true,
    id === 'UTILITY' || id === 'FLASH' ? 1 : 10,
  );
  return { ...result, geometry: result.value === null ? null : Math.min(1, result.value / radarMaximums[id]) };
}
export function compare(previous: readonly Row[], recent: readonly Row[], id: MetricId) {
  const before = metric(previous, id),
    after = metric(recent, id);
  const delta = before.value !== null && after.value !== null ? after.value - before.value : null;
  const direction: 'unknown' | 'up' | 'down' | 'equal' =
    delta === null ? 'unknown' : delta > 0 ? 'up' : delta < 0 ? 'down' : 'equal';
  return {
    id,
    before,
    after,
    delta,
    relative: delta !== null && before.value !== null && before.value > 0 ? (100 * delta) / before.value : null,
    direction,
    small: Math.min(before.observed, after.observed) < 5,
  };
}
export function byMap(rows: readonly Row[], sort: 'count' | 'winRate') {
  const groups = new Map<string | null, Row[]>();
  for (const row of rows) {
    const group = groups.get(row.map) ?? [];
    group.push(row);
    groups.set(row.map, group);
  }
  return [...groups]
    .map(([map, matches]) => ({ map, matches, rate: metric(matches, 'winRate') }))
    .sort(
      (a, b) =>
        (sort === 'winRate' ? (b.rate.value ?? -1) - (a.rate.value ?? -1) : 0) ||
        b.matches.length - a.matches.length ||
        (a.map ?? '').localeCompare(b.map ?? ''),
    );
}

export function sideMetrics(rows: readonly Row[], side: 'CT' | 'T') {
  const sources = rows.map(row => row.player.sides?.[side]);
  const sum = (key: 'kills' | 'deaths' | 'assists' | 'rounds' | 'adr' | 'kast') =>
    measure(sources.map(s => s?.[key]), key === 'adr' || key === 'kast', key === 'kast' ? 100 : 1);
  return { kills: sum('kills'), deaths: sum('deaths'), assists: sum('assists'), rounds: sum('rounds'),
    adr: sum('adr'), kast: sum('kast') };
}
