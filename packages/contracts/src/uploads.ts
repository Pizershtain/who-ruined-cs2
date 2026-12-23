import { z } from 'zod';
import { idSchema } from './internal.js';

export const matchUploadContractVersion = 'match-upload@1';
export const uploadReuseStatuses = ['ACCEPTED', 'ANALYSIS_IN_PROGRESS', 'RESULT_READY'] as const;
export const matchUploadResultSchema = z.object({
  matchId: idSchema,
  jobId: idSchema,
  duplicate: z.boolean(),
  reuseStatus: z.enum(uploadReuseStatuses).optional(),
}).refine(result => result.reuseStatus === undefined || result.duplicate === (result.reuseStatus !== 'ACCEPTED'));
export type MatchUploadResult = z.infer<typeof matchUploadResultSchema>;

// Import progress never contains the submitted URL, a provider token or a local path.
export const steamShareLink = /^(?:steam:\/\/(?:rungame\/730\/\d+|run\/730)\/\+csgo_download_match(?:%20| ))?CSGO(?:-[a-zA-Z0-9]{5}){5}$/u;
export const importRequestSchema = z.strictObject({ links: z.array(z.string().max(8192)).min(1).max(3) });
export const importErrorSchema = z.enum([
  'INVALID_LINK', 'STEAM_GC_REQUIRED', 'FACEIT_KEY_REQUIRED', 'FACEIT_DOWNLOADS_REQUIRED',
  'EXPIRED', 'NOT_AVAILABLE', 'RATE_LIMITED', 'PROVIDER_UNAVAILABLE', 'ACCESS_DENIED',
  'TRANSFER_FAILED', 'BAD_ARCHIVE', 'INVALID_DEMO', 'SIZE_LIMIT', 'STORAGE_UNAVAILABLE',
  'QUEUE_SATURATED', 'INGEST_FAILED', 'DECODER_UNAVAILABLE', 'SOURCE_CONFLICT',
]);
export type ImportError = z.infer<typeof importErrorSchema>;
export const demoImportSchema = z.strictObject({
  schemaVersion: z.literal('demo-import@1'),
  id: z.uuid(),
  items: z.array(z.strictObject({
    line: z.int().min(1).max(3), part: z.int().min(1).max(10),
    provider: z.enum(['STEAM', 'FACEIT']).nullable(),
    state: z.discriminatedUnion('stage', [
      z.strictObject({ stage: z.enum(['CHECKING', 'RESOLVING', 'DOWNLOADING', 'UNPACKING', 'ADMITTING']) }),
      z.strictObject({ stage: z.literal('FAILED'), code: importErrorSchema }),
      z.strictObject({ stage: z.literal('ACCEPTED'), result: matchUploadResultSchema }),
    ]),
  })).min(1).max(30),
});
export type DemoImport = z.infer<typeof demoImportSchema>;
export const faceitRoomIdSchema = z.string().regex(/^1-[\da-f]{8}-(?:[\da-f]{4}-){3}[\da-f]{12}$/iu);
export const faceitRoomSchema = z.strictObject({
  status: z.enum(['OK', 'FACEIT_KEY_REQUIRED', 'NOT_AVAILABLE', 'RATE_LIMITED', 'ACCESS_DENIED', 'PROVIDER_UNAVAILABLE']),
  matchId: faceitRoomIdSchema, startedAt: z.iso.datetime().nullable(), demos: z.array(z.string().max(8192)).max(10),
});
export type FaceitRoom = z.infer<typeof faceitRoomSchema>;
