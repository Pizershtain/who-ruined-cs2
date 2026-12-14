import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { MemoryRouter } from 'react-router-dom';
import { h3PolicyDigest, h3PolicyId, playerProfileHistorySchema, profileMetricIds, type MatchData, type PlayerMeasurement, type ProfileMetricId } from '@who-ruined/contracts';
import { MatchPlayerComparison } from './MatchPlayerComparison.js';
import { ProfilePlayerComparison } from './ProfilePlayerComparison.js';
import { readMatchComparisonSearch, resolveComparisonPair, rowWidths, writeMatchComparisonSearch } from './model.js';
import { recentProfileMatches, summarizePolicyRatings, summarizeProfileHistory } from './profile-history.js';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: 'en' },
    t: (key: string, value?: string | { defaultValue: string }) => typeof value === 'string' ? value : value?.defaultValue ?? key,
  }),
}));
vi.mock('../auth/index.js', () => ({ useAuth: () => ({ snapshot: { state: 'ANONYMOUS', user: null } }) }));

const steamId = '76561198000000001';
const recorded = (numerator: number, denominator: number | null = null, status: 'AVAILABLE' | 'PARTIAL' = 'AVAILABLE'): PlayerMeasurement => ({
  status, numerator, denominator, observedRounds: 1, expectedRounds: 1,
});
const unknown: PlayerMeasurement = { status: 'UNAVAILABLE', numerator: null, denominator: null, observedRounds: null, expectedRounds: 1 };
function fixtureMatch(n: number, outcome: 'WIN' | 'LOSS' | 'UNKNOWN' | 'DRAW', measured: Partial<Record<ProfileMetricId, PlayerMeasurement>>) {
  const timestamp = `2026-10-${String(n).padStart(2, '0')}T12:00:00Z`;
  return {
    matchId: 'synthetic-' + n, fileSha256: n.toString(16).padStart(64, '0'), uploadedAt: timestamp, playedAt: timestamp,
    map: 'de_dust2', quality: 'VALID', policy: { id: h3PolicyId, digest: h3PolicyDigest },
    player: {
      playerId: 'synthetic-player', displayName: 'Synthetic player', steamId, teamId: 'roster-1', teamLabel: 'Synthetic team',
      outcome, measurements: Object.fromEntries(profileMetricIds.map(id => [id, measured[id] ?? unknown])),
      rating: null, radar: null, awards: { mvp: null, whoRuined: null, evp: null },
    },
  };
}

describe('comparison pairs', () => {
  it('keeps distinct valid roster identities and replaces duplicate, malformed or insufficient choices', () => {
    expect(resolveComparisonPair(['a', 'b', 'sub'], 'a', 'sub')).toEqual(['a', 'sub']);
    expect(resolveComparisonPair(['a', 'b', 'sub'], 'b', 'b')).toEqual(['b', 'a']);
    expect(resolveComparisonPair(['a', 'b'], 'unrelated', 'a')).toEqual(['a', 'b']);
    expect(resolveComparisonPair(['a', 'a'])).toBeNull();
    const params = writeMatchComparisonSearch(new URLSearchParams('tab=rounds'), ['sub', 'a']);
    expect(params.get('tab')).toBe('rounds');
    expect(readMatchComparisonSearch(['a', 'b', 'sub'], params)).toEqual(['sub', 'a']);
    expect(readMatchComparisonSearch(['a', 'b', 'sub'], new URLSearchParams('compareA=sub&compareA=b&compareB=sub'))).toEqual(['a', 'sub']);
  });

  it('scales within each row, preserving confirmed zero and omitting bars for unavailable or signed data', () => {
    expect(rowWidths(20, 10)).toEqual([100, 50]);
    expect(rowWidths(0, 0)).toEqual([0, 0]);
    expect(rowWidths(null, 10)).toBeNull();
    expect(rowWidths(-1, 0)).toBeNull();
  });
});

