import { expect, it } from 'vitest';
import { adaptivePlayerStyleSchema, type PlayerStyleMeasurement, type PlayerStyleReport } from '@who-ruined/contracts';
import { buildAdaptivePlayerStyles } from '../src/player-style/adaptive-radar.js';
import { playerStyleRegistry } from '../src/player-style/registry.js';

function measure(metricId: string, value: number | null, unit: PlayerStyleMeasurement['unit'], observed = 12): PlayerStyleMeasurement {
  const availability = value === null ? 'UNAVAILABLE' : observed < 12 ? 'PARTIAL' : 'AVAILABLE';
  return { metricId, formulaVersion: '1', unit, source: 'NORMALIZED_EVENTS',
    rawValue: value, numerator: value, denominator: value !== null && unit !== 'COUNT' ? observed : null,
    availability, reason: availability === 'AVAILABLE' ? null : 'SOURCE_MISSING',
    coverage: { unit: 'ROUNDS', observed, expected: 12, roundIds: null },
    evidence: { kind: 'NONE', eventIds: [], roundIds: [], truncated: false },
  };
}

function fixture(): PlayerStyleReport {
  return {
    schemaVersion: 'player-style-measurements@1', registryVersion: 'player-style-registry@1',
    matchId: 'match', scope: 'MATCH',
    sourceBinding: { canonicalVersion: 'match-result@2', analyticsVersion: 'm2-1', fileSha256: 'a'.repeat(64), publishedRevision: null },
    players: Array.from({ length: 6 }, (_, index) => ({
      playerId: 'player-' + index, teamId: index < 3 ? 'one' : 'two',
      exposure: { matchRounds: 12, scopeRounds: 12, validRounds: 12, verifiedRounds: 12, unknownSideRounds: 0 },
      measurements: [
        measure('combat.dpr.verified', [.1, .1, .4, .5, .6, .7][index]!, 'PER_ROUND'),
        measure('combat.kpr.verified', [20, 20, 18, 12, 10, 4][index]! / 12, 'PER_ROUND'),
        measure('open.duel.participation', [60, 10, 21, 12, 15, 20][index]!, 'PERCENT'),
        measure('utility.blind.seconds.enemy.m2', [4, 22, 8, 10, 11, 12][index]!, 'SECONDS'),
        measure('utility.blind.count.enemy.m2', [2, 20, 4, 6, 8, 10][index]!, 'COUNT'),
        measure('utility.damage.he.enemy.verified', 0, 'HP'),
        measure('survival.verified', index < 3 ? null : 10 * index, 'PERCENT'),
        measure('adr.verified', index === 0 ? 120 : 85 + index, 'HP_PER_ROUND', index === 0 ? 2 : 12),
      ],
    })),
  };
}

it('selects different measured axes, keeps raw values and excludes overlapping measurements', () => {
  const report = fixture();
  const results = buildAdaptivePlayerStyles(report).map(style => adaptivePlayerStyleSchema.parse(style));
  expect(buildAdaptivePlayerStyles(report)).toEqual(results);
  const [opener, flasher] = results;
  expect(opener?.axes.some(axis => axis.metricId === 'open.duel.participation')).toBe(true);
  expect(flasher?.axes.some(axis => axis.metricId.startsWith('utility.blind.'))).toBe(true);
  for (const style of results) {
    expect(style.axes.filter(axis => axis.metricId.startsWith('combat.')).length).toBeLessThanOrEqual(1);
    expect(style.axes.filter(axis => axis.metricId.startsWith('utility.blind.')).length).toBeLessThanOrEqual(1);
  }
  expect(opener?.axes).not.toEqual(flasher?.axes);
  expect(opener?.metrics.find(row => row.measurement.metricId === 'open.duel.participation')?.measurement.rawValue).toBe(60);
});

