import { uniqueProfileMatches } from '../queries.js';
import { readFileSync } from 'node:fs';
import { createInstance } from 'i18next';
import { I18nextProvider } from 'react-i18next';
import { renderToStaticMarkup } from 'react-dom/server';
import { MemoryRouter } from 'react-router-dom';
import { ProfileStylePanel } from '../ProfileStylePanel.js';
import { ProfileTrends } from '../ProfileTrends.js';
import { SideStatistics } from '../SideStatistics.js';
import { GroupedMetric, Metric } from '../metrics.js';
import { it, expect, vi } from 'vitest';
import { playerProfileHistorySchema, type PlayerMeasurement } from '@who-ruined/contracts';
import { Dashboard } from './Dashboard.js';
import { chartWindow, PerformanceRadar, PerformanceTrends } from './Charts.js';
import { sideMetrics, axis, byMap, compare, initialFilters, metric, periods, sample } from './model.js';

const fixture = JSON.parse(
  readFileSync(new URL('../../../../../../docs/examples/player-profile-mixed-data.json', import.meta.url), 'utf8'),
) as { history: unknown };
const [first, second] = playerProfileHistorySchema.parse(fixture.history).matches;
if (!first || !second) throw new Error('Two synthetic matches required');
const data = (n: number | null, d: number | null): PlayerMeasurement => ({
  status: n === null ? 'UNAVAILABLE' : 'AVAILABLE',
  numerator: n,
  denominator: d,
  observedRounds: null,
  expectedRounds: 20,
});
const rows = [first, second].map((row, i) => ({
  ...row,
  map: i ? 'de_nuke' : 'de_mirage',
  playedAt: i ? '2026-01-01T00:00:00Z' : '2026-01-21T00:00:00Z',
  player: {
    ...row.player,
    measurements: {
      ...row.player.measurements,
      adr: data(i ? 2000 : 100, i ? 20 : 2),
      kills: data(i ? 0 : 3, null),
    },
  },
}));
const i18n = createInstance();
await i18n.init({
  lng: 'ru',
  fallbackLng: 'en',
  resources: {
    ru: {
      translation: {},
      player: JSON.parse(readFileSync(new URL('../../../shared/i18n/locales/ru/player.json', import.meta.url), 'utf8')) as Record<string, string>,
      match: JSON.parse(readFileSync(new URL('../../../shared/i18n/locales/ru/match.json', import.meta.url), 'utf8')) as Record<string, string>,
    },
    en: { translation: {}, player: {}, match: {} },
  },
});
const render = (child: React.ReactNode) =>
  renderToStaticMarkup(
    <I18nextProvider i18n={i18n}>
      <MemoryRouter>{child}</MemoryRouter>
    </I18nextProvider>,
  );

it('shows only observed round counts in partial metrics and preserves the actual ratio', () => {
  const datum: PlayerMeasurement = { ...data(700, 886), expectedRounds: 887, observedRounds: 886, status: 'PARTIAL' };
  const html = render(<dl>
    <Metric label="KAST" value={79} datum={datum}/>
    <GroupedMetric label="K/D/A" data={[datum, datum, datum]}/>
  </dl>);
  expect(html.match(/886 раундов/gu)).toHaveLength(2);
  expect(html).not.toContain('887');
  expect(html).toContain('700 / 886');
  const withHint = render(<Metric label="ADR" value={79} datum={datum} hint="700 HP / 886 раундов"/>);
  expect(withHint.match(/886 раундов/gu)).toHaveLength(1);
  expect(withHint).toContain('Частичные данные');
  const mixed = render(<GroupedMetric label="K/D/A" data={[
    { ...datum, observedRounds: 1 }, { ...datum, observedRounds: 2 }, { ...datum, observedRounds: null },
  ]}/>);
  expect(mixed).toContain('1 раунд · 2 раунда · —');
});

