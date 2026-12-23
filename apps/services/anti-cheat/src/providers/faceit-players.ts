import {
  faceitAvatarSchema, faceitIdSchema, faceitNicknameSchema, profileSteamIdSchema,
  type BanLookupError, type FaceitLookup, type FaceitStats,
} from '@who-ruined/contracts';
import { z } from 'zod';
import { BanCache } from '../cache.js';
import type { ProviderHttp } from '../transport.js';

export const faceitPlayersUrl = 'https://open.faceit.com/data/v4/players';
const playerSchema = z.object({
  player_id: faceitIdSchema,
  nickname: faceitNicknameSchema.nullish().catch(null),
  avatar: faceitAvatarSchema.nullish().catch(null),
  steam_id_64: profileSteamIdSchema.nullish().catch(null),
  games: z.object({ cs2: z.object({
    game_player_id: profileSteamIdSchema.nullish().catch(null),
    faceit_elo: z.unknown(), skill_level: z.unknown(),
  }).nullish() }),
});
type Player = z.infer<typeof playerSchema>;
type Details = { status: 'READY'; player: Player; checkedAt: string }
  | { status: 'NOT_FOUND' } | { status: 'ERROR'; error: BanLookupError };

function metric(input: unknown, integer = false, max = Number.MAX_SAFE_INTEGER): number | null {
  const value = typeof input === 'string' && /^\d+(?:\.\d+)?$/u.test(input.trim()) ? Number(input) : input;
  return typeof value === 'number' && value >= 0 && value <= max && (!integer || Number.isSafeInteger(value)) ? value : null;
}

function snapshot({ player, checkedAt }: Extract<Details, { status: 'READY' }>, stats: Record<string, unknown>): FaceitStats {
  const game = player.games.cs2;
  const level = metric(game?.skill_level, true, 10);
  return {
    schemaVersion: 'faceit-cs2@1', playerId: player.player_id, checkedAt,
    steamId: game?.game_player_id ?? player.steam_id_64 ?? null,
    nickname: player.nickname ?? null, avatar: player.avatar ?? null,
    cs2: game ? {
      elo: metric(game.faceit_elo, true), level: level === 0 ? null : level,
      matches: metric(stats.Matches, true), wins: metric(stats.Wins, true),
      winRate: metric(stats['Win Rate %'], false, 100), averageKd: metric(stats['Average K/D Ratio']),
      averageHeadshots: metric(stats['Average Headshots %'], false, 100),
      longestWinStreak: metric(stats['Longest Win Streak'], true),
    } : null,
  };
}

// A verified ID and the CS2 Steam lookup can refer to the same player record.
// Only cache the second key after checking the original request binding.
export class FaceitPlayers {
  private readonly details: BanCache<Details>;
  private readonly profiles: BanCache<FaceitLookup>;
  constructor(private readonly key: string, private readonly http: ProviderHttp, private readonly now: () => number, ttl: number) {
    this.details = new BanCache(Math.min(ttl, 1_800_000), now);
    this.profiles = new BanCache(Math.min(ttl, 15_000), now);
  }

  async player(id: string, bySteam: boolean, signal: AbortSignal): Promise<Details> {
    const rows = await this.details.getMany([id], async () => {
      const url = new URL(faceitPlayersUrl + (bySteam ? '' : '/' + id));
      if (bySteam) {
        url.searchParams.set('game', 'cs2');
        url.searchParams.set('game_player_id', id);
      }
      const result = await this.http.get(url, signal, { Authorization: 'Bearer ' + this.key });
      const row = new Map<string, Details>();
      if (result.kind === 'ERROR') return row.set(id, { status: 'ERROR', error: result.error });
      if (result.kind === 'NOT_FOUND') return row.set(id, { status: 'NOT_FOUND' });
      const player = playerSchema.safeParse(result.json).data;
      const steam = player?.games.cs2?.game_player_id;
      if (!player || (bySteam ? steam !== id : player.player_id !== id)
        || (steam && player.steam_id_64 && player.steam_id_64 !== steam)) {
        return row.set(id, { status: 'ERROR', error: 'INVALID_RESPONSE' });
      }
      const value: Details = { status: 'READY', player, checkedAt: new Date(this.now()).toISOString() };
      const alias = bySteam ? player.player_id : steam;
      if (alias) this.details.remember(alias, value);
      return row.set(id, value);
    });
    return rows.get(id)!;
  }

  async profile(id: string): Promise<FaceitLookup> {
    if (!this.key) return { status: 'NOT_CONFIGURED', data: null };
    const profiles = await this.profiles.getMany([id], async () => new Map([[id, await this.loadProfile(id)]]));
    return profiles.get(id)!;
  }

  private async loadProfile(id: string): Promise<FaceitLookup> {
    const signal = AbortSignal.timeout(6000);
    const details = await this.player(id, false, signal);
    if (details.status !== 'READY') {
      return { status: details.status === 'ERROR' && details.error === 'RATE_LIMITED' ? 'RATE_LIMITED' : 'UNAVAILABLE', data: null };
    }
    if (!details.player.games.cs2) return { status: 'NO_CS2', data: snapshot(details, {}) };
    const result = await this.http.get(new URL(faceitPlayersUrl + '/' + id + '/stats/cs2'), signal, { Authorization: 'Bearer ' + this.key });
    const parsed = result.kind === 'OK' ? z.object({
      player_id: faceitIdSchema, game_id: z.literal('cs2'), lifetime: z.record(z.string(), z.unknown()),
    }).safeParse(result.json).data : null;
    const lifetime = parsed?.player_id === id ? parsed.lifetime : {};
    const data = snapshot(details, lifetime);
    const limited = result.kind === 'ERROR' && result.error === 'RATE_LIMITED';
    const partial = Object.values(data.cs2 ?? {}).some(value => value === null);
    return { status: limited ? 'RATE_LIMITED' : partial ? 'PARTIAL' : 'READY', data };
  }
}