it('treats ties identically, inverts lower-is-better and distinguishes style from performance', () => {
  const report = fixture();
  for (const player of report.players) player.measurements = player.measurements.filter(row =>
    row.metricId === 'combat.dpr.verified' || row.metricId === 'open.duel.participation');
  const results = buildAdaptivePlayerStyles(report);
  const [first, second] = results;
  const find = (style: typeof first) => style?.axes.find(axis => axis.metricId === 'combat.dpr.verified');
  expect(find(first)).toEqual(find(second));
  expect(find(first)?.geometryValue).toBeCloseTo(5 * (1 - 1 / 6));
  expect(find(first)?.reason).toBe('STRENGTH');
  expect(first?.axes.find(axis => axis.metricId === 'open.duel.participation')?.reason).toBe('STYLE_HIGH');
  expect(find(results.at(-1))?.reason).toBe('WEAKNESS');
});

it('compares measured values with low coverage and rejects constant results', () => {
  const report = fixture();
  for (const [index, player] of report.players.entries()) {
    player.measurements.push(measure('combat.weapon.hp.awp', index === 0 ? 120 : 85 + index, 'HP', index === 0 ? 2 : 12));
  }
  const results = buildAdaptivePlayerStyles(report);
  const first = results[0]!;
  expect(first.metrics.find(row => row.measurement.metricId === 'combat.weapon.hp.awp')?.measurement.rawValue).toBe(120);
  expect(first.metrics.some(row => row.measurement.metricId === 'survival.verified')).toBe(false);
  for (const style of results) expect(style.axes.map(axis => axis.metricId)).not.toContain('utility.damage.he.enemy.verified');
  expect(first.axes.map(axis => axis.metricId)).toContain('combat.weapon.hp.awp');
  const small = fixture();
  small.players = small.players.slice(0, 2);
  expect(buildAdaptivePlayerStyles(small).every(style => style.axes.length > 0)).toBe(true);
});

it.each(['MATCH', 'T', 'CT'] as const)('filters only the adaptive display for %s before ranking', scope => {
  const report = fixture();
  report.scope = scope;
  const definitions = playerStyleRegistry.filter(row => row.implemented && row.radar);
  for (const [i, player] of report.players.entries()) {
    player.measurements = definitions.map(row => measure(row.id, i + 1, row.unit));
  }
  const input = structuredClone(report);
  const hidden = ['adr.verified', 'combat.weapon.kills.awp', 'combat.weapon.hp.rifle',
    'objective.bomb.defuse.m2', 'movement.speed.sampled', 'trade.delay.canonical'];
  const hints = new Map([['player-0', new Set(hidden)]]);
  const first = buildAdaptivePlayerStyles(report, undefined, hints)[0]!;
  const displayed = first.metrics.map(row => row.measurement.metricId);
  expect(displayed).toHaveLength(129);
  expect(displayed).toEqual(expect.arrayContaining(['combat.weapon.hp.awp', 'combat.weapon.kills.rifle', 'kast.canonical']));
  for (const id of hidden) expect(displayed).not.toContain(id);
  expect(first.axes).toHaveLength(8);
  for (const axis of first.axes) expect(displayed).toContain(axis.metricId);
  expect(report).toEqual(input);
});

it('displays a side chart at four rounds, keeps the catalog at three and has no match threshold', () => {
  const report = fixture();
  report.scope = 'T';
  report.players = report.players.slice(0, 2);
  for (const [index, player] of report.players.entries()) {
    player.exposure.verifiedRounds = 4 - index;
    player.measurements = [{ ...measure('combat.weapon.killshare.awp', index === 0 ? 20 : 0, 'PERCENT', 1),
      numerator: index === 0 ? 1 : 0, denominator: 5, source: index === 0 ? 'NORMALIZED_EVENTS' : 'M2' }];
  }
  const [four, three] = buildAdaptivePlayerStyles(report);
  expect(four?.axes[0]).toMatchObject({ metricId: 'combat.weapon.killshare.awp', poolSize: 2 });
  expect(three?.axes).toHaveLength(0);
  expect(three?.metrics).toHaveLength(1);
  report.scope = 'MATCH';
  report.players[0]!.exposure.verifiedRounds = 1;
  expect(buildAdaptivePlayerStyles(report)[0]?.axes).toHaveLength(1);
});