it('weights rates by observed denominators, preserves zero, missing and partial scope', () => {
  expect(metric(rows, 'adr').value).toBeCloseTo(2100 / 22);
  expect(metric(rows, 'kills').value).toBe(3);
  expect(metric(rows.slice(1), 'kills').value).toBe(0);
  expect(metric([], 'rating').value).toBeNull();
  const a = structuredClone(rows[0]!);
  a.player.measurements.adr = data(500, null);
  expect(metric([a, rows[1]!], 'adr')).toMatchObject({ value: 100, observed: 1, total: 2, partial: true });
  a.player.measurements.adr = data(0, 0);
  expect(metric([a], 'adr').value).toBeNull();
  a.player.measurements.adr = { ...data(null, null), status: 'NOT_APPLICABLE' };
  expect(metric([a, rows[1]!], 'adr')).toMatchObject({
    value: 100,
    applicable: 1,
    observed: 1,
    total: 2,
    partial: false,
  });
});
it('plots signed H3 on the time axis, breaking lines at missing measurements and unknown dates', () => {
  const rated = (matchId: string, day: string | null, value: number | null) => ({
    ...first,
    matchId,
    playedAt: day,
    player: { ...first.player, rating: value === null ? null : { ...first.player.rating!, value } },
  });
  const a = rated('a', '2026-01-01T00:00:00Z', -2),
    b = rated('b', '2026-01-07T00:00:00Z', null),
    c = rated('c', '2026-02-01T00:00:00Z', 3);
  const chart = render(<PerformanceTrends rows={[c, b, a]} />);
  expect(chart.match(/role="img"/gu)).toHaveLength(2);
  expect(chart).toContain('>-2</text>');
  expect(chart).toContain('>3</text>');
  expect(chart).not.toContain('<line');
  expect(render(<PerformanceTrends rows={[c, a]} />)).toContain('<line');
  expect(render(<PerformanceTrends rows={[c, { ...b, playedAt: null }, a]} />)).not.toContain('<line');
  expect(compare([a], [c], 'rating')).toMatchObject({ delta: 5, relative: null, direction: 'up' });
});
it('filters before limiting and deduplicates demos, with inclusive played dates', () => {
  expect(sample([...rows, ...rows], initialFilters)).toHaveLength(2);
  expect(sample(rows, { ...initialFilters, map: 'de_nuke', limit: 1 })).toEqual([rows[1]]);
  expect(sample(rows, { ...initialFilters, from: '2026-01-21', to: '2026-01-21' })).toEqual([rows[0]]);
  expect(sample([first], { ...initialFilters, from: '2026-01-01' })).toEqual([]);
  expect(sample(rows, { ...initialFilters, outcome: 'LOSS' })).toEqual([]);
});
it('compares disjoint periods, suppresses relative change against zero and flags small samples', () => {
  const { recent, previous } = periods(rows, 'half');
  expect(compare(previous, recent, 'adr')).toMatchObject({
    delta: -50,
    relative: -50,
    direction: 'down',
    small: true,
  });
  expect(compare(previous, recent, 'kills')).toMatchObject({ delta: 3, relative: null, direction: 'up' });
  expect(compare(recent, recent, 'adr').direction).toBe('equal');
  expect(periods(rows, '10').previous).toHaveLength(0);
  expect(
    periods(
      Array.from({ length: 45 }, () => first),
      '20',
    ).previous,
  ).toHaveLength(20);
  expect(byMap(rows, 'winRate').map((g) => g.map)).toEqual(['de_mirage', 'de_nuke']);
  expect(byMap([rows[1]!, ...rows], 'count')[0]?.matches.length).toBe(2);
});
it('uses contract radar caps after pooling raw counts and keeps missing axes disconnected', () => {
  const row = structuredClone(first);
  expect(axis([{ ...row, player: { ...row.player, radar: null } }], 'FLASH').geometry).toBeNull();
  const axes = Object.fromEntries(
    ['ASSISTS', 'FLASH', 'UTILITY', 'MULTIKILL', 'ENTRY', 'OBJECTIVES', 'TRADES', 'CLUTCH'].map((k) => [
      k,
      data(4, 2),
    ]),
  ) as NonNullable<typeof row.player.radar>['axes'];
  row.player.radar = { normalizationVersion: 'radar-normalization@1', axes };
  expect(axis([row], 'ENTRY')).toMatchObject({ value: 20, geometry: 1 });
  expect(axis([row], 'FLASH')).toMatchObject({ value: 2, geometry: 0.5 });
  axes.FLASH = data(0, 2);
  expect(axis([row], 'FLASH').geometry).toBe(0);
  expect(render(<PerformanceRadar recent={[row]} previous={[]} />)).not.toContain('class="pa-b"');
  expect(render(<PerformanceRadar recent={[row]} previous={[row]} />)).toContain('class="pa-b"');
});
it('renders Russian empty, single match and undated states without synthetic chart points', () => {
  expect(render(<Dashboard history={[]} />)).toContain('В профиле пока нет');
  expect(render(<Dashboard history={[first]} />)).toContain('Доступен один матч');
  const chart = render(<PerformanceTrends rows={[first, second]} />);
  expect(chart).toContain('Нет датированных');
  expect(chart).not.toContain('class="pa-trend"');
});

