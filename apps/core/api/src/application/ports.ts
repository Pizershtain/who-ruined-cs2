import type {
  CanonicalMatchResult,
  EvpReport,
  JobStatus,
  MatchAnalytics,
  MatchArtifact,
  MatchData,
  MatchPublications,
  ParticipationSidecar,
  ReplayIndexArtifact,
  ReplayRoundArtifact,
  ReplayRoundVisuals,
  ScoringReport,
} from '@who-ruined/contracts';

export interface StoredMatch {
  id: string;
  fileSha256: string;
  map: string | null;
  status: string;
  quality: string | null;
  createdAt: Date;
  deletionState: string | null;
  deletionRequestedAt: Date | null;
  rawFilePath: string | null;
  normalizedFilePath: string | null;
  resultFilePath: string | null;
  resultSha256: string | null;
  resultPolicyId: string | null;
  resultPolicyDigest: string | null;
  evpFilePath: string | null;
  evpSchemaVersion: string | null;
  evpSha256: string | null;
  evpPolicyId: string | null;
  evpBindingDigest: string | null;
}

export interface StoredJob {
  type?: string;
  id: string;
  matchId: string;
  status: JobStatus;
  stage: JobStatus;
  createdAt: Date;
  updatedAt: Date;
  errorCode: string | null;
  errorMessage: string | null;
}

export interface DuplicateMatch extends StoredMatch {
  parseJob: { id: string; status: JobStatus } | null;
}

export interface MatchDeletionSnapshot extends StoredMatch {
  reports: Array<{ jsonFilePath: string }>;
}

// Abstract classes give each application boundary one shared TypeScript and Nest runtime token.
export abstract class MatchQueryPort {
  abstract findMatch(id: string): Promise<StoredMatch | null>;
  abstract findJob(id: string): Promise<StoredJob | null>;
  abstract listMatches(cursor: string | undefined, take: number): Promise<StoredMatch[]>;
  abstract findScoringReport(matchId: string, scoringVersion: string, configHash: string): Promise<{ jsonFilePath: string } | null>;
}

export abstract class MatchPublicationsPort {
  abstract listPublications(after: bigint): Promise<MatchPublications['events']>;
  abstract publicationState(id: string): Promise<{ revision: string; match: StoredMatch | null } | null>;
}

export interface UploadIdentity {
  fileSha256: string;
  parserVersion: string;
  normalizerVersion: string;
}

export interface ImportSource {
  provider: 'STEAM' | 'FACEIT';
  externalMatchId?: string;
  startedAt?: Date;
}

export interface UploadRegistration extends UploadIdentity {
  source?: ImportSource;
  reservationId?: string;
  matchId: string;
  jobId: string;
  originalFileName: string;
  rawFilePath: string;
}

export interface RescoreRegistration {
  jobId: string;
  matchId: string;
  scoringVersion: string;
  configHash: string;
}

export type UploadAdmissionResult =
  | { kind: 'ADMITTED' }
  | { kind: 'DUPLICATE'; match: DuplicateMatch }
  | { kind: 'DUPLICATE_DELETING' }
  | { kind: 'SOURCE_CONFLICT' }
  | { kind: 'RESERVATION_LOST' }
  | { kind: 'QUEUE_SATURATED' }
  | { kind: 'CONCURRENT_WRITE' };

export type RescoreAdmissionResult =
  | { kind: 'ADMITTED'; jobId: string }
  | { kind: 'DUPLICATE'; jobId: string }
  | { kind: 'MATCH_NOT_FOUND' }
  | { kind: 'SOURCE_UNAVAILABLE' }
  | { kind: 'QUEUE_SATURATED' }
  | { kind: 'CONCURRENT_WRITE' };

export type MatchDeletionResult =
  | { kind: 'READY'; match: MatchDeletionSnapshot }
  | { kind: 'MATCH_NOT_FOUND' }
  | { kind: 'MATCH_ACTIVE' }
  | { kind: 'CONCURRENT_WRITE' };

export type MatchDeletionCompletionResult =
  | { kind: 'COMPLETED' }
  | { kind: 'CONCURRENT_WRITE' };

export abstract class MatchCommandPort {
  abstract findUploadDuplicate(identity: UploadIdentity): Promise<DuplicateMatch | null>;
  abstract admitUploadedMatch(input: UploadRegistration, maximumQueuedJobs: number): Promise<UploadAdmissionResult>;
  abstract admitRescore(input: RescoreRegistration, maximumQueuedJobs: number): Promise<RescoreAdmissionResult>;
  abstract beginMatchDeletion(id: string, requestedAt: Date): Promise<MatchDeletionResult>;
  abstract completeMatchDeletion(id: string): Promise<MatchDeletionCompletionResult>;
}

export interface StoredMatchArtifact {
  match: MatchData;
  analytics: MatchAnalytics | null;
  statistics?: import('@who-ruined/contracts').MatchStatistics;
  statisticsScope?: import('@who-ruined/features').PlayerRoundScope;
  /** match-result@1 has counted round IDs, but no H3 round-start evidence for splits. */
  historicalBucketScope?: import('@who-ruined/features').PlayerRoundScope;
}

export abstract class ArtifactReaderPort {
  abstract readMatchArtifact(stored: StoredMatch): Promise<StoredMatchArtifact>;
  abstract readCanonicalResult(stored: StoredMatch, requireActivePolicy?: boolean): Promise<CanonicalMatchResult>;
  abstract readEvpReport(stored: StoredMatch, canonical: CanonicalMatchResult): Promise<EvpReport>;
  abstract readParticipationSidecar(artifact: MatchArtifact, rawFilePath: string | null): Promise<ParticipationSidecar>;
  abstract readScoringReport(relativePath: string): Promise<ScoringReport>;
}

export abstract class ReplayReaderPort {
  abstract readIndex(matchId: string, fileSha256: string, revision?: string): Promise<ReplayIndexArtifact | null>;
  abstract readRound(index: ReplayIndexArtifact, roundId: string): Promise<ReplayRoundArtifact>;
  abstract readRoundVisuals(index: ReplayIndexArtifact, round: ReplayRoundArtifact): Promise<ReplayRoundVisuals | null>;
}

export abstract class DemoFilePort {
  abstract parserVersion(): string;
  abstract normalizerVersion(): string;
  abstract ownedUploadPath(filePath: string): string;
  abstract hasSource2Magic(filePath: string): Promise<boolean>;
  abstract source2HeaderStatus(filePath: string): Promise<'VALID' | 'INVALID' | 'UNREADABLE'>;
  abstract storedRelativePath(filePath: string): string;
  abstract remove(filePath: string): Promise<void>;
}

export abstract class ArtifactDeletionPort {
  abstract deleteMatchFiles(matchId: string, relativeFiles: ReadonlySet<string>): Promise<void>;
}

export abstract class ApiSettingsPort {
  abstract maxQueuedJobs(): number;
  abstract participationRatingEnabled(): boolean;
}

export abstract class ClockPort {
  abstract now(): Date;
  abstract nowMilliseconds(): number;
}

export abstract class IdGeneratorPort {
  abstract create(): string;
}

export abstract class AuditLogPort {
  abstract uploadIngested(bytes: number, durationMs: number, duplicate: boolean): void;
}
