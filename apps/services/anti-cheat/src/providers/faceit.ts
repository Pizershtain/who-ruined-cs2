import type { BanLookupError, FaceitBanStatus, FaceitSanction } from '@who-ruined/contracts';
import { faceitPlayersUrl, type FaceitPlayers } from './faceit-players.js';
import { z } from 'zod';
import { failedLookup, type ProviderHttp, unconfiguredLookup } from '../transport.js';

const pageSize = 100;
const pageLimit = 3;
const date = z.iso.datetime({ offset: true });
const banSchema = z.object({
  user_id: z.uuid(),
  type: z.string().max(128).nullish(),
  reason: z.string().max(512).nullish(),
  game: z.string().max(64).nullish(),
  starts_at: date.nullish(),
  ends_at: date.nullish(),
});
const pageSchema = z.object({ items: z.array(z.unknown()).max(pageSize) });

function category(reason: string | null): FaceitSanction['category'] {
  switch (reason?.trim().toLowerCase()) {
    case 'cheating': return 'CHEATING';
    case 'verbal abuse':
    case 'toxicity':
    case 'unsportsmanlike conduct': return 'BEHAVIOR';
    default: return null;
  }
}

function normalizeBan(ban: z.infer<typeof banSchema>): FaceitSanction {
  const reason = ban.reason || null;
  return {
    type: ban.type || null, reason, category: category(reason), game: ban.game || null,
    startsAt: ban.starts_at ?? null, endsAt: ban.ends_at ?? null, active: null,
  };
}

function activeAt({ startsAt, endsAt }: FaceitSanction, now: number): boolean | null {
  if (startsAt && now < Date.parse(startsAt)) return false;
  if (endsAt && now >= Date.parse(endsAt)) return false;
  return startsAt && endsAt ? true : null;
}

export function withCurrentSanctionState(status: FaceitBanStatus, now: number): FaceitBanStatus {
  if (!status.data) return status;
  return {
    ...status,
    data: { ...status.data, sanctions: status.data.sanctions.map(ban => ({ ...ban, active: activeAt(ban, now) })) },
  };
}

export class FaceitBans {
  constructor(private readonly key: string, private readonly http: ProviderHttp, private readonly now: () => number, private readonly players: FaceitPlayers) {}

  async lookup(steamId: string): Promise<FaceitBanStatus> {
    if (!this.key) return { source: 'FACEIT', ...unconfiguredLookup };
    const signal = AbortSignal.timeout(20_000);
    const headers = { Authorization: 'Bearer ' + this.key };
    const player = await this.players.player(steamId, true, signal);
    const checkedAt = (): string => new Date(this.now()).toISOString();
    if (player.status === 'NOT_FOUND') {
      return { source: 'FACEIT', status: 'ACCOUNT_NOT_FOUND', checkedAt: checkedAt(), error: null, data: null };
    }
    if (player.status === 'ERROR') return { source: 'FACEIT', ...failedLookup(player.error, checkedAt()) };
    const playerId = player.player.player_id;
    const sanctions: FaceitSanction[] = [];
    const partial = (error: BanLookupError): FaceitBanStatus => ({
      source: 'FACEIT', status: 'PARTIAL', checkedAt: checkedAt(), error, data: { playerId, sanctions },
    });
    const url = new URL(faceitPlayersUrl + '/' + playerId + '/bans');
    url.searchParams.set('limit', String(pageSize));

    let hasInvalidRow = false;
    for (let page = 0; page < pageLimit; page++) {
      url.searchParams.set('offset', String(page * pageSize));
      const bans = await this.http.get(url, signal, headers);
      if (bans.kind !== 'OK') return partial(bans.kind === 'ERROR' ? bans.error : 'HTTP_ERROR');
      const parsed = pageSchema.safeParse(bans.json);
      if (!parsed.success) return partial('INVALID_RESPONSE');
      for (const item of parsed.data.items) {
        const row = banSchema.safeParse(item);
        if (!row.success || row.data.user_id.toLowerCase() !== playerId.toLowerCase() || (
          row.data.starts_at && row.data.ends_at && Date.parse(row.data.ends_at) < Date.parse(row.data.starts_at)
        )) {
          hasInvalidRow = true;
          continue;
        }
        sanctions.push(normalizeBan(row.data));
      }
      if (parsed.data.items.length < pageSize) {
        if (hasInvalidRow) return partial('INVALID_RESPONSE');
        return {
          source: 'FACEIT', status: sanctions.length ? 'BANS_FOUND' : 'NO_BANS',
          checkedAt: checkedAt(), error: null, data: { playerId, sanctions },
        };
      }
    }
    return partial('PAGE_LIMIT');
  }
}