it('decouples the graphics budget and the 20-row list from the filtered side population', () => {
  const side = { rounds: data(20,null), kills: data(0,null), deaths: data(null,null), assists: data(1,null),
    adr: data(100,20), kast: data(15,20) };
  const history = Array.from({ length: 10000 }, (_, i) => ({ ...rows[0]!, matchId: 'row-' + i, fileSha256: i.toString(16).padStart(64, '0'),
    player: { ...rows[0]!.player, sides: { schemaVersion: 'profile-sides@1' as const, CT: side, T: side } } }));
  const selected = sample(history, initialFilters);
  const columns = chartWindow(selected);
  expect(columns).toHaveLength(300);
  expect(columns.at(-1)).toBe(history.at(-1));
  expect(sideMetrics(selected,'CT')).toMatchObject({ adr: { numerator: 1000000, value: 5 },
    kast: { value: 75 }, kills: { value: 0 }, deaths: { value: null } });
  expect(sideMetrics(periods(selected, '10').recent, 'CT').adr.observed).toBe(10);
  const fetch = vi.fn();
  vi.stubGlobal('fetch', fetch);
  try {
    // No QueryClient or Core API is needed to show the full side population.
    const html = render(<SideStatistics side="CT" matches={selected} total={selected.length} />);
    expect(html).toContain('KAST');
    expect(html).toContain('75');
    expect(fetch).not.toHaveBeenCalled();
  } finally { vi.unstubAllGlobals(); }
});

it('does not append a page from a concurrent rebuild or mix policy means', () => {
  const history = playerProfileHistorySchema.parse(fixture.history);
  const a = { ...history, snapshot: 'a'.repeat(64) };
  expect(uniqueProfileMatches([a, a])).toEqual(history.matches);
  expect(uniqueProfileMatches([a, { ...a, snapshot: 'b'.repeat(64) }])).toEqual([]);
  const mixed = history.matches.map((row,i) => ({...row, policy: {...row.policy, digest: String(i).repeat(64)}}));
  expect(playerProfileHistorySchema.safeParse({ ...history, matches: mixed }).success).toBe(false);
  expect(metric(rows, 'adr').value).toBe(2100 / 22);
});

it('plots only the ten most recent matches in chronological order across all four trends', () => {
  const matches = Array.from({ length: 11 }, (_, i) => ({ ...rows[0]!, map: i === 10 ? 'de_dust2' : i === 0 ? 'de_nuke' : 'de_mirage' }));
  const chart = render(<ProfileTrends matches={matches}/>);
  expect(chart.match(/<li /g)).toHaveLength(40);
  expect(chart).not.toContain('Dust');
  expect(chart.indexOf('Mirage')).toBeLessThan(chart.indexOf('Nuke'));
});

it('identifies the clock used to order profile style without inventing match dates', () => {
  const panel = (ordering: 'PLAYED' | 'UPLOADED' | 'MIXED') => {
    const empty = { primary: null, additional: [], situational: [], traits: {}, availability: 'INSUFFICIENT_DATA' as const };
    const window = { ordering, matches: 3, comparisonMatches: 1, scopes: { MATCH: empty, T: empty, CT: empty } };
    return render(<ProfileStylePanel style={{ version: 'profile-style@1', source: 'profile-style-source@1',
      windows: { ALL: window, '10': window, '20': window } }} />);
  };
  expect(panel('UPLOADED')).toContain('Дата загрузки');
  expect(panel('PLAYED')).toContain('Дата игры');
  expect(panel('MIXED')).toContain('Если дата игры неизвестна');
});
