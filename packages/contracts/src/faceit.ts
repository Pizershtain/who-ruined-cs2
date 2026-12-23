import { z } from 'zod';
import { profileSteamIdSchema } from './player-profiles.js';

export const faceitIdSchema = z.uuid().transform(id => id.toLowerCase());
export const faceitNicknameSchema = z.string().trim().regex(/^[A-Za-z0-9_-]{1,64}$/u);
export const faceitAvatarSchema = z.string().max(512).regex(/^https:\/\/(?:assets|cdn|distribution)\.faceit(?:-cdn)?\.com\/[a-zA-Z0-9_/.-]+$/u);
const count = z.int().nonnegative().nullable();
const percent = z.number().min(0).max(100).nullable();
export const faceitStatsSchema = z.strictObject({
  schemaVersion: z.literal('faceit-cs2@1'),
  playerId: faceitIdSchema,
  nickname: faceitNicknameSchema.nullable(),
  avatar: faceitAvatarSchema.nullable(),
  steamId: profileSteamIdSchema.nullable(),
  checkedAt: z.iso.datetime(),
  cs2: z.strictObject({
    elo: count, level: z.int().min(1).max(10).nullable(),
    matches: count, wins: count, winRate: percent, averageKd: z.number().nonnegative().nullable(),
    averageHeadshots: percent, longestWinStreak: count,
  }).nullable(),
});
export type FaceitStats = z.infer<typeof faceitStatsSchema>;
export const faceitStatusSchema = z.enum(['READY', 'NO_CS2', 'PARTIAL', 'UNAVAILABLE', 'RATE_LIMITED', 'NOT_CONFIGURED']);
export const faceitLookupSchema = z.strictObject({
  status: faceitStatusSchema,
  data: faceitStatsSchema.nullable(),
}).refine(({ status, data }) => {
  if (status === 'READY' || status === 'PARTIAL') return !!data?.cs2;
  if (status === 'NO_CS2') return data?.cs2 === null;
  return status === 'RATE_LIMITED' || data === null;
});
export type FaceitLookup = z.infer<typeof faceitLookupSchema>;
export const faceitAccountSchema = z.strictObject({
  schemaVersion: z.literal('auth-faceit@1'),
  configured: z.boolean(),
  link: z.strictObject({
    revision: z.uuid(), playerId: faceitIdSchema, verifiedAt: z.iso.datetime(),
    steamComparison: z.enum(['MATCH', 'MISMATCH', 'UNKNOWN']),
    status: faceitStatusSchema, data: faceitStatsSchema.nullable(),
    refreshAt: z.iso.datetime().nullable(),
  }).refine(link => !link.data || link.data.playerId === link.playerId).nullable(),
});
export type FaceitAccount = z.infer<typeof faceitAccountSchema>;
export const faceitStartSchema = z.strictObject({ revision: z.uuid().nullable() });
export const faceitRevisionSchema = z.strictObject({ revision: z.uuid() });
export const faceitFinishSchema = z.strictObject({ state: z.string().regex(/^[A-Za-z0-9_-]{43}$/u) });
export const faceitRedirectSchema = z.strictObject({ url: z.string().regex(/^https:\/\/accounts\.faceit\.com\/\?/u) });
