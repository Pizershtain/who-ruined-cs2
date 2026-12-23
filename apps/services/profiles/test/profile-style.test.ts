import { expect, it } from 'vitest';
import { profileStyleSchema, profileStyleSourceSchema, type ProfileStyleSample, type ProfileStyleSource } from '@who-ruined/contracts';
import { ProfileStyleBuilder } from '../src/profile-style.js';

const row = (episodes: number, observed = 10, expected = observed) => ({ episodes, observed, expected });
function sample(roles: ProfileStyleSample['roles'], traits: ProfileStyleSample['traits'] = {}): ProfileStyleSource {
  return { version: 'profile-style-source@1', projectionRevision: 2, classifier: 'player-roles@1',
    scopes: { MATCH: { roles, traits }, T: { roles: {}, traits: {} }, CT: { roles: {}, traits: {} } } };
}

function history(...sources: (ProfileStyleSource | undefined)[]) {
  const builder = new ProfileStyleBuilder();
  for (const source of sources) builder.add(source);
  return profileStyleSchema.parse(builder.build()).windows;
}

const repeat = (n: number, source?: ProfileStyleSource) => Array.from({ length: n }, () => source);

it('weights episodes and trait exposure, keeps secondary roles and isolates one atypical match', () => {
  const typical = sample({ AWPer: row(6), Support: row(3), Rifler: row(0) },
    { 'weapon.active.share.awp': { numerator: 7, denominator: 10, partial: false } });
  const rare = sample({ AWPer: row(0,20), Support: row(2,20), Rifler: row(19,20) },
    { 'weapon.active.share.awp': { numerator: 0, denominator: 60, partial: true } });
  const scope = history(rare, ...repeat(4, typical)).ALL.scopes.MATCH;
  expect(scope.primary).toMatchObject({ role: 'AWPer', episodes: 24, strength: 0.4, frequency: 0.8, stability: 0.85, change: null });
  expect(scope.additional.map(r => r.role)).toEqual(['Support']);
  expect(scope.situational[0]).toMatchObject({ role: 'Rifler', frequency: 0.2 });
  expect(scope.traits['weapon.active.share.awp']?.percent).toBeCloseTo(28);
  expect(scope.traits['weapon.active.share.awp']?.partial).toBe(true);
});

it('separates side switches from repeated same-side versatility', () => {
  const source = sample({ Anchor: row(4), 'Entry Fragger': row(3) });
  source.scopes.T.roles = { 'Entry Fragger': row(3) };
  source.scopes.CT.roles = { Anchor: row(4) };
  const roles = history(...repeat(6, source)).ALL.scopes;
  expect(roles.T.primary?.role).toBe('Entry Fragger');
  expect(roles.CT.primary?.role).toBe('Anchor');
  expect(roles.MATCH.additional.map(r => r.role)).toEqual(['Entry Fragger']);
  source.scopes.T.roles = { ...source.scopes.T.roles, Support: row(4), Flex: row(7) };
  expect(history(...repeat(6, source)).ALL.scopes.T.primary?.role).toBe('Flex');
});

it('shows a real switch over equal adjacent periods without conflating the latest 10, 20 and all', () => {
  const windows = history(...repeat(10, sample({ AWPer: row(8), Rifler: row(0) })),
    ...repeat(20, sample({ AWPer: row(0), Rifler: row(5) })));
  expect(windows['10'].scopes.MATCH.primary).toMatchObject({ role: 'AWPer', change: 0, stability: 1 });
  expect(windows['20'].scopes.MATCH.availability).toBe('SITUATIONAL');
  expect(windows.ALL.scopes.MATCH.primary).toMatchObject({ role: 'Rifler', change: -0.5 });
  expect(windows.ALL.scopes.MATCH.situational[0]?.change).toBe(0.8);
});

it('does not fill missing versions, spatial gaps or incomplete histories with negative evidence', () => {
  const source = sample({ Anchor: row(3,6,10) });
  const builder = new ProfileStyleBuilder();
  builder.add(undefined);
  expect(builder.build()).toBeUndefined();
  expect(profileStyleSourceSchema.safeParse({ ...source, classifier: 'player-roles@2' }).success).toBe(false);
  expect(profileStyleSourceSchema.safeParse(sample({ Anchor: row(12) })).success).toBe(false);
  for (const input of [repeat(4,source), repeat(5,sample({ Anchor: row(2,5) })),
    repeat(8,sample({ Anchor: row(3,4,10) })), [...repeat(6), ...repeat(5,source)]]) {
    expect(history(...input).ALL.scopes.MATCH.availability).toBe('INSUFFICIENT_DATA');
  }
  const sparse = history(source,undefined,source,undefined,source,undefined,source,undefined,source);
  expect(sparse.ALL.scopes.MATCH.primary).toMatchObject({ frequency: 1, observedMatches: 5, observedRounds: 30,
    stability: null, change: null });
  expect(history(...repeat(10), ...repeat(10,source))['10'].scopes.MATCH.primary).toBeNull();
  expect(history(...repeat(5,sample({ Anchor: row(0) }))).ALL.scopes.MATCH.availability).toBe('NO_PATTERN');
});

it('reports actual ordering for each window and ignores old negative samples', () => {
  const builder = new ProfileStyleBuilder();
  const current = sample({ Support: row(3) });
  const old = sample({ Support: row(0) });
  delete old.projectionRevision;
  builder.add(old);
  expect(builder.build()).toBeUndefined();
  const recent = new ProfileStyleBuilder();
  for (let i = 0; i < 10; i++) recent.add(current, undefined, '2026-01-01T10:00:00Z');
  recent.add(old);
  const { windows } = recent.build()!;
  expect(windows.ALL.ordering).toBe('MIXED');
  expect(windows['10'].ordering).toBe('PLAYED');
  expect(windows.ALL.scopes.MATCH.primary?.frequency).toBe(1);
});
