import { Inject, Injectable } from '@nestjs/common';
import {
  adaptivePlayerStyleSchema, playerStyleScopeSchema,
  type AdaptivePlayerStyle, type PlayerStyleScope,
} from '@who-ruined/contracts';
import { buildAdaptivePlayerStyles, currentMatchStyle, projectCanonicalStatistics } from '@who-ruined/scoring';
import { ApplicationError } from '../application-error.js';
import { ArtifactReaderPort, type StoredMatch } from '../ports.js';
import { StoredMatchAccess } from '../stored-match-access.js';

type MatchStyles = ReadonlyMap<PlayerStyleScope, ReadonlyMap<string, AdaptivePlayerStyle>>;
type CacheEntry = { fingerprint: string; expiresAt: number; work: Promise<MatchStyles> };
const MAX_CACHED_MATCHES = 4;
const CACHE_MS = 5 * 60_000;

@Injectable()
export class PlayerStyleQueries {
  private readonly cache = new Map<string, CacheEntry>();

  constructor(
    @Inject(ArtifactReaderPort) private readonly artifacts: ArtifactReaderPort,
    @Inject(StoredMatchAccess) private readonly matches: StoredMatchAccess,
  ) {}

  async style(matchId: string, playerId: string, scope: PlayerStyleScope): Promise<AdaptivePlayerStyle> {
    const stored = await this.matches.requireRecord(matchId);
    if (!stored.resultFilePath) throw new ApplicationError('REPORT_NOT_READY', 'Canonical match result is not ready.', 409);
    const fingerprint = JSON.stringify([stored.fileSha256, stored.resultFilePath, stored.resultSha256, stored.resultPolicyId,
      stored.resultPolicyDigest, stored.evpFilePath, stored.evpSha256, stored.evpSchemaVersion, stored.evpPolicyId, stored.evpBindingDigest]);
    let entry = this.cache.get(matchId);
    this.cache.delete(matchId);
    if (entry?.fingerprint !== fingerprint || entry.expiresAt <= Date.now()) {
      const work = this.project(stored).catch((error: unknown) => {
        if (this.cache.get(matchId)?.work === work) this.cache.delete(matchId);
        throw error;
      });
      entry = { fingerprint, expiresAt: Date.now() + CACHE_MS, work };
    }
    this.cache.set(matchId, entry);
    if (this.cache.size > MAX_CACHED_MATCHES) this.cache.delete(this.cache.keys().next().value!);
    const style = (await entry.work).get(scope)?.get(playerId);
    if (!style) throw new ApplicationError('PLAYER_NOT_FOUND', 'Player is not part of this match.', 404);
    return style;
  }

  private async project(stored: StoredMatch): Promise<MatchStyles> {
    const canonical = await this.artifacts.readCanonicalResult(stored);
    try {
      let statistics = canonical.schemaVersion === 'match-result@2' ? canonical.statistics : undefined;
      if (!statistics) {
        const evp = stored.evpFilePath ? await this.artifacts.readEvpReport(stored, canonical).catch((error: unknown) => {
          if (error instanceof ApplicationError && ['REPORT_NOT_READY', 'REPORT_CORRUPT', 'REPORT_POLICY_MISMATCH'].includes(error.code)) return null;
          throw error;
        }) : null;
        statistics = projectCanonicalStatistics(canonical, evp);
      }
      const style = canonical.schemaVersion === 'match-result@2'
        ? { ...statistics.style, MATCH: currentMatchStyle(canonical, statistics.style.MATCH) } : statistics.style;
      return new Map(playerStyleScopeSchema.options.map(scope => [scope,
        new Map(buildAdaptivePlayerStyles(style[scope]).map(player => [player.playerId, adaptivePlayerStyleSchema.parse(player)]))]));
    } catch {
      throw new ApplicationError('REPORT_CORRUPT', 'Could not verify the player style projection.', 409, { resource: 'PLAYER_STYLE' });
    }
  }
}
