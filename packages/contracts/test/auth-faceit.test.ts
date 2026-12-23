import { expect, it } from 'vitest';
import { faceitAccountSchema, faceitFinishSchema, faceitRedirectSchema, faceitStartSchema } from '../src/faceit.js';

const playerId = 'cc627b6f-2037-49b2-80a3-296b39354b89';
const revision = '0f16bd74-bbd9-4bfc-a708-b35b737f66f9';
const checkedAt = '2026-12-21T01:00:00.000Z';

it('accepts only a state or revision from the browser, never a self-asserted player ID or redirect', () => {
  const state = 'a'.repeat(43);
  expect(faceitStartSchema.safeParse({ revision: null }).success).toBe(true);
  expect(faceitStartSchema.safeParse({ revision, playerId }).success).toBe(false);
  expect(faceitFinishSchema.safeParse({ state }).success).toBe(true);
  expect(faceitFinishSchema.safeParse({ state, playerId }).success).toBe(false);
  expect(faceitRedirectSchema.safeParse({ url: 'https://accounts.faceit.com.example.org/?state=' + state }).success).toBe(false);
});

it('binds the dated profile to its verified ID and excludes private tokens and untrusted avatar hosts', () => {
  const data = { schemaVersion: 'faceit-cs2@1', playerId, checkedAt, cs2: null, steamId: null, nickname: null, avatar: null };
  const link = { revision, playerId, verifiedAt: checkedAt, status: 'NO_CS2', steamComparison: 'UNKNOWN', refreshAt: null, data };
  const view = { schemaVersion: 'auth-faceit@1', configured: true, link };
  expect(faceitAccountSchema.parse(view)).toEqual(view);
  for (const change of [{ playerId: revision }, { access_token: 'fixture' }, { avatar: 'https://assets.faceit.com.example.org/x' }]) {
    expect(faceitAccountSchema.safeParse({ ...view, link: { ...link, data: { ...data, ...change } } }).success).toBe(false);
  }
});
