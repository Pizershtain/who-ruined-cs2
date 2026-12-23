import { QueryClient, QueryClientProvider } from '@tanstack/react-query';
import { matchBanStatusSchema, type MatchBanStatus } from '@who-ruined/contracts';
import { renderToStaticMarkup } from 'react-dom/server';
import { describe, expect, it, vi } from 'vitest';
import { PlayerBanStatus } from './BanStatus.js';
import { bansForPlayer, getMatchBanStatus, hasSanctions, retainConfirmed } from './queries.js';

vi.mock('react-i18next', () => ({
  useTranslation: () => ({
    i18n: { resolvedLanguage: 'en' },
    t: (key: string, value?: string | { defaultValue: string }) => typeof value === 'string' ? value : value?.defaultValue ?? key,
  }),
}));

// Synthetic match, account identifiers and provider outcomes.
const player = { id: 'synthetic-player', steamId: '76561198000000001' };
const checkedAt = '2026-01-15T12:00:00Z';
const fixture = matchBanStatusSchema.parse({
  schemaVersion: 'match-ban-status@1', matchId: 'synthetic-match', unverifiedPlayerIds: [],
  players: [{
    steamId: player.steamId, playerIds: [player.id],
    steam: { source: 'STEAM', status: 'BANS_FOUND', error: null, checkedAt,
      data: { vacBanned: false, vacBanCount: 0, gameBanCount: 1, daysSinceLastBan: 10 } },
    faceit: { source: 'FACEIT', status: 'PARTIAL', error: 'RATE_LIMITED', checkedAt,
      data: { playerId: '5aa84782-8d55-4762-9f62-2d59379512a8', sanctions: [{
        type: 'Temporary', reason: 'Verbal abuse', category: 'BEHAVIOR', game: 'cs2',
        startsAt: '2025-12-01T10:00:00Z', endsAt: null, active: null,
      }] } },
  }],
});

function render(client: QueryClient, person: { id: string; steamId: string | null } = player): string {
  return renderToStaticMarkup(<QueryClientProvider client={client}>
    <PlayerBanStatus matchId={fixture.matchId} player={person}/>
  </QueryClientProvider>);
}

describe('match sanctions', () => {
  it('only marks evidence tied to both roster identifiers and keeps confirmed FACEIT rows in partial responses', () => {
    expect(hasSanctions(bansForPlayer(fixture, player))).toBe(true);
    expect(hasSanctions(bansForPlayer(fixture, { ...player, id: 'another-player' }))).toBe(false);
    expect(hasSanctions(bansForPlayer(fixture, { ...player, steamId: null }))).toBe(false);
    expect(hasSanctions(bansForPlayer({ ...fixture, unverifiedPlayerIds: [player.id] }, player))).toBe(false);
    const row = fixture.players[0]!;
    expect(hasSanctions({ ...row, steam: { ...row.steam, status: 'ERROR', data: null, error: 'HTTP_ERROR', checkedAt } })).toBe(true);
  });

  it('displays the Steam game ambiguity and available FACEIT fields without a cheating verdict', () => {
    const client = new QueryClient();
    client.setQueryData(['match-ban-status', fixture.matchId], fixture);
    const html = render(client);
    expect(html).toContain('Steam did not identify the game.');
    expect(html).toContain('Verbal abuse');
    expect(html).toContain('Temporary');
    expect(html).toContain('Unknown');
    expect(html).toContain('Partial data');
    expect(html).toContain(`dateTime="${checkedAt}"`);
    expect(html).not.toMatch(/cheater|cheating/i);
    client.clear();
  });

  it('separates pending, an unverified player, provider absence, clean results and a failed request', async () => {
    const client = new QueryClient();
    expect(render(client)).toContain('Loading');
    expect(render(client, { id: player.id, steamId: null })).toContain('SteamID64 is unavailable.');
    const clean: MatchBanStatus = { ...fixture, players: [{
      steamId: player.steamId, playerIds: [player.id],
      steam: { source: 'STEAM', status: 'NO_BANS', error: null, checkedAt,
        data: { vacBanCount: 0, vacBanned: false, gameBanCount: 0, daysSinceLastBan: 0 } },
      faceit: { source: 'FACEIT', status: 'ACCOUNT_NOT_FOUND', error: null, checkedAt, data: null },
    }] };
    client.setQueryData(['match-ban-status', fixture.matchId], clean);
    expect(hasSanctions(bansForPlayer(clean, player))).toBe(false);
    expect(render(client)).toContain('No sanctions found.');
    expect(render(client)).toContain('No FACEIT account found for CS2.');
    client.clear();
    await expect(client.fetchQuery({
      queryKey: ['match-ban-status', fixture.matchId], retry: false,
      queryFn: () => Promise.reject(new Error('Synthetic gateway failure')),
    })).rejects.toThrow();
    expect(render(client)).toContain('Could not load ban information.');
    expect(render(client)).toContain('Try again');
    client.clear();
  });

  it('rejects a valid DTO bound to another match', async () => {
    const fetch = vi.spyOn(globalThis, 'fetch').mockResolvedValue(Response.json(fixture));
    try {
      await expect(getMatchBanStatus('different:match', new AbortController().signal))
        .rejects.toMatchObject({ code: 'INVALID_RESPONSE' });
      expect(fetch).toHaveBeenCalledWith('/api/v1/matches/different%3Amatch/ban-status', expect.objectContaining({ signal: expect.any(AbortSignal) }));
    } finally { fetch.mockRestore(); }
  });
});

it('retains the last Steam outcome independently of FACEIT and only for the verified binding', () => {
  const update = structuredClone(fixture);
  const row = update.players[0]!;
  row.steam = { ...row.steam, status: 'ERROR', data: null, error: 'HTTP_ERROR', checkedAt };
  const joined = retainConfirmed(retainConfirmed(fixture, update), update);
  expect(bansForPlayer(joined, player)?.previous).toEqual({ steam: fixture.players[0]!.steam });
  expect(bansForPlayer(retainConfirmed(joined, { ...update, matchId: 'other' }), player)?.previous).toBeUndefined();
  expect(bansForPlayer(retainConfirmed(joined, { ...update, unverifiedPlayerIds: [player.id] }), player)).toBeUndefined();
  row.playerIds = ['other'];
  expect(bansForPlayer(retainConfirmed(joined, update), { ...player, id: 'other' })?.previous).toBeUndefined();
});
