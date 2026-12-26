import { hash, verify } from '@node-rs/argon2';
import { replaceLocalPassword } from './local-users.js';
import { authPasswordChangeSchema, authPasswordResetSchema, type AuthPasswordChange, type AuthPasswordReset } from '@who-ruined/contracts';
import { authNewPasswordSchema, authUsernameSchema, type AuthPlayerLink, type AuthPlayerLinkInput, type AuthRegistrationInput, type AuthSteamFinish, type AuthLoginChange, type AuthTokensDto, type AuthUserDto } from '@who-ruined/contracts';
import { Prisma, type PrismaClient } from '../generated/client/index.js';
import { FaceitAccounts } from './faceit-accounts.js';
import { AuthFault } from './fault.js';
import type { AuthConfig } from './runtime.js';
import { newRefreshToken, secretDigest, signAccess, tokenKeyId, verifyAccess } from './tokens.js';
import type { KeyObject } from 'node:crypto';
import { readSteamFlowKey, steamCallback, steamFlowLifetime, steamProfile, steamSignIn, verifySteamAssertion } from './steam-openid.js';

const userInclude = { password: { select: { username: true } } } as const;
type User = Prisma.AuthUserGetPayload<{ include: typeof userInclude }>;
type Session = Pick<Prisma.AuthSessionGetPayload<object>, 'id' | 'expiresAt' | 'idleExpiresAt' | 'revokedAt'>;
type Keys = { privateKey: KeyObject; publicKey: KeyObject };
const inSeconds = (date: Date) => Math.floor(date.getTime() / 1000);
const later = (date: Date, seconds: number) => new Date(date.getTime() + seconds * 1000);
const usable = (session: Session, now: Date) => !session.revokedAt && session.expiresAt > now && session.idleExpiresAt > now;

function publicUser(user: User): AuthUserDto {
  return { id: user.id, displayName: user.displayName, username: user.password?.username ?? null };
}

const unlinkedPlayer = { schemaVersion: 'auth-player-link@1', state: 'UNLINKED' } as const;
const playerLinkFields = { avatarUrl: true, steamId: true, nickname: true, source: true, verificationStatus: true } as const;
const registrationsPerIpPerMinute = 5;
const steamProvider = 'steam';

function steamIdentity(steamId: string) {
  return { provider_providerUserId: { provider: steamProvider, providerUserId: steamId } };
}

