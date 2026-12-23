import type { FaceitRoom } from '@who-ruined/contracts';
import { z } from 'zod';
import { BanCache } from '../cache.js';
import type { ProviderHttp } from '../transport.js';

const links = z.array(z.string().max(8192)).max(10).nullish();
const matchSchema = z.object({
  match_id: z.string(), game: z.literal('cs2'), demo_url: links,
  instances: z.array(z.object({ demos: links })).max(32).nullish(),
  started_at: z.int().positive().nullish().catch(null),
});

export class FaceitMatches {
  private readonly cache: BanCache<FaceitRoom>;
  constructor(private readonly key: string, private readonly http: ProviderHttp, private readonly now: () => number) {
    this.cache = new BanCache(15_000, now);
  }

  async get(matchId: string): Promise<FaceitRoom> {
    const rows = await this.cache.getMany([matchId], async () => new Map([[matchId, await this.load(matchId)]]));
    return rows.get(matchId)!;
  }

  private async load(matchId: string): Promise<FaceitRoom> {
    const failure = (status: FaceitRoom['status']): FaceitRoom => ({ matchId, status, demos: [], startedAt: null });
    if (!this.key) return failure('FACEIT_KEY_REQUIRED');
    const result = await this.http.get(new URL('https://open.faceit.com/data/v4/matches/' + matchId),
      AbortSignal.timeout(6000), { Authorization: 'Bearer ' + this.key });
    if (result.kind === 'NOT_FOUND') return failure('NOT_AVAILABLE');
    if (result.kind === 'ERROR') return failure(result.error === 'RATE_LIMITED' || result.error === 'ACCESS_DENIED'
      ? result.error : 'PROVIDER_UNAVAILABLE');
    const match = matchSchema.safeParse(result.json).data;
    if (!match || match.match_id !== matchId) return failure('PROVIDER_UNAVAILABLE');
    const demos = [...new Set([...(match.demo_url ?? []), ...(match.instances ?? []).flatMap(row => row.demos ?? [])].filter(Boolean))];
    if (!demos.length) return failure('NOT_AVAILABLE');
    if (demos.length > 10) return failure('PROVIDER_UNAVAILABLE');
    const ms = (match.started_at ?? 0) * 1000;
    const startedAt = ms >= Date.UTC(2023, 0) && ms <= this.now() ? new Date(ms).toISOString() : null;
    return { matchId, status: 'OK', demos, startedAt };
  }
}
