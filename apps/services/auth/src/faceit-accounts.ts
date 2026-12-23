import { faceitLookupSchema, faceitStatsSchema, faceitStatusSchema, type FaceitAccount, type FaceitLookup } from '@who-ruined/contracts';
import { Prisma, type PrismaClient } from '../generated/client/index.js';
import { callbackParams, connectUrl, exchangeCode, faceitFlowSeconds } from './faceit-connect.js';
import { AuthFault } from './fault.js';
import { boundedReply } from './provider-reply.js';
import type { AuthConfig } from './runtime.js';
import { newRefreshToken, secretDigest } from './tokens.js';

type SessionReader = (token: string, tx?: Prisma.TransactionClient) => Promise<{ id: string; userId: string }>;
const freshnessMs = 30 * 60_000;
const conflict = () => new AuthFault('FACEIT_LINK_CONFLICT');
const invalid = () => new AuthFault('FACEIT_FLOW_INVALID');

export class FaceitAccounts {
  constructor(
    private readonly db: PrismaClient, private readonly config: AuthConfig, private readonly session: SessionReader,
    private readonly now: () => Date, private readonly request: typeof fetch,
  ) {}

  async read(token: string): Promise<FaceitAccount> {
    const { userId } = await this.session(token);
    const { clientId, clientSecret } = this.config.faceit;
    const base = { schemaVersion: 'auth-faceit@1', configured: !!(clientId && clientSecret) } as const;
    const [row, steam] = await this.db.$transaction([
      this.db.authFaceitLink.findUnique({ where: { userId } }),
      this.db.authExternalIdentity.findFirst({ where: { userId, provider: 'steam' }, select: { providerUserId: true } }),
    ], { isolationLevel: 'RepeatableRead' });
    if (!row) return { ...base, link: null };
    const data = faceitStatsSchema.safeParse(row.data).data;
    const snapshot = data?.playerId === row.playerId ? data : null;
    const status = faceitStatusSchema.safeParse(row.status).data ?? 'UNAVAILABLE';
    const comparable = steam && snapshot?.steamId && status !== 'UNAVAILABLE' && status !== 'NOT_CONFIGURED'
      && status !== 'RATE_LIMITED' && row.refreshAt && row.refreshAt > this.now()
      && Date.parse(snapshot.checkedAt) + freshnessMs > this.now().getTime();
    return { ...base, link: {
      revision: row.revision, verifiedAt: row.verifiedAt.toISOString(), playerId: row.playerId,
      steamComparison: !comparable ? 'UNKNOWN' : steam.providerUserId === snapshot?.steamId ? 'MATCH' : 'MISMATCH',
      status, data: snapshot, refreshAt: row.refreshAt?.toISOString() ?? null,
    } };
  }

  async start(token: string, revision: string | null) {
    const state = newRefreshToken();
    const verifier = newRefreshToken();
    const url = connectUrl(this.config.faceit, state, verifier);
    await this.db.$transaction(async tx => {
      const session = await this.session(token, tx);
      const current = await tx.authFaceitLink.findUnique({ where: { userId: session.userId } });
      if ((current?.revision ?? null) !== revision) throw conflict();
      await tx.authFaceitFlow.deleteMany({ where: { sessionId: session.id } });
      await tx.authFaceitFlow.create({ data: {
        digest: secretDigest(state), proofDigest: secretDigest(verifier), origin: this.config.origin.origin,
        userId: session.userId, sessionId: session.id, revision,
        expiresAt: new Date(this.now().getTime() + faceitFlowSeconds * 1000),
      } });
    });
    return { url, verifier };
  }

  private proof(state: string, verifier: string) {
    return { digest: secretDigest(state), proofDigest: secretDigest(verifier), origin: this.config.origin.origin, expiresAt: { gt: this.now() } };
  }

  async callback(query: string, verifier: string) {
    const { state, code, error } = callbackParams(query);
    const claimed = await this.db.authFaceitFlow.updateMany({
      where: { ...this.proof(state, verifier), claimedAt: null }, data: { claimedAt: this.now() },
    });
    if (claimed.count !== 1) throw invalid();
    if (!code) {
      if (error === 'access_denied') return null;
      throw new AuthFault('FACEIT_UNAVAILABLE');
    }
    const playerId = await exchangeCode(this.config.faceit, code, verifier, this.request);
    const ready = await this.db.authFaceitFlow.updateMany({ where: this.proof(state, verifier), data: { playerId } });
    if (!ready.count) throw invalid();
    return state;
  }

  async finish(token: string, state: string, verifier: string) {
    try {
      await this.db.$transaction(async tx => {
        const { id, userId } = await this.session(token, tx);
        const flow = await tx.authFaceitFlow.findUnique({
          where: { ...this.proof(state, verifier), userId, sessionId: id, claimedAt: { not: null } },
        });
        if (!flow?.playerId) throw invalid();
        const current = await tx.authFaceitLink.findUnique({ where: { userId } });
        if ((current?.revision ?? null) !== flow.revision) throw conflict();
        if (current?.playerId !== flow.playerId) {
          if (current) await tx.authFaceitLink.delete({ where: { userId } });
          await tx.authFaceitLink.create({ data: { userId, playerId: flow.playerId, status: 'UNAVAILABLE', verifiedAt: this.now() } });
        }
        await tx.authFaceitFlow.deleteMany({ where: { userId } });
      });
    } catch (error) {
      if (error instanceof Prisma.PrismaClientKnownRequestError && error.code === 'P2002') throw conflict();
      throw error;
    }
  }

  async unlink(token: string, revision: string) {
    await this.db.$transaction(async tx => {
      const { userId } = await this.session(token, tx);
      if (!(await tx.authFaceitLink.deleteMany({ where: { userId, revision } })).count) throw conflict();
      await tx.authFaceitFlow.deleteMany({ where: { userId } });
    });
  }

  private async lookup(playerId: string): Promise<FaceitLookup> {
    try {
      const url = new URL('/internal/v1/faceit/' + playerId, this.config.faceit.dataOrigin);
      const reply = await this.request(url, { signal: AbortSignal.timeout(7000), redirect: 'error' });
      const result = faceitLookupSchema.parse(JSON.parse(await boundedReply(reply, 16_384)));
      if (!result.data || result.data.playerId === playerId) return result;
    } catch { /* Preserve the previous snapshot on transport or validation failure. */ }
    return { status: 'UNAVAILABLE', data: null };
  }

  async refresh(token: string, revision: string) {
    const { userId } = await this.session(token);
    const now = this.now();
    const lease = new Date(now.getTime() + 15_000);
    const [row] = await this.db.authFaceitLink.updateManyAndReturn({
      where: { userId, revision, OR: [{ refreshAt: null }, { refreshAt: { lte: now } }] },
      data: { refreshAt: lease }, select: { playerId: true, data: true },
    });
    if (!row) return;
    const result = await this.lookup(row.playerId);
    const keepPrevious = row.data && (result.status === 'RATE_LIMITED' || result.status === 'UNAVAILABLE');
    // The shared player lookup may predate this refresh (for example after a ban check).
    const received = this.now().getTime();
    const due = result.data && (result.status === 'READY' || result.status === 'NO_CS2')
      ? Math.max(received + 60_000, Date.parse(result.data.checkedAt) + freshnessMs)
      : received + (result.status === 'PARTIAL' ? 300_000 : 60_000);
    await this.db.authFaceitLink.updateMany({
      where: { userId, revision, refreshAt: lease },
      data: {
        status: result.status, refreshAt: new Date(due),
        ...(!keepPrevious && result.data && { data: result.data }),
      },
    });
  }
}
