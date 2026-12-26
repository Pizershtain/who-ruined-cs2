import { describe, expect, it } from 'vitest';
import {
  authAddPasswordSchema, authLoginSchema, authPlayerLinkSchema, authRegistrationSchema, authSteamFinishSchema, authSteamUnlinkSchema,
} from '../src/auth.js';

const steamId = '76561197960265801';
const state = 's'.repeat(43);
const accountId = 'cc627b6f-2037-49b2-80a3-296b39354b89';

describe('Local passwords', () => {
  it.each([
    ['a', 7, false], ['a', 8, true], ['a', 11, true], ['a', 12, true],
    ['a', 1024, true], ['a', 1025, false],
    ['😃', 7, false], ['😃', 8, true], ['😃', 256, true], ['😃', 257, false],
  ] as const)('checks Unicode length and UTF-8 bytes for %s repeated %i times', (symbol, count, valid) => {
    const input = { username: 'test-user', password: symbol.repeat(count) };
    for (const schema of [authRegistrationSchema, authAddPasswordSchema]) {
      expect(schema.safeParse(input).success).toBe(valid);
    }
  });

  it('still rejects forbidden characters and keeps existing login independent of signup rules', () => {
    const username = 'test-user';
    for (const character of ['\r', '\n', '\0']) {
      const input = { username, password: '12345678' + character };
      expect(authRegistrationSchema.safeParse(input).success).toBe(false);
      expect(authAddPasswordSchema.safeParse(input).success).toBe(false);
    }
    expect(authLoginSchema.safeParse({ username, password: 'fixture' }).success).toBe(true);
  });
});

describe('Steam account boundaries', () => {
  it('distinguishes login, explicit signup and account-bound consent', () => {
    for (const action of [{ claim: false }, { claim: false, create: true }, { claim: true, accountId }]) {
      expect(authSteamFinishSchema.safeParse({ state, ...action }).success).toBe(true);
    }
    for (const action of [{ claim: true }, { claim: true, create: true, accountId }, { claim: false, steamId },
      { claim: false, accountId }, { claim: false, create: 'yes' }]) {
      expect(authSteamFinishSchema.safeParse({ state, ...action }).success).toBe(false);
    }
  });

  it('keeps strict historical links and accepts only trusted Steam avatar URLs on verified links', () => {
    const link = { schemaVersion: 'auth-player-link@2', steamId, nickname: 'Test', state: 'LINKED', source: 'STEAM', verificationStatus: 'VERIFIED' };
    const manual = { ...link, schemaVersion: 'auth-player-link@1', source: 'MANUAL', verificationStatus: 'UNVERIFIED' };
    const avatarUrl = 'https://avatars.steamstatic.com/' + 'a'.repeat(40) + '_full.jpg';
    for (const input of [link, manual, { ...link, avatarUrl }]) expect(authPlayerLinkSchema.parse(input)).toEqual(input);
    for (const input of [{ ...manual, avatarUrl }, { ...link, avatarUrl: avatarUrl.replace('.com/', '.com.example.org/') },
      { ...link, avatarUrl: 'javascript:example()' }]) expect(authPlayerLinkSchema.safeParse(input).success).toBe(false);
  });

  it('uses the registration policy for credentials and requires the expected SteamID to unlink', () => {
    const credentials = { username: 'test-user', password: 'synthetic-password' };
    expect(authAddPasswordSchema.parse(credentials)).toEqual(credentials);
    expect(authAddPasswordSchema.safeParse({ ...credentials, password: 'short' }).success).toBe(false);
    expect(authAddPasswordSchema.safeParse({ ...credentials, steamId }).success).toBe(false);
    expect(authSteamUnlinkSchema.safeParse({ password: credentials.password }).success).toBe(false);
    expect(authSteamUnlinkSchema.safeParse({ steamId, password: credentials.password }).success).toBe(true);
  });
});
