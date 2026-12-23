import { expect, it, vi } from 'vitest';
import { FaceitMatches } from '../src/providers/faceit-matches.js';
import { ProviderHttp } from '../src/transport.js';

const id = '1-07aaf28e-9232-485f-908e-a730bea9ced4';
const provider = (request: typeof fetch, key = 'fixture') =>
  new FaceitMatches(key, new ProviderHttp(request, 1, 120, Date.now), Date.now);

it('checks the exact CS2 match and coalesces lookups across demo_url and instance lists', async () => {
  const request = vi.fn(async () => Response.json({
    match_id: id, game: 'cs2', started_at: 1700000000, demo_url: ['a', 'b'],
    instances: [{ demos: ['a'] }, { demos: ['b', 'c'] }, { demos: ['d', 'e'] }],
  }));
  const rooms = provider(request);
  const [a, b] = await Promise.all([rooms.get(id), rooms.get(id)]);
  expect(request).toHaveBeenCalledTimes(1);
  expect(a).toEqual({ matchId: id, status: 'OK', demos: ['a', 'b', 'c', 'd', 'e'], startedAt: '2023-11-14T22:13:20.000Z' });
  expect(b).toEqual(a);
});

it('distinguishes missing permission, API errors, unavailable demos and mismatched match IDs', async () => {
  const unavailable = vi.fn(async () => new Response(null, { status: 429 }));
  expect((await provider(unavailable, '').get(id)).status).toBe('FACEIT_KEY_REQUIRED');
  expect(unavailable).not.toHaveBeenCalled();
  expect((await provider(unavailable).get(id)).status).toBe('RATE_LIMITED');
  expect((await provider(async () => new Response(null, { status: 403 })).get(id)).status).toBe('ACCESS_DENIED');
  for (const match_id of [id, 'other']) {
    const rooms = provider(async () => Response.json({ match_id, game: 'cs2', demo_url: [] }));
    expect((await rooms.get(id)).status).toBe(match_id === id ? 'NOT_AVAILABLE' : 'PROVIDER_UNAVAILABLE');
  }
});