describe('synthetic history windows', () => {
  it('weights rates by their own denominators and reports missing scopes and known results', () => {
    const history = playerProfileHistorySchema.parse({ schemaVersion: 'player-profile-history@1', steamId, nextCursor: null, matches: [
      fixtureMatch(3, 'WIN', { adr: recorded(600, 10), kast: recorded(3, 10), kd: recorded(8, 0), kills: recorded(8) }),
      fixtureMatch(2, 'DRAW', { adr: recorded(100, 2, 'PARTIAL'), kast: recorded(2, 2), kd: recorded(4, 3), kills: recorded(4) }),
      fixtureMatch(1, 'UNKNOWN', { kd: recorded(2), heDamage: recorded(0) }),
    ] });
    const summary = summarizeProfileHistory(recentProfileMatches(history, 10));
    expect(summary.matches).toBe(3);
    expect(summary.measurements.adr).toMatchObject({ value: 700 / 12, partial: true, coverage: { observed: 2, expected: 3 } });
    expect(summary.measurements.kast.value).toBeCloseTo(5 / 12 * 100);
    expect(summary.measurements.kd.value).toBe(4);
    expect(summary.measurements.verifiedRounds.value).toBeNull();
    expect(summary.measurements.heDamage).toMatchObject({ value: 0, partial: true });
    expect(summary.winRate).toMatchObject({ value: 50, coverage: { observed: 2, expected: 3 } });
    expect(summary.losses.value).toBe(0);
    expect(summary.maps.get('de_dust2')).toEqual(summary.winRate);
    expect(summarizeProfileHistory([history.matches[2]!]).winRate.value).toBeNull();
    expect(summarizeProfileHistory([history.matches[0]!]).measurements.kd.value).toBeNull();
  });

  it('takes up to 10 or 20 unique demos and partitions policy ratings by ID and digest', () => {
    const rows = Array.from({ length: 12 }, (_, index) => fixtureMatch(12 - index, 'LOSS', {}));
    const history = playerProfileHistorySchema.parse({ schemaVersion: 'player-profile-history@1', steamId,
      nextCursor: 'synthetic-cursor', matches: [rows[0], ...rows] });
    expect(recentProfileMatches(history, 10)).toHaveLength(10);
    expect(recentProfileMatches(history, 20)).toHaveLength(12);
    const scores = summarizePolicyRatings([
      { policy: { id: 'synthetic-policy', digest: 'first' }, rating: 2 },
      { policy: { id: 'synthetic-policy', digest: 'first' }, rating: null },
      { policy: { id: 'synthetic-policy', digest: 'second' }, rating: .8 },
    ]);
    expect(scores.get('synthetic-policy:first')?.measure).toMatchObject({ value: 2, partial: true });
    expect(scores.get('synthetic-policy:second')?.measure.value).toBe(.8);
  });
});

describe('synthetic comparison rendering', () => {
  it('offers two roster participants without Auth and with missing statistics', () => {
    const match: MatchData = {
      schemaVersion: '1', matchId: 'synthetic', fileSha256: 'a'.repeat(64), map: null, tickRate: null, events: [], rounds: [],
      quality: 'PARTIAL', qualityIssues: [], provenance: { parser: 'synthetic', parserVersion: 'synthetic', normalizedAt: '2026-10-01T12:00:00Z' },
      teams: [{ id: 'team-1', label: 'First roster', playerIds: ['a', 'b'] }, { id: 'team-2', label: 'Second roster', playerIds: ['sub'] }],
      players: [
        { id: 'a', displayName: 'Synthetic A', teamId: 'team-1', steamId: null },
        { id: 'b', displayName: 'Synthetic B', teamId: 'team-1', steamId: null },
        { id: 'sub', displayName: 'Synthetic substitute', teamId: 'team-2', steamId },
      ],
    };
    const html = renderToStaticMarkup(<MemoryRouter><MatchPlayerComparison match={match}/></MemoryRouter>);
    expect(html.match(/<select/g)).toHaveLength(2);
    expect(html).toContain('Synthetic substitute');
    expect(html).toContain('Not available yet');
    expect(html).not.toContain('comparison-track');
    expect(renderToStaticMarkup(<MemoryRouter><MatchPlayerComparison match={{ ...match, players: match.players.slice(0, 1) }}/></MemoryRouter>)).not.toContain('<select');
  });

  it('requires an authenticated account before loading comparison history', () => {
    const html = renderToStaticMarkup(<MemoryRouter><ProfilePlayerComparison link={undefined} initialSteamId={steamId}/></MemoryRouter>);
    expect(html).toContain('href="/login"');
    expect(html).not.toContain('<table');
  });
});
