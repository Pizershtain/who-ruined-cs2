import { z } from 'zod';
import { profileSteamIdSchema } from './player-profiles.js';

export const authContractVersion = 'auth@1';
export const authErrorCodeSchema = z.enum([
  'INVALID_CREDENTIALS', 'UNAUTHENTICATED', 'SESSION_EXPIRED', 'AUTH_ORIGIN_NOT_ALLOWED',
  'RATE_LIMITED', 'AUTH_UNAVAILABLE', 'INVALID_REQUEST', 'NOT_FOUND', 'SIZE_LIMIT',
  'REQUEST_TIMEOUT', 'REQUEST_URI_TOO_LONG', 'USERNAME_TAKEN',
  'FACEIT_FLOW_INVALID', 'FACEIT_LINK_CONFLICT', 'FACEIT_UNAVAILABLE',
  'STEAM_SIGNUP_REQUIRED', 'STEAM_REAUTH_REQUIRED', 'LAST_LOGIN_METHOD',
  'STEAM_LINK_REQUIRED', 'STEAM_LINK_CONFLICT', 'STEAM_FLOW_INVALID',
]);
export type AuthErrorCode = z.infer<typeof authErrorCodeSchema>;
export const authErrorEnvelopeSchema = z.object({
  error: z.object({ code: authErrorCodeSchema, message: z.string() }),
  requestId: z.string(),
});
const usernameFormat = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9_-]{2,31}$/u);
export const authUsernameSchema = usernameFormat.transform(value => value.toLowerCase());
export const authLoginSchema = z.object({
  username: authUsernameSchema,
  password: z.string().min(1).max(1024),
}).strict();

export const authNewPasswordMinLength = 8;
export const authNewPasswordSchema = z.string().max(1024).refine(value =>
  !/[\r\n\0]/u.test(value) && Array.from(value).length >= authNewPasswordMinLength && new TextEncoder().encode(value).length <= 1024);

export const authRegistrationSchema = z.strictObject({
  username: usernameFormat,
  password: authNewPasswordSchema,
  steamId: profileSteamIdSchema.optional(),
});
export type AuthRegistrationInput = z.infer<typeof authRegistrationSchema>;

export const authUserSchema = z.object({
  id: z.uuid(),
  username: authUsernameSchema.nullable(),
  displayName: z.string().min(1).max(80),
}).strict();
export type AuthUserDto = z.infer<typeof authUserSchema>;

export const authTokensSchema = z.object({
  accessToken: z.string().min(1),
  tokenType: z.literal('Bearer'),
  expiresIn: z.number().int().positive(),
  user: authUserSchema,
}).strict();
export type AuthTokensDto = z.infer<typeof authTokensSchema>;

export const authPlayerLinkInputSchema = z.object({
  steamId: profileSteamIdSchema,
  nickname: z.string().trim().min(1).max(80).regex(/^[^\p{Cc}]+$/u),
}).strict();
export type AuthPlayerLinkInput = z.infer<typeof authPlayerLinkInputSchema>;

export const steamAvatarSchema = z.string().max(256).regex(
  /^https:\/\/avatars\.(?:(?:cdn|fastly|akamai|cloudflare)\.)?steamstatic\.com\/[a-f0-9]{40}(?:_full|_medium)?\.jpg$/u,
);
const playerLinkVersion = z.literal('auth-player-link@1');
export const authPlayerLinkSchema = z.union([
  z.object({ schemaVersion: playerLinkVersion, state: z.literal('UNLINKED') }).strict(),
  authPlayerLinkInputSchema.extend({
    schemaVersion: playerLinkVersion,
    state: z.literal('LINKED'),
    source: z.literal('MANUAL'),
    verificationStatus: z.literal('UNVERIFIED'),
  }),
  authPlayerLinkInputSchema.extend({
    schemaVersion: z.literal('auth-player-link@2'),
    state: z.literal('LINKED'),
    source: z.literal('STEAM'),
    avatarUrl: steamAvatarSchema.optional(),
    verificationStatus: z.literal('VERIFIED'),
  }),
]);
export type AuthPlayerLink = z.infer<typeof authPlayerLinkSchema>;

export const authSteamStartSchema = z.discriminatedUnion('mode', [
  z.strictObject({ mode: z.literal('LOGIN') }),
  z.strictObject({ mode: z.literal('LINK') }),
  z.strictObject({ mode: z.literal('REPLACE'), password: authLoginSchema.shape.password }),
]);
export type AuthSteamStart = z.infer<typeof authSteamStartSchema>;
export const authSteamStateSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/u);
export const authSteamFinishSchema = z.discriminatedUnion('claim', [
  z.strictObject({ state: authSteamStateSchema, claim: z.literal(false), create: z.literal(true).optional() }),
  z.strictObject({ state: authSteamStateSchema, claim: z.literal(true), accountId: z.uuid() }),
]);
export type AuthSteamFinish = z.infer<typeof authSteamFinishSchema>;
export const authAddPasswordSchema = authRegistrationSchema.pick({ username: true, password: true });
const newPasswordFields = {
  newPassword: authNewPasswordSchema,
  confirmation: authNewPasswordSchema,
};
const passwordsMatch = (input: { newPassword: string; confirmation: string }) =>
  input.newPassword === input.confirmation;
export const authPasswordChangeSchema = z.strictObject({
  currentPassword: authLoginSchema.shape.password.refine(value => new TextEncoder().encode(value).length <= 1024),
  ...newPasswordFields,
}).refine(passwordsMatch, { path: ['confirmation'] });
export const authPasswordResetSchema = z.strictObject({
  state: authSteamStateSchema,
  ...newPasswordFields,
}).refine(passwordsMatch, { path: ['confirmation'] });
export type AuthPasswordChange = z.infer<typeof authPasswordChangeSchema>;
export type AuthPasswordReset = z.infer<typeof authPasswordResetSchema>;

export const authSteamUnlinkSchema = z.strictObject({ steamId: profileSteamIdSchema, password: authLoginSchema.shape.password });
export type AuthLoginChange = z.infer<typeof authAddPasswordSchema> | z.infer<typeof authSteamUnlinkSchema>;
export const authSteamRedirectSchema = z.strictObject({
  url: z.string().regex(/^https:\/\/steamcommunity\.com\/openid\/login\?/u),
});
