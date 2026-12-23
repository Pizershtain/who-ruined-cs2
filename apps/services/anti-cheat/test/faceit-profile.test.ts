import { randomUUID } from 'node:crypto';
import { expect, it } from 'vitest';
import { faceitLookupSchema } from '@who-ruined/contracts';
import { FaceitPlayers } from '../src/providers/faceit-players.js';
import { ProviderHttp } from '../src/transport.js';

const id = randomUUID();
const steam = '76561197960265801';
const player = {
  player_id: id, nickname: 'Fixture', steam_id_64: steam, avatar: 'https://assets.faceit-cdn.com/avatars/fixture',
  games: { cs2: { game_player_id: steam, faceit_elo: 1754, skill_level: 8 } },
};
function fixture(fetcher: typeof fetch, key = 'fixture') {
  let clock = Date.now();
  const now = () => clock;
  return { players: new FaceitPlayers(key, new ProviderHttp(fetcher, 6, 120, now), now, 30_000),
    advance: (ms: number) => { clock += ms; } };
}

it('shares player lookups with bans, coalesces profile reads and refreshes CS2 lifetime stats', async () => {
  let calls = 0;
  let elo = 1754;
  const { players, advance } = fixture(async (url, init) => {
    calls++;
    expect(new Headers(init?.headers).get('authorization')).toBe('Bearer fixture');
    if (String(url).endsWith('/stats/cs2')) return Response.json({ player_id: id, game_id: 'cs2', lifetime: {
      Matches: '30', Wins: 0, 'Win Rate %': '0', 'Average K/D Ratio': '0.95',
      'Average Headshots %': '51', 'Longest Win Streak': '0',
    } });
    return Response.json({ ...player, games: { cs2: { ...player.games.cs2, faceit_elo: elo } } });
  });
  await players.player(steam, true, AbortSignal.timeout(1000));
  const [a, b] = await Promise.all([players.profile(id), players.profile(id)]);
  expect(faceitLookupSchema.parse(a)).toEqual(b);
  expect(a).toMatchObject({ status: 'READY', data: { steamId: steam, cs2: {
    elo, level: 8, wins: 0, winRate: 0, averageKd: 0.95, averageHeadshots: 51, matches: 30,
  } } });
  expect(calls).toBe(2);
  advance(30_001);
  elo = 1802;
  expect((await players.profile(id)).data?.cs2?.elo).toBe(elo);
  expect(calls).toBe(4);
});

it('distinguishes no CS2 game, inaccessible data and missing API key', async () => {
  const absent = fixture(async () => Response.json({ ...player, games: {} }));
  expect(await absent.players.profile(id)).toMatchObject({ status: 'NO_CS2', data: { steamId: steam, cs2: null } });
  const denied = fixture(async () => new Response(null, { status: 403 }));
  expect(await denied.players.profile(id)).toEqual({ status: 'UNAVAILABLE', data: null });
  const disabled = fixture(async () => { throw new Error('unexpected network'); }, '');
  expect((await disabled.players.profile(id)).status).toBe('NOT_CONFIGURED');
});

it('never joins conflicting IDs and does not invent missing or out-of-range values', async () => {
  const wrong = fixture(async () => Response.json({ ...player, steam_id_64: '76561197960265802' }));
  expect((await wrong.players.profile(id)).data).toBeNull();
  const partial = fixture(async url => Response.json(String(url).endsWith('/stats/cs2')
    ? { game_id: 'cs2', player_id: randomUUID(), lifetime: { Matches: 500 } }
    : { ...player, games: { cs2: { skill_level: 11 } } }));
  expect(await partial.players.profile(id)).toMatchObject({ status: 'PARTIAL', data: { cs2: { matches: null, level: null, elo: null } } });
});

it('honours Retry-After across lookups without losing the known ELO', async () => {
  let calls = 0;
  const { players, advance } = fixture(async () => ++calls === 1 ? Response.json(player)
    : new Response(null, { status: 429, headers: { 'Retry-After': '60' } }));
  expect(await players.profile(id)).toMatchObject({ status: 'RATE_LIMITED', data: { cs2: { elo: 1754, matches: null } } });
  advance(20_000);
  expect((await players.profile(id)).status).toBe('RATE_LIMITED');
  expect(calls).toBe(2);
});
