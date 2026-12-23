import { readFile } from 'node:fs/promises';
import { describe, expect, it } from 'vitest';
import { matchAnalyticsResponseOpenApiSchema, matchAnalyticsResponseSchema, matchAnalyticsSchema, playerAnalyticsResponseOpenApiSchema, playerSplitsSchema } from '../src/index.js';

describe('M2 public contract', () => {
  it('accepts the committed anonymized frontend fixture', async () => {
    const fixture = JSON.parse(await readFile(new URL('../../../tests/fixtures/m2-match-analytics.json', import.meta.url), 'utf8')) as unknown;
    expect(matchAnalyticsSchema.parse(fixture).schemaVersion).toBe('m2-1');
    expect(matchAnalyticsResponseSchema.parse(fixture)).toEqual(matchAnalyticsSchema.parse(fixture));
    expect(JSON.stringify(fixture)).not.toMatch(/7656119\d{10}/);
  });
  it('keeps API splits out of the stored artifact and rejects duplicate or out-of-scope rounds', async () => {
    const fixture = matchAnalyticsSchema.parse(JSON.parse(await readFile(new URL('../../../tests/fixtures/m2-match-analytics.json', import.meta.url), 'utf8')));
    const row = { kills: 0, deaths: 1, assists: 0, headshots: 0, enemyDamage: null, adr: null, heDamage: 0, partial: true };
    const CT = { ...row, roundsPlayed: 1 };
    const T = { ...row, roundsPlayed: 1 };
    const timeline = [{ ...CT, roundId: 'r1', roundKills: 0 }, { ...T, roundId: 'r2', roundKills: 0, roundsPlayed: 2, deaths: 2 }];
    const splits = { schemaVersion: 'player-splits@1', CT, T, timeline };
    const response = { ...fixture, players: [{ ...fixture.players[0], roundsPlayed: 2, splits }] };
    expect(matchAnalyticsResponseSchema.parse(response).players[0]?.splits).toEqual(splits);
    const counts = { two: null, three: 1, four: 0, five: null };
    const displayed = { ...response.players[0], matchMultiKills: { schemaVersion: 'match-multi-kills@1', counts, partial: true } };
    const payload = { ...fixture, players: [displayed] };
    expect(matchAnalyticsResponseSchema.parse(payload).players[0]?.matchMultiKills?.counts).toEqual(counts);
    expect(matchAnalyticsSchema.parse(payload).players[0]).not.toHaveProperty('matchMultiKills');
    displayed.matchMultiKills.partial = false;
    expect(matchAnalyticsResponseSchema.safeParse(payload).success).toBe(false);
    displayed.matchMultiKills.partial = true;
    counts.three = 3;
    expect(matchAnalyticsResponseSchema.safeParse(payload).success).toBe(false);
    const multiKillsBySide = { schemaVersion: 'side-multi-kills@1', CT: null, T: { two: 0, three: 0, four: 0, five: 0 } };
    const current = { ...fixture, players: [{ ...response.players[0], multiKillsBySide }] };
    expect(matchAnalyticsResponseSchema.parse(current).players[0]?.multiKillsBySide).toEqual(multiKillsBySide);
    const mixed = { schemaVersion: 'side-multi-kills@2', CT: null, T: { two: 1, three: null, four: 0, five: null } };
    const parse = () => matchAnalyticsResponseSchema.safeParse({ ...fixture, players: [{ ...response.players[0], multiKillsBySide: mixed }] });
    expect(parse().success).toBe(true);
    mixed.schemaVersion = 'side-multi-kills@1';
    expect(parse().success).toBe(false);
    mixed.schemaVersion = 'side-multi-kills@2';
    mixed.T.four = 1;
    expect(parse().success).toBe(false);
    expect(matchAnalyticsSchema.parse(current).players[0]).not.toHaveProperty('multiKillsBySide');
    expect(matchAnalyticsResponseSchema.safeParse({ ...fixture, players: [{ ...fixture.players[0], multiKillsBySide }] }).success).toBe(false);
    expect(matchAnalyticsSchema.parse(response).players[0]).not.toHaveProperty('splits');
    expect(matchAnalyticsResponseSchema.safeParse({ ...fixture, players: [{ ...fixture.players[0], roundsPlayed: 3, splits }] }).success).toBe(false);
    expect(playerSplitsSchema.safeParse({ ...splits, timeline: [timeline[0], { ...timeline[1], roundId: 'r1' }] }).success).toBe(false);
    expect(playerSplitsSchema.safeParse({ ...splits, CT: { ...CT, roundsPlayed: 2 } }).success).toBe(false);
    expect(playerSplitsSchema.safeParse({ ...splits, T: { ...T, kills: -1 } }).success).toBe(false);
  });
  it('publishes the same optional split shape on both analytics endpoints', () => {
    const splits = { properties: { CT: { type: 'object' }, T: { type: 'object' }, timeline: { type: 'array' } } };
    expect(matchAnalyticsResponseOpenApiSchema).toMatchObject({ properties: { players: { items: { properties: { splits } } } } });
    expect(playerAnalyticsResponseOpenApiSchema).toMatchObject({ properties: { player: { properties: { splits } } } });
  });
  it('rejects omitted availability instead of silently treating unknown as zero', () => {
    expect(matchAnalyticsSchema.safeParse({ schemaVersion: 'm2-1' }).success).toBe(false);
  });
});