async function lockSteamIdentity(tx: Prisma.TransactionClient, steamId: string) {
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(${steamId}::bigint)`;
}

function playerLinkDto(link: Pick<Prisma.AuthPlayerLinkGetPayload<object>, keyof typeof playerLinkFields>): AuthPlayerLink {
  const { steamId, nickname, verificationStatus } = link;
  return verificationStatus === 'VERIFIED'
    ? { schemaVersion: 'auth-player-link@2', state: 'LINKED', steamId, nickname, source: 'STEAM', verificationStatus, ...(link.avatarUrl && { avatarUrl: link.avatarUrl }) }
    : { schemaVersion: 'auth-player-link@1', state: 'LINKED', steamId, nickname, source: 'MANUAL', verificationStatus };
}

export type Issued = { body: AuthTokensDto; refreshToken: string; cookieUntil: Date };

async function countAttempt(tx: Prisma.TransactionClient, key: string) {
  const [row] = await tx.$queryRaw<Array<{ attempts: number; retryAfter: number }>>`
    INSERT INTO "AuthLoginLimit" AS limits ("key", "attempts", "expiresAt")
    VALUES (${secretDigest(key)}, 1, date_trunc('minute', now()) + interval '1 minute')
    ON CONFLICT ("key") DO UPDATE SET
      "attempts" = CASE WHEN limits."expiresAt" < EXCLUDED."expiresAt" THEN 1 ELSE LEAST(limits."attempts" + 1, 101) END,
      "expiresAt" = GREATEST(limits."expiresAt", EXCLUDED."expiresAt")
    RETURNING "attempts", GREATEST(1, CEIL(extract(epoch from ("expiresAt" - now()))))::int AS "retryAfter"`;
  if (!row) throw new AuthFault('AUTH_UNAVAILABLE');
  return row;
}

export class AuthService {
  readonly faceit: FaceitAccounts;
  private readonly issuer: string;

  private constructor(
    private readonly db: PrismaClient, private readonly config: AuthConfig, private readonly keys: Keys,
    private readonly kid: string, private readonly dummyHash: string, private readonly now: () => Date,
    private readonly argon: { inUse: number }, private readonly providerFetch: typeof fetch,
  ) {
    this.faceit = new FaceitAccounts(db, config, (token, tx) => this.activeSession(token, tx), now, providerFetch);
    this.issuer = new URL('/api/v1/auth', config.origin).href;
  }

  static async create(db: PrismaClient, config: AuthConfig, keys: Keys, now = () => new Date(), providerFetch = fetch): Promise<AuthService> {
    return new AuthService(db, config, keys, await tokenKeyId(keys.publicKey), await hash(newRefreshToken(), config.passwordCost), now, { inUse: 0 }, providerFetch);
  }

  forLoopback(config: AuthConfig): AuthService {
    return new AuthService(this.db, config, this.keys, this.kid, this.dummyHash, this.now, this.argon, this.providerFetch);
  }

  async authenticateWithPassword(username: string, password: string, ip: string): Promise<Issued> {
    const credential = await this.verifyPassword(username, password, ip);
    return this.issueTokens(credential.userId, credential.passwordHash);
  }

  private async verifyPassword(username: string, password: string, ip: string) {
    const limit = await this.db.$transaction(async tx => {
      const source = await countAttempt(tx, 'ip:' + ip);
      if (source.attempts > this.config.perIp) return source.retryAfter;
      const account = await countAttempt(tx, 'username:' + username);
      return account.attempts > this.config.perUsername ? account.retryAfter : null;
    });
    if (limit !== null) throw new AuthFault('RATE_LIMITED', limit);
    if (this.argon.inUse >= this.config.argonSlots) throw new AuthFault('RATE_LIMITED', 1);
    this.argon.inUse++;
    try {
      const credential = await this.db.authPassword.findUnique({ where: { username }, include: { user: true } });
      const valid = await verify(credential?.passwordHash ?? this.dummyHash, password);
      if (!valid || credential?.user.status !== 'ACTIVE') throw new AuthFault('INVALID_CREDENTIALS');
      return credential;
    } finally {
      this.argon.inUse--;
    }
  }

  async register(input: AuthRegistrationInput, ip: string): Promise<Issued> {
    return this.withNewPassword(input, ip, (username, passwordHash) => {
      const steamId = input.steamId;
      return this.db.$transaction(async tx => {
        if (steamId) {
          await lockSteamIdentity(tx, steamId);
          await this.assertSteamIdUnverified(tx, steamId);
        }
        const user = await tx.authUser.create({
          data: {
            displayName: input.username,
            password: { create: { username, passwordHash } },
            ...(steamId ? { playerLink: { create: { steamId, nickname: input.username } } } : {}),
          },
          include: userInclude,
        });
        return this.startSession(tx, user);
      });
    });
  }

  private async withNewPassword(
    input: Pick<AuthRegistrationInput, 'username' | 'password'>, ip: string,
    save: (username: string, passwordHash: string) => Promise<Issued>,
  ) {
    if (!authNewPasswordSchema.safeParse(input.password).success) throw new AuthFault('INVALID_REQUEST');
    const source = await countAttempt(this.db, 'register:ip:' + ip);
    if (source.attempts > Math.min(registrationsPerIpPerMinute, this.config.perIp)) {
      throw new AuthFault('RATE_LIMITED', source.retryAfter);
    }
    try {
      const username = authUsernameSchema.parse(input.username);
      const passwordHash = await this.hashPassword(input.password);
      return await save(username, passwordHash);
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002'
        && Array.isArray(error.meta?.target) && error.meta.target.includes('username')) {
        throw new AuthFault('USERNAME_TAKEN');
      }
      throw error;
    }
  }

  private async hashPassword(password: string) {
    if (this.argon.inUse >= this.config.argonSlots) throw new AuthFault('RATE_LIMITED', 1);
    this.argon.inUse++;
    try {
      return await hash(password, this.config.passwordCost);
    } finally {
      this.argon.inUse--;
    }
  }

  async changePassword(accessToken: string, input: AuthPasswordChange, ip: string) {
    if (!authPasswordChangeSchema.safeParse(input).success) throw new AuthFault('INVALID_REQUEST');
    const session = await this.activeSession(accessToken);
    if (!session.user.password) throw new AuthFault('INVALID_CREDENTIALS');
    const credential = await this.verifyPassword(session.user.password.username, input.currentPassword, ip);
    const hash = await this.hashPassword(input.newPassword);
    await this.db.$transaction(async tx => {
      const current = await this.activeSession(accessToken, tx);
      const password = await tx.authPassword.findUnique({ where: { userId: current.userId } });
      if (current.userId !== credential.userId || password?.passwordHash !== credential.passwordHash) {
        throw new AuthFault('INVALID_CREDENTIALS');
      }
      await replaceLocalPassword(tx, current.userId, hash, this.now());
    });
  }

  async changeLogin(accessToken: string, input: AuthLoginChange, ip: string, refreshToken: string | null): Promise<Issued> {
    if (!refreshToken) throw new AuthFault('UNAUTHENTICATED');
    const session = await this.activeSession(accessToken);
    const lockSession = async (tx: Prisma.TransactionClient) => {
      const current = await this.activeSession(accessToken, tx);
      const token = await tx.authRefreshToken.findUnique({ where: { digest: this.refreshDigest(refreshToken) } });
      if (!token || token.usedAt || token.sessionId !== current.id) throw new AuthFault('UNAUTHENTICATED');
      return current;
    };
    if ('username' in input) {
      this.requireRecentSteam(session);
      return this.withNewPassword(input, ip, (username, passwordHash) => this.db.$transaction(async tx => {
        const current = await lockSession(tx);
        this.requireRecentSteam(current);
        const identity = await tx.authExternalIdentity.findFirst({ where: { userId: current.userId, provider: steamProvider } });
        if (!identity) throw new AuthFault('STEAM_LINK_CONFLICT');
        await tx.authPassword.create({ data: { userId: current.userId, username, passwordHash } });
        return this.replaceSessions(tx, { ...current.user, password: { username } });
      }));
    }

    if (!session.user.password) throw new AuthFault('LAST_LOGIN_METHOD');
    const credential = await this.verifyPassword(session.user.password.username, input.password, ip);
    return this.db.$transaction(async tx => {
      await lockSteamIdentity(tx, input.steamId);
      const { user, userId } = await lockSession(tx);
      const password = await tx.authPassword.findUnique({ where: { userId } });
      if (!password || credential.userId !== userId || password.passwordHash !== credential.passwordHash) {
        throw new AuthFault('INVALID_CREDENTIALS');
      }
      const removed = await tx.authExternalIdentity.deleteMany({
        where: { userId, provider: steamProvider, providerUserId: input.steamId },
      });
      const link = await tx.authPlayerLink.deleteMany({
        where: { userId, steamId: input.steamId, verificationStatus: 'VERIFIED', source: 'STEAM' },
      });
      if (removed.count !== 1 || link.count !== 1) throw new AuthFault('STEAM_LINK_CONFLICT');
      return this.replaceSessions(tx, user);
    });
  }

  private requireRecentSteam(session: { user: User; steamVerifiedAt: Date | null }) {
    if (session.user.password) throw new AuthFault('STEAM_LINK_CONFLICT');
    if (!session.steamVerifiedAt || later(session.steamVerifiedAt, steamFlowLifetime) <= this.now()) {
      throw new AuthFault('STEAM_REAUTH_REQUIRED');
    }
  }

  private async replaceSessions(tx: Prisma.TransactionClient, user: User, steamVerifiedAt: Date | null = null) {
    await tx.authSteamFlow.deleteMany({ where: { recovery: true, userId: user.id } });
    await tx.authSession.updateMany({ where: { userId: user.id, revokedAt: null }, data: { revokedAt: this.now() } });
    return this.startSession(tx, user, steamVerifiedAt);
  }

  private async assertSteamIdUnverified(tx: Prisma.TransactionClient, steamId: string) {
    if (await tx.authExternalIdentity.findUnique({ where: steamIdentity(steamId), select: { userId: true } })) {
      throw new AuthFault('STEAM_LINK_CONFLICT');
    }
  }

  startPasswordRecovery(ip: string) {
    return this.beginSteam(ip, true);
  }

  startSteam(ip: string, accessToken?: string, replacementPassword?: string) {
    return this.beginSteam(ip, false, accessToken, replacementPassword);
  }

  private async beginSteam(ip: string, recovery: boolean, accessToken?: string, replacementPassword?: string) {
    const limit = await countAttempt(this.db, 'steam:ip:' + ip);
    if (limit.attempts > this.config.perIp) throw new AuthFault('RATE_LIMITED', limit.retryAfter);
    const session = accessToken ? await this.activeSession(accessToken) : null;
    let replacesId: string | null = null;
    if (replacementPassword !== undefined) {
      const username = session?.user.password?.username;
      if (!session || !username) throw new AuthFault('STEAM_LINK_CONFLICT');
      const credential = await this.verifyPassword(username, replacementPassword, ip);
      if (credential.userId !== session.userId) throw new AuthFault('INVALID_CREDENTIALS');
      const link = await this.db.authPlayerLink.findUnique({ where: { userId: session.userId } });
      if (!link || link.verificationStatus !== 'VERIFIED') throw new AuthFault('STEAM_LINK_CONFLICT');
      replacesId = link.steamId;
    }
    const state = newRefreshToken();
    const proof = newRefreshToken();
    await this.db.authSteamFlow.create({ data: {
      digest: secretDigest(state), proofDigest: secretDigest(proof), origin: this.config.origin.origin,
      recovery, userId: session?.userId ?? null, sessionId: session?.id ?? null, replacesId, expiresAt: later(this.now(), steamFlowLifetime),
    } });
    return { key: state + '.' + proof, url: steamSignIn(this.config.origin, state) };
  }

  private steamFlowWhere(key: ReturnType<typeof readSteamFlowKey>) {
    return {
      digest: secretDigest(key.state), proofDigest: secretDigest(key.proof), origin: this.config.origin.origin,
      expiresAt: { gt: this.now() },
    };
  }

  async acceptSteamCallback(query: string, browserKey: string) {
    const { key, params, mode } = steamCallback(query, browserKey);
    const now = this.now();
    const where = { ...this.steamFlowWhere(key), claimedAt: null };
    if (mode === 'cancel') {
      if ((await this.db.authSteamFlow.deleteMany({ where })).count !== 1) throw new AuthFault('STEAM_FLOW_INVALID');
      return { result: 'cancelled' } as const;
    }
    const rows = await this.db.authSteamFlow.updateManyAndReturn({ where, data: { claimedAt: now }, select: { expiresAt: true, recovery: true } });
    const flow = rows[0];
    if (!flow) throw new AuthFault('STEAM_FLOW_INVALID');
    const steamId = await verifySteamAssertion(params, this.config.origin, key.state, now, flow.expiresAt, this.providerFetch);
    if (flow.recovery) return this.authorizeRecovery(key, steamId, now);
    const profile = await steamProfile(steamId, this.config.steamWebApiKey, this.providerFetch);
    const verified = await this.db.authSteamFlow.updateMany({
      where: { ...this.steamFlowWhere(key), claimedAt: now }, data: { steamId, ...profile },
    });
    if (verified.count !== 1) throw new AuthFault('STEAM_FLOW_INVALID');
    return { result: 'ready', state: key.state } as const;
  }

  private async recoveryAccount(tx: Prisma.TransactionClient, userId: string, steamId: string) {
    // All link changes and password writes serialize on the same account before the final check.
    await tx.$queryRaw`SELECT id FROM "AuthUser" WHERE id = ${userId}::uuid FOR UPDATE`;
    const user = await tx.authUser.findFirst({
      where: {
        id: userId, status: 'ACTIVE',
        identities: { some: { provider: steamProvider, providerUserId: steamId } },
        playerLink: { is: { source: 'STEAM', verificationStatus: 'VERIFIED', steamId } },
      },
      select: userInclude,
    });
    return user;
  }

  private async authorizeRecovery(key: ReturnType<typeof readSteamFlowKey>, steamId: string, claimedAt: Date) {
    return this.db.$transaction(async tx => {
      const owner = await tx.authExternalIdentity.findUnique({ where: steamIdentity(steamId) });
      const account = owner && await this.recoveryAccount(tx, owner.userId, steamId);
      const where = { ...this.steamFlowWhere(key), recovery: true, claimedAt, userId: null };
      if (!owner || !account?.password) {
        await tx.authSteamFlow.deleteMany({ where });
        return { result: account ? 'first-password' : 'no-recovery' } as const;
      }
      const grant = await tx.authSteamFlow.updateMany({ where, data: { userId: owner.userId, steamId } });
      if (grant.count !== 1) throw new AuthFault('STEAM_FLOW_INVALID');
      return { result: 'recovery', state: key.state } as const;
    });
  }

  async resetPassword(browserKey: string, input: AuthPasswordReset, ip: string) {
    if (!authPasswordResetSchema.safeParse(input).success) throw new AuthFault('INVALID_REQUEST');
    const key = readSteamFlowKey(browserKey);
    if (key.state !== input.state) throw new AuthFault('STEAM_FLOW_INVALID');
    const limit = await countAttempt(this.db, 'reset:ip:' + ip);
    if (limit.attempts > this.config.perIp) throw new AuthFault('RATE_LIMITED', limit.retryAfter);
    const grant = await this.db.authSteamFlow.findUnique({
      where: { ...this.steamFlowWhere(key), recovery: true, claimedAt: { not: null } },
    });
    if (!grant?.userId || !grant.steamId) throw new AuthFault('STEAM_FLOW_INVALID');
    const { userId, steamId } = grant;
    const hash = await this.hashPassword(input.newPassword);
    await this.db.$transaction(async tx => {
      const account = await this.recoveryAccount(tx, userId, steamId);
      if (!account?.password) throw new AuthFault('STEAM_FLOW_INVALID');
      const consumed = await tx.authSteamFlow.deleteMany({
        where: { ...this.steamFlowWhere(key), recovery: true, userId, steamId, claimedAt: grant.claimedAt },
      });
      if (consumed.count !== 1) throw new AuthFault('STEAM_FLOW_INVALID');
      await replaceLocalPassword(tx, userId, hash, this.now());
    });
  }

  async finishSteam(browserKey: string, input: AuthSteamFinish, refreshToken: string | null): Promise<Issued> {
    const key = readSteamFlowKey(browserKey);
    if (key.state !== input.state) throw new AuthFault('STEAM_FLOW_INVALID');
    const where = { ...this.steamFlowWhere(key), recovery: false };
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT digest FROM "AuthSteamFlow" WHERE digest = ${where.digest} FOR UPDATE`;
      const flow = await tx.authSteamFlow.findUnique({ where: { ...where, expiresAt: { gt: this.now() } } });
      if (!flow?.steamId) throw new AuthFault('STEAM_FLOW_INVALID');
      const { steamId } = flow;
      await lockSteamIdentity(tx, steamId);
      if (flow.expiresAt <= this.now()) throw new AuthFault('STEAM_FLOW_INVALID');
      const identity = await tx.authExternalIdentity.findUnique({ where: steamIdentity(steamId) });
      const create = !input.claim && input.create;
      if (create && (flow.userId || identity)) throw new AuthFault('STEAM_LINK_CONFLICT');
      let user: User;
      if (flow.userId || input.claim) {
        user = await this.confirmSteamLink(tx, flow, steamId, input.claim ? input.accountId : null, refreshToken, identity?.userId);
      } else if (identity) {
        await tx.$queryRaw`SELECT id FROM "AuthUser" WHERE id = ${identity.userId}::uuid FOR UPDATE`;
        const current = await tx.authExternalIdentity.findUnique({ where: steamIdentity(steamId), select: { userId: true } });
        if (current?.userId !== identity.userId) throw new AuthFault('STEAM_FLOW_INVALID');
        const owner = await tx.authUser.findUnique({ where: { id: identity.userId }, include: userInclude });
        if (!owner || owner.status !== 'ACTIVE') throw new AuthFault('UNAUTHENTICATED');
        user = owner;
      } else {
        if (!create) {
          // A manual match suggests an existing account but never reserves a Steam identity.
          const manual = await tx.authPlayerLink.findFirst({
            where: { steamId, verificationStatus: 'UNVERIFIED' }, select: { userId: true },
          });
          throw new AuthFault(manual ? 'STEAM_LINK_REQUIRED' : 'STEAM_SIGNUP_REQUIRED');
        }
        user = await tx.authUser.create({ data: { displayName: flow.nickname ?? 'Steam ' + steamId }, include: userInclude });
        await this.saveSteamIdentity(tx, user.id, steamId, user.displayName, flow.avatarUrl);
      }
      if (identity && (flow.nickname || flow.avatarUrl)) {
        await tx.authPlayerLink.updateMany({
          where: { userId: user.id, steamId, verificationStatus: 'VERIFIED' },
          data: { ...(flow.nickname && { nickname: flow.nickname }), ...(flow.avatarUrl && { avatarUrl: flow.avatarUrl }) },
        });
      }
      if (flow.expiresAt <= this.now()) throw new AuthFault('STEAM_FLOW_INVALID');
      await tx.authSteamFlow.delete({ where: { digest: flow.digest } });
      if (!identity && (flow.userId || input.claim)) return this.replaceSessions(tx, user, flow.claimedAt);
      return this.startSession(tx, user, flow.claimedAt);
    });
  }

  private async confirmSteamLink(
    tx: Prisma.TransactionClient, flow: Prisma.AuthSteamFlowGetPayload<object>,
    steamId: string, claimAccount: string | null, refreshToken: string | null, confirmedOwner: string | undefined,
  ): Promise<User> {
    if (!refreshToken || (claimAccount && flow.userId)) throw new AuthFault('UNAUTHENTICATED');
    const digest = this.refreshDigest(refreshToken);
    const token = await tx.authRefreshToken.findUnique({ where: { digest }, select: { session: { select: { userId: true } } } });
    if (!token) throw new AuthFault('UNAUTHENTICATED');
    const { userId } = token.session;
    if (claimAccount && userId !== claimAccount) throw new AuthFault('UNAUTHENTICATED');
    await tx.$queryRaw`SELECT id FROM "AuthUser" WHERE id = ${userId}::uuid FOR UPDATE`;
    const current = await this.lockRefresh(tx, digest);
    if (!current || current.usedAt || !usable(current.session, this.now()) || current.session.user.status !== 'ACTIVE'
      || (flow.userId && (flow.userId !== userId || flow.sessionId !== current.sessionId))) {
      throw new AuthFault('UNAUTHENTICATED');
    }
    const link = await tx.authPlayerLink.findUnique({ where: { userId } });
    if ((confirmedOwner && confirmedOwner !== userId)
      || (flow.replacesId && (link?.verificationStatus !== 'VERIFIED' || link.steamId !== flow.replacesId || !current.session.user.password))
      || (!flow.replacesId && link && link.steamId !== steamId)) {
      throw new AuthFault('STEAM_LINK_CONFLICT');
    }
    const user = current.session.user;
    if (!confirmedOwner) {
      if (flow.replacesId) {
        const removed = await tx.authExternalIdentity.deleteMany({
          where: { userId, provider: steamProvider, providerUserId: flow.replacesId },
        });
        if (removed.count !== 1) throw new AuthFault('STEAM_LINK_CONFLICT');
      }
      const nickname = flow.nickname ?? (link?.steamId === steamId ? link.nickname : 'Steam ' + steamId);
      await this.saveSteamIdentity(tx, userId, steamId, nickname, flow.avatarUrl);
    }
    return user;
  }

  private async saveSteamIdentity(tx: Prisma.TransactionClient, userId: string, steamId: string, nickname: string, avatarUrl: string | null) {
    await tx.authExternalIdentity.create({ data: { userId, provider: steamProvider, providerUserId: steamId } });
    const link = { steamId, nickname, avatarUrl, source: 'STEAM', verificationStatus: 'VERIFIED' } as const;
    await tx.authPlayerLink.upsert({ where: { userId }, create: { userId, ...link }, update: link });
  }

  // A trusted authentication method supplies a verified UUID. The optional
  // password-generation check closes a race with operator password changes.
  private issueTokens(userId: string, passwordHash?: string): Promise<Issued> {
    return this.db.$transaction(async tx => {
      await tx.$queryRaw`SELECT id FROM "AuthUser" WHERE id = ${userId}::uuid FOR UPDATE`;
      const user = await tx.authUser.findUnique({ where: { id: userId }, include: userInclude });
      if (!user || user.status !== 'ACTIVE') throw new AuthFault('INVALID_CREDENTIALS');
      if (passwordHash !== undefined) {
        const current = await tx.authPassword.findUnique({ where: { userId }, select: { passwordHash: true } });
        if (current?.passwordHash !== passwordHash) throw new AuthFault('INVALID_CREDENTIALS');
      }
      return this.startSession(tx, user);
    });
  }

  private async startSession(tx: Prisma.TransactionClient, user: User, steamVerifiedAt: Date | null = null): Promise<Issued> {
    const now = this.now();
    const session = await tx.authSession.create({ data: {
      userId: user.id, steamVerifiedAt, expiresAt: later(now, this.config.refreshSeconds), idleExpiresAt: later(now, this.config.idleSeconds),
    } });
    return this.mint(tx, user, session, now);
  }

  private refreshDigest(token: string): string {
    return secretDigest(this.config.lan ? 'lan-dev:' + token : token);
  }

  private async mint(tx: Prisma.TransactionClient, user: User, session: Session, now: Date): Promise<Issued> {
    const refreshToken = newRefreshToken();
    await tx.authRefreshToken.create({ data: { digest: this.refreshDigest(refreshToken), sessionId: session.id } });
    return this.issueAccess(user, session, refreshToken, now);
  }

  private async issueAccess(user: User, session: Session, refreshToken: string, now: Date): Promise<Issued> {
    const issued = inSeconds(now);
    const expires = Math.min(issued + this.config.accessSeconds, inSeconds(session.expiresAt), inSeconds(session.idleExpiresAt));
    if (expires <= issued) throw new AuthFault('SESSION_EXPIRED');
    const accessToken = await signAccess(this.keys.privateKey, this.issuer, this.kid, user.id, session.id, issued, expires);
    return {
      body: { accessToken, tokenType: 'Bearer', expiresIn: expires - issued, user: publicUser(user) },
      refreshToken, cookieUntil: this.config.lan ? session.expiresAt : session.idleExpiresAt,
    };
  }

  private async lockRefresh(tx: Prisma.TransactionClient, digest: string) {
    const first = await tx.authRefreshToken.findUnique({ where: { digest }, select: { sessionId: true } });
    if (!first) return null;
    await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id = ${first.sessionId}::uuid FOR UPDATE`;
    return tx.authRefreshToken.findUnique({
      where: { digest }, include: { session: { include: { user: { include: userInclude } } } },
    });
  }

  async refresh(refreshToken: string): Promise<Issued> {
    const result = await this.db.$transaction(async tx => {
      const row = await this.lockRefresh(tx, this.refreshDigest(refreshToken));
      const now = this.now();
      if (!row || row.session.revokedAt || row.session.user.status !== 'ACTIVE') return 'UNAUTHENTICATED' as const;
      if (!usable(row.session, now)) return 'SESSION_EXPIRED' as const;
      if (row.usedAt) {
        await tx.authSession.update({ where: { id: row.sessionId }, data: { revokedAt: now } });
        return 'UNAUTHENTICATED' as const;
      }
      if (!this.config.lan) await tx.authRefreshToken.update({ where: { digest: row.digest }, data: { usedAt: now } });
      const idleExpiresAt = new Date(Math.min(later(now, this.config.idleSeconds).getTime(), row.session.expiresAt.getTime()));
      const renewed = await tx.authSession.update({ where: { id: row.sessionId }, data: { idleExpiresAt } });
      return this.config.lan ? this.issueAccess(row.session.user, renewed, refreshToken, now) : this.mint(tx, row.session.user, renewed, now);
    });
    if (typeof result === 'string') throw new AuthFault(result);
    return result;
  }

  async logout(refreshToken: string | null): Promise<void> {
    if (!refreshToken) return;
    await this.db.$transaction(async tx => {
      const row = await this.lockRefresh(tx, this.refreshDigest(refreshToken));
      if (row && !row.session.revokedAt) {
        await tx.authSession.update({ where: { id: row.sessionId }, data: { revokedAt: this.now() } });
      }
    });
  }

  private async activeSession(accessToken: string, tx?: Prisma.TransactionClient) {
    const claims = await verifyAccess(accessToken, this.keys.publicKey, this.issuer, this.kid, this.now());
    if (tx) {
      // Take the user lock first, matching account disable and password rotation.
      await tx.$queryRaw`SELECT id FROM "AuthUser" WHERE id = ${claims.sub}::uuid FOR UPDATE`;
      await tx.$queryRaw`SELECT id FROM "AuthSession" WHERE id = ${claims.sid}::uuid AND "userId" = ${claims.sub}::uuid FOR SHARE`;
    }
    const session = await (tx ?? this.db).authSession.findUnique({
      where: { id: claims.sid }, include: { user: { include: userInclude } },
    });
    if (!session || session.userId !== claims.sub || session.user.status !== 'ACTIVE' || session.revokedAt) {
      throw new AuthFault('UNAUTHENTICATED');
    }
    const now = this.now();
    if (!usable(session, now) || claims.exp <= inSeconds(now)) throw new AuthFault('SESSION_EXPIRED');
    return session;
  }

  async me(accessToken: string): Promise<AuthUserDto> {
    return publicUser((await this.activeSession(accessToken)).user);
  }

  async readPlayerLink(accessToken: string, includeAvatar = false): Promise<AuthPlayerLink> {
    const { userId } = await this.activeSession(accessToken);
    const link = await this.db.authPlayerLink.findUnique({ where: { userId }, select: playerLinkFields });
    // Older clients strictly decode @2. Only send the optional field to clients that request it.
    return link ? playerLinkDto({ ...link, avatarUrl: includeAvatar ? link.avatarUrl : null }) : unlinkedPlayer;
  }

  savePlayerLink(accessToken: string, input: AuthPlayerLinkInput): Promise<AuthPlayerLink> {
    return this.db.$transaction(async tx => {
      await lockSteamIdentity(tx, input.steamId);
      const { userId } = await this.activeSession(accessToken, tx);
      await this.assertManualLink(tx, userId);
      await this.assertSteamIdUnverified(tx, input.steamId);
      const link = await tx.authPlayerLink.upsert({
        where: { userId }, create: { userId, steamId: input.steamId, nickname: input.nickname },
        update: { steamId: input.steamId, nickname: input.nickname }, select: playerLinkFields,
      });
      return playerLinkDto(link);
    });
  }

  deletePlayerLink(accessToken: string): Promise<AuthPlayerLink> {
    return this.db.$transaction(async tx => {
      const { userId } = await this.activeSession(accessToken, tx);
      await this.assertManualLink(tx, userId);
      await tx.authPlayerLink.deleteMany({ where: { userId, source: 'MANUAL' } });
      return unlinkedPlayer;
    });
  }

  private async assertManualLink(tx: Prisma.TransactionClient, userId: string) {
    const row = await tx.authPlayerLink.findUnique({ where: { userId }, select: { verificationStatus: true } });
    if (row?.verificationStatus === 'VERIFIED') throw new AuthFault('STEAM_LINK_CONFLICT');
  }

  async prune(): Promise<void> {
    // Bounded batches. A used refresh row stays available for replay detection
    // until its family passes its absolute expiry.
    await this.db.$executeRaw`DELETE FROM "AuthLoginLimit" WHERE "key" IN (
      SELECT "key" FROM "AuthLoginLimit" WHERE "expiresAt" <= now() ORDER BY "expiresAt" LIMIT 200
    ) AND "expiresAt" <= now()`;
    await this.db.$executeRaw`DELETE FROM "AuthSession" WHERE id IN (
      SELECT id FROM "AuthSession" WHERE "expiresAt" <= now() ORDER BY "expiresAt" LIMIT 200
    )`;
    await this.db.$executeRaw`DELETE FROM "AuthFaceitFlow" WHERE digest IN (
      SELECT digest FROM "AuthFaceitFlow" WHERE "expiresAt" <= now() ORDER BY "expiresAt" LIMIT 200
    )`;
    await this.db.$executeRaw`DELETE FROM "AuthSteamFlow" WHERE digest IN (
      SELECT digest FROM "AuthSteamFlow" WHERE "expiresAt" <= now() ORDER BY "expiresAt" LIMIT 200
    )`;
  }
}
