import { AsyncLocalStorage } from 'node:async_hooks';
import { createHash } from 'node:crypto';
import { Inject, Injectable } from '@nestjs/common';
import type { MatchData } from '@who-ruined/contracts';
import { ApplicationError } from './application-error.js';
import {
  ArtifactReaderPort,
  MatchQueryPort,
  type StoredMatch,
  type StoredMatchArtifact,
} from './ports.js';

// Bound at the actual pointer read, including Player Style cache hits. Never re-read after I/O.
export const publicationObserver = new AsyncLocalStorage<(fingerprint: string) => void>();

export function publicationFingerprint(record: StoredMatch): string {
  return createHash('sha256').update(JSON.stringify([record.id, record.fileSha256, record.resultSha256,
    record.resultPolicyId, record.resultPolicyDigest, record.evpSha256, record.evpBindingDigest])).digest('hex');
}

@Injectable()
export class StoredMatchAccess {
  constructor(
    @Inject(MatchQueryPort) private readonly matches: MatchQueryPort,
    @Inject(ArtifactReaderPort) private readonly artifacts: ArtifactReaderPort,
  ) {}

  async requireRecord(id: string): Promise<StoredMatch> {
    const stored = await this.matches.findMatch(id);
    if (!stored || stored.deletionState) throw new ApplicationError('MATCH_NOT_FOUND', 'Матч не найден.', 404);
    if (stored.resultSha256 && stored.resultFilePath) publicationObserver.getStore()?.(publicationFingerprint(stored));
    return stored;
  }

  async load(id: string): Promise<StoredMatchArtifact> {
    return this.artifacts.readMatchArtifact(await this.requireRecord(id));
  }

  async match(id: string): Promise<MatchData> {
    return (await this.load(id)).match;
  }
}
