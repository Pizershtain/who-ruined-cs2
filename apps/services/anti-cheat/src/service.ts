import { FaceitMatches } from './providers/faceit-matches.js';
import type { FaceitBanStatus, MatchBanStatus, SteamBanStatus } from '@who-ruined/contracts';
import { BanCache } from './cache.js';
import { BanStatusRequestError, readMatchRoster } from './match-roster.js';
import { FaceitPlayers } from './providers/faceit-players.js';
import { FaceitBans, withCurrentSanctionState } from './providers/faceit.js';
import { SteamBans } from './providers/steam.js';
import { ProviderHttp } from './transport.js';

export type BanStatusConfig = {
  coreOrigin: URL;
  steamKey: string;
  faceitKey: string;
  steamTtlMs: number;
  faceitTtlMs: number;
};

export class BanStatusService {
  private readonly steamCache: BanCache<SteamBanStatus>;
  private readonly faceitCache: BanCache<FaceitBanStatus>;
  private readonly steam: SteamBans;
  private readonly faceit: FaceitBans;
  readonly rooms: FaceitMatches;
  private readonly players: FaceitPlayers;
  private readonly pendingMatches = new Map<string, Promise<MatchBanStatus>>();

  constructor(
    private readonly config: BanStatusConfig,
    private readonly fetcher: typeof fetch = fetch,
    private readonly now: () => number = Date.now,
  ) {
    this.steamCache = new BanCache(config.steamTtlMs, now);
    this.faceitCache = new BanCache(config.faceitTtlMs, now);
    this.steam = new SteamBans(config.steamKey, new ProviderHttp(fetcher, 2, 12, now), now);
    const faceitHttp = new ProviderHttp(fetcher, 6, 120, now);
    this.rooms = new FaceitMatches(config.faceitKey, faceitHttp, now);
    this.players = new FaceitPlayers(config.faceitKey, faceitHttp, now, config.faceitTtlMs);
    this.faceit = new FaceitBans(config.faceitKey, faceitHttp, now, this.players);
  }

  faceitProfile(id: string) {
    return this.players.profile(id);
  }

  forMatch(matchId: string): Promise<MatchBanStatus> {
    const pending = this.pendingMatches.get(matchId);
    if (pending) return pending;
    if (this.pendingMatches.size >= 2) {
      throw new BanStatusRequestError(429, 'REQUEST_REJECTED', 'Ban checks are busy. Try again shortly.');
    }
    const work = this.checkMatch(matchId).finally(() => this.pendingMatches.delete(matchId));
    this.pendingMatches.set(matchId, work);
    return work;
  }

  private async checkMatch(matchId: string): Promise<MatchBanStatus> {
    const { players, unverifiedPlayerIds } = await readMatchRoster(this.config.coreOrigin, matchId, this.fetcher);
    const ids = [...players.keys()];
    const [steam, faceit] = await Promise.all([
      this.steamCache.getMany(ids, missing => this.steam.lookup(missing)),
      this.faceitCache.getMany(ids, async missing => new Map(await Promise.all(
        missing.map(async id => [id, await this.faceit.lookup(id)] as const),
      ))),
    ]);
    return {
      schemaVersion: 'match-ban-status@1', matchId, unverifiedPlayerIds,
      players: [...players].map(([steamId, playerIds]) => {
        const steamStatus = steam.get(steamId);
        const faceitStatus = faceit.get(steamId);
        if (!steamStatus || !faceitStatus) throw new Error('Missing ban lookup binding');
        return { steamId, playerIds, steam: steamStatus, faceit: withCurrentSanctionState(faceitStatus, this.now()) };
      }),
    };
  }
}
