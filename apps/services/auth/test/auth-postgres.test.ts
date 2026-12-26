import { createHash, generateKeyPairSync, randomUUID } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { authPlayerLinkSchema, faceitAccountSchema } from '@who-ruined/contracts';
import { PrismaClient } from '../generated/client/index.js';
import { createLocalUser, maintainLocalUser } from '../src/local-users.js';
import { readAuthConfig } from '../src/runtime.js';
import { AuthService } from '../src/service.js';
import { newRefreshToken, secretDigest } from '../src/tokens.js';

const target = process.env.TEST_AUTH_DATABASE_URL ?? process.env.TEST_DATABASE_URL;
if (!target && process.env.REQUIRE_POSTGRES_INTEGRATION === '1') throw new Error('AUTH_TEST_DATABASE_REQUIRED');
if (target) {
  const url = new URL(target);
  if (!['postgres:', 'postgresql:'].includes(url.protocol)
    || !['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
    || !/(?:^|[_-])test(?:$|[_-])/iu.test(decodeURIComponent(url.pathname).slice(1))) {
    throw new Error('AUTH_TEST_DATABASE_MUST_BE_LOCAL_AND_DISPOSABLE');
  }
}

describe.skipIf(!target)('Auth transactions on PostgreSQL', () => {
  const schema = 'wrc_auth_test_' + randomUUID().replaceAll('-', '');
  const fixturePassword = 'Only a PostgreSQL API test passphrase';
  const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
  const config = readAuthConfig({
    AUTH_DATABASE_URL: target ?? 'postgresql://fixture@127.0.0.1/wrc_auth_test', AUTH_MODE: 'local-dev', AUTH_ORIGIN: 'http://127.0.0.1:5173',
    AUTH_SIGNING_KEY_FILE: 'not-a-real-file.pem', AUTH_LOGIN_PER_IP: '100', AUTH_LOGIN_PER_USERNAME: '20',
  });
  let db: PrismaClient;
  let second: PrismaClient;
  let auth: AuthService;
  let other: AuthService;
  const login = (username: string, password = fixturePassword) => auth.authenticateWithPassword(username, password, '192.0.2.1');
  const create = (username: string) => createLocalUser(db, username, 'Synthetic test account', fixturePassword, config.passwordCost);
  const namespace = 'http://specs.openid.net/auth/2.0';
  const verifySyntheticSteam: typeof fetch = async (url, init) => {
    expect(url).toBe('https://steamcommunity.com/openid/login');
    expect(init?.redirect).toBe('error');
    expect(init?.body).toBeInstanceOf(URLSearchParams);
    const form = init?.body as URLSearchParams;
    expect(form.get('openid.mode')).toBe('check_authentication');
    if (form.get('openid.sig') === 'offline') throw new Error('Synthetic Steam outage');
    return new Response('ns:' + namespace + '\nis_valid:' + (form.get('openid.sig') === 'synthetic-valid') + '\n');
  };
  const begin = (accessToken?: string, service = auth, password?: string) => service.startSteam('192.0.2.92', accessToken, password);
  function assertion(flow: Awaited<ReturnType<typeof begin>>, steamId: string, signature = 'synthetic-valid') {
    const returnTo = new URL(flow.url).searchParams.get('openid.return_to')!;
    const query = new URL(returnTo).searchParams;
    const subject = 'http://steamcommunity.com/openid/id/' + steamId;
    for (const [name, value] of Object.entries({
      ns: namespace, mode: 'id_res', op_endpoint: 'https://steamcommunity.com/openid/login', claimed_id: subject,
      identity: subject, return_to: returnTo, response_nonce: new Date().toISOString().replace(/\.\d{3}Z/u, 'Z') + randomUUID(),
      assoc_handle: 'fixture', signed: 'op_endpoint,claimed_id,identity,return_to,response_nonce,assoc_handle', sig: signature,
    })) query.set('openid.' + name, value);
    return query;
  }
  const finish = (flow: Awaited<ReturnType<typeof begin>>, claim = false, token: string | null = null, service = auth, accountId: string = randomUUID()) => {
    const state = flow.key.split('.')[0]!;
    return service.finishSteam(flow.key, claim ? { state, claim, accountId } : { state, claim }, token);
  };
  const signup = (flow: Awaited<ReturnType<typeof begin>>, service = auth) =>
    service.finishSteam(flow.key, { state: flow.key.split('.')[0]!, claim: false, create: true }, null);
  async function verified(steamId: string, accessToken?: string, service = auth, password?: string) {
    const flow = await begin(accessToken, service, password);
    await expect(service.acceptSteamCallback(assertion(flow, steamId).toString(), flow.key)).resolves.toMatchObject({ result: 'ready' });
    return flow;
  }

  beforeAll(async () => {
    const url = new URL(target!);
    url.searchParams.set('schema', schema);
    db = new PrismaClient({ datasourceUrl: url.href });
    second = new PrismaClient({ datasourceUrl: url.href });
    await db.$executeRawUnsafe(`CREATE SCHEMA "${schema}"`);
    for (const migration of ['20261127220000_auth_initial', '20261128123000_auth_player_link', '20261201120000_auth_steam_openid', '20261221120000_auth_steam_account', '20261221220000_auth_faceit', '20261225000000_auth_password_recovery']) {
      const sql = await readFile(new URL(`../prisma/migrations/${migration}/migration.sql`, import.meta.url), 'utf8');
      for (const part of sql.split(';').map(value => value.trim()).filter(Boolean)) await db.$executeRawUnsafe(part);
    }
    [auth, other] = await Promise.all([
      AuthService.create(db, config, keys, undefined, verifySyntheticSteam),
      AuthService.create(second, config, keys, undefined, verifySyntheticSteam),
    ]);
  }, 20_000);

  afterAll(async () => {
    await second?.$disconnect();
    if (db) {
      try { await db.$executeRawUnsafe(`DROP SCHEMA IF EXISTS "${schema}" CASCADE`); }
      finally { await db.$disconnect(); }
    }
  }, 20_000);

  const ip = '192.0.2.77';
  const next = { newPassword: 'new-pass', confirmation: 'new-pass' };
  const change = { currentPassword: fixturePassword, ...next };
  const invalidFlow = { code: 'STEAM_FLOW_INVALID' };
  async function linked(name: string, steamId: string) {
    await create(name);
    const initial = await login(name);
    return finish(await verified(steamId, initial.body.accessToken), false, initial.refreshToken);
  }
  async function recovery(steamId: string, result = 'recovery') {
    const flow = await auth.startPasswordRecovery(ip);
    const query = assertion(flow, steamId).toString();
    const outcome = await auth.acceptSteamCallback(query, flow.key);
    expect(outcome.result).toBe(result);
    return { ...flow, query, input: { ...next, state: flow.key.split('.')[0]! } };
  }
  async function revoked(session: Awaited<ReturnType<typeof login>>) {
    await expect(other.me(session.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(other.refresh(session.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  }

  it('checks the current password and serializes changes across sessions, preserving user and link', async () => {
    const name = 'pwd-change';
    const a = await linked(name, '76561197960265901');
    const b = await login(name);
    const link = await db.authPlayerLink.findUnique({ where: { userId: a.body.user.id } });
    const grant = await recovery('76561197960265901');
    await expect(auth.changePassword(a.body.accessToken, { ...change, currentPassword: 'wrong' }, ip))
      .rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(auth.changePassword(a.body.accessToken, { ...change, confirmation: 'mismatch' }, ip))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST' });
    expect(await auth.me(a.body.accessToken)).toEqual(a.body.user);
    const results = await Promise.allSettled([auth.changePassword(a.body.accessToken, change, ip),
      other.changePassword(b.body.accessToken, change, ip)]);
    expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    await revoked(a);
    await revoked(b);
    await expect(auth.resetPassword(grant.key, grant.input, ip)).rejects.toMatchObject(invalidFlow);
    await expect(login(name)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await login(name, next.newPassword)).body.user).toEqual(a.body.user);
    expect(await db.authPlayerLink.findUnique({ where: { userId: a.body.user.id } })).toEqual(link);
  });

  it('requires a new browser-bound recovery proof and consumes exactly one grant across connections', async () => {
    const name = 'pwd-recovery';
    const id = '76561197960265902';
    const a = await linked(name, id);
    const b = await login(name);
    const regular = await verified(id);
    await expect(auth.resetPassword(regular.key, { ...next, state: regular.key.split('.')[0]! }, ip)).rejects.toMatchObject(invalidFlow);
    const pending = await auth.startPasswordRecovery(ip);
    await expect(auth.resetPassword(pending.key, { ...next, state: pending.key.split('.')[0]! }, ip)).rejects.toMatchObject(invalidFlow);
    const grant = await recovery(id);
    const sibling = await recovery(id);
    await expect(auth.acceptSteamCallback(grant.query, grant.key)).rejects.toMatchObject(invalidFlow);
    await expect(finish(grant)).rejects.toMatchObject(invalidFlow);
    await expect(signup(grant)).rejects.toMatchObject(invalidFlow);
    await expect(auth.resetPassword(grant.input.state + '.' + newRefreshToken(), grant.input, ip)).rejects.toMatchObject(invalidFlow);
    await expect(auth.resetPassword(grant.key, sibling.input, ip)).rejects.toMatchObject(invalidFlow);
    const results = await Promise.allSettled([auth, other].map(service => service.resetPassword(grant.key, grant.input, ip)));
    expect(results.filter(x => x.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(x => x.status === 'rejected')?.reason).toMatchObject(invalidFlow);
    await expect(auth.resetPassword(grant.key, grant.input, ip)).rejects.toMatchObject(invalidFlow);
    await expect(auth.resetPassword(sibling.key, sibling.input, ip)).rejects.toMatchObject(invalidFlow);
    await revoked(a);
    await revoked(b);
    await expect(login(name)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect((await login(name, next.newPassword)).body.user).toEqual(a.body.user);
  });

  it('denies manual, unknown and passwordless identities without creating an account', async () => {
    const manual = '76561197960265903';
    const steamOnly = '76561197960265904';
    await auth.register({ username: 'pwd-manual', password: fixturePassword, steamId: manual }, ip);
    await signup(await verified(steamOnly));
    const users = await db.authUser.count();
    for (const id of [manual, steamOnly, '76561197960265905']) {
      const flow = await recovery(id, id === steamOnly ? 'first-password' : 'no-recovery');
      await expect(auth.resetPassword(flow.key, flow.input, ip)).rejects.toMatchObject(invalidFlow);
    }
    expect(await db.authUser.count()).toBe(users);
    await login('pwd-manual');
  });

  it.each(['unlink', 'replace', 'expire', 'lost-link'])('rejects grants after %s', async mode => {
    const name = 'pwd-' + mode;
    const id = '7656119796026591' + ['unlink', 'replace', 'expire', 'lost-link'].indexOf(mode);
    const a = await linked(name, id);
    const grant = await recovery(id);
    if (mode === 'expire') {
      await db.authSteamFlow.update({ where: { digest: secretDigest(grant.input.state) }, data: { expiresAt: new Date(0) } });
    } else if (mode === 'unlink') {
      await auth.changeLogin(a.body.accessToken, { steamId: id, password: fixturePassword }, ip, a.refreshToken);
    } else if (mode === 'replace') {
      await finish(await verified('76561197960265920', a.body.accessToken, auth, fixturePassword), false, a.refreshToken);
    } else {
      await db.authPlayerLink.delete({ where: { userId: a.body.user.id } });
    }
    await expect(other.resetPassword(grant.key, grant.input, ip)).rejects.toMatchObject(invalidFlow);
    expect((await login(name)).body.user.id).toBe(a.body.user.id);
  });

  it('rolls back both password and grant if revocation fails', async () => {
    const id = '76561197960265906';
    const a = await linked('pwd-rollback', id);
    const grant = await recovery(id);
    await db.$executeRawUnsafe('ALTER TABLE "AuthSession" ADD CONSTRAINT test_revoke CHECK ("revokedAt" IS NULL) NOT VALID');
    try {
      await expect(auth.resetPassword(grant.key, grant.input, ip)).rejects.toThrow();
      expect(await auth.me(a.body.accessToken)).toEqual(a.body.user);
      await login('pwd-rollback');
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "AuthSession" DROP CONSTRAINT test_revoke');
    }
    await other.resetPassword(grant.key, grant.input, ip);
    await revoked(a);
  });

  function faceitFixture() {
    const source = { playerId: randomUUID(), steamId: '76561197960265897', elo: 2001, offline: false, calls: 0 };
    const settings = { ...config, faceit: { ...config.faceit, clientId: 'test', clientSecret: 'fixture' } };
    let challenge = '';
    const provider: typeof fetch = async (url, init) => {
      const path = new URL(String(url)).pathname;
      if (path.endsWith('/oauth/token')) {
        const form = init?.body as URLSearchParams;
        expect(form.get('redirect_uri')).toBe(settings.faceit.redirectUri);
        expect(createHash('sha256').update(form.get('code_verifier')!).digest('base64url')).toBe(challenge);
        expect(new Headers(init?.headers).get('authorization')).toBe('Basic ' + Buffer.from('test:fixture').toString('base64'));
        return Response.json({ access_token: 'transient' });
      }
      if (path.endsWith('/userinfo')) {
        expect(new Headers(init?.headers).get('authorization')).toBe('Bearer transient');
        return Response.json({ sub: source.playerId });
      }
      source.calls++;
      if (source.offline) throw new Error('offline');
      expect(path).toBe('/internal/v1/faceit/' + source.playerId);
      return Response.json({ status: 'READY', data: {
        schemaVersion: 'faceit-cs2@1', playerId: source.playerId, steamId: source.steamId,
        nickname: 'Fixture', checkedAt: new Date().toISOString(), avatar: null,
        cs2: { elo: source.elo, level: 10, matches: 50, wins: 30, winRate: 60, averageKd: 1.21, averageHeadshots: 50, longestWinStreak: 6 },
      } });
    };
    const service = async (client = db) => (await AuthService.create(client, settings, keys, undefined, provider)).faceit;
    async function start(token: string, revision: string | null = null) {
      const api = await service();
      const { url, verifier } = await api.start(token, revision);
      const params = new URL(url).searchParams;
      expect(params.get('code_challenge_method')).toBe('S256');
      challenge = params.get('code_challenge')!;
      const state = params.get('state')!;
      const query = 'state=' + state + '&code=fixture';
      return { state, verifier, query, accept: () => api.callback(query, verifier), finish: () => api.finish(token, state, verifier) };
    }
    return { source, service, start };
  }

  it('binds a single-use FACEIT callback to the initiating browser, session and expiry', async () => {
    await create('faceit-flow');
    const token = (await login('faceit-flow')).body.accessToken;
    const another = (await login('faceit-flow')).body.accessToken;
    const { service, start } = faceitFixture();
    const api = await service(second);
    const invalid = { code: 'FACEIT_FLOW_INVALID' };
    const cancelled = await start(token);
    await expect(api.callback('state=' + cancelled.state + '&error=access_denied', cancelled.verifier)).resolves.toBeNull();
    await expect(cancelled.accept()).rejects.toMatchObject(invalid);
    await expect(cancelled.finish()).rejects.toMatchObject(invalid);
    const expired = await start(token);
    await db.authFaceitFlow.update({ where: { digest: secretDigest(expired.state) }, data: { expiresAt: new Date(0) } });
    await expect(expired.accept()).rejects.toMatchObject(invalid);
    const flow = await start(token);
    await expect(api.callback(flow.query, newRefreshToken())).rejects.toMatchObject(invalid);
    await expect(api.callback(flow.query + '&code=x', flow.verifier)).rejects.toMatchObject(invalid);
    await expect(api.callback(flow.query + '&iss=other', flow.verifier)).rejects.toMatchObject(invalid);
    const callbacks = await Promise.allSettled([flow.accept(), api.callback(flow.query, flow.verifier)]);
    expect(callbacks.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    await expect(api.finish(another, flow.state, flow.verifier)).rejects.toMatchObject(invalid);
    expect((await api.read(token)).link).toBeNull();
    const finishes = await Promise.allSettled([flow.finish(), api.finish(token, flow.state, flow.verifier)]);
    expect(finishes.filter(r => r.status === 'fulfilled')).toHaveLength(1);
    await expect(flow.finish()).rejects.toMatchObject(invalid);
  });

  it('keeps FACEIT distinct from Steam and login, refreshes ELO once and preserves the snapshot on outage', async () => {
    const { source, service, start } = faceitFixture();
    const api = await service();
    const peer = await service(second);
    const { body: { accessToken: token, user } } = await signup(await verified(source.steamId));
    const flow = await start(token);
    await flow.accept();
    await flow.finish();
    const revision = (await api.read(token)).link!.revision;
    await Promise.all([api.refresh(token, revision), peer.refresh(token, revision)]);
    expect(source.calls).toBe(1);
    const view = faceitAccountSchema.parse(await api.read(token));
    expect(view.link).toMatchObject({ steamComparison: 'MATCH', data: { cs2: { elo: 2001 } } });
    expect(JSON.stringify(view)).not.toContain('transient');
    const expire = () => db.authFaceitLink.update({ where: { userId: user.id }, data: { refreshAt: new Date(0) } });
    source.elo = 2099;
    source.steamId = '76561197960265898';
    await expire();
    await api.refresh(token, revision);
    expect((await api.read(token)).link).toMatchObject({ steamComparison: 'MISMATCH', data: { cs2: { elo: 2099 } } });
    expect(await auth.readPlayerLink(token)).toMatchObject({ steamId: '76561197960265897', verificationStatus: 'VERIFIED' });
    source.offline = true;
    await expire();
    await api.refresh(token, revision);
    expect((await api.read(token)).link).toMatchObject({ steamComparison: 'UNKNOWN', status: 'UNAVAILABLE', data: { cs2: { elo: 2099 } } });
    expect(await db.authExternalIdentity.count({ where: { userId: user.id } })).toBe(1);
    expect(await auth.me(token)).toEqual(user);
  });

  it('rolls back conflicting FACEIT replacements, ignores manual Steam IDs and rejects stale unlink', async () => {
    const { source, service, start } = faceitFixture();
    const api = await service();
    source.steamId = '76561197960265899';
    await create('faceit-one');
    await create('faceit-two');
    const a = (await login('faceit-one')).body.accessToken;
    const b = (await login('faceit-two')).body.accessToken;
    await auth.savePlayerLink(a, { steamId: source.steamId, nickname: 'Fixture' });
    const first = await start(a);
    await first.accept();
    await first.finish();
    const original = (await api.read(a)).link!;
    await api.refresh(a, original.revision);
    expect((await api.read(a)).link?.steamComparison).toBe('UNKNOWN');
    source.playerId = randomUUID();
    const otherFlow = await start(b);
    await otherFlow.accept();
    await otherFlow.finish();
    const conflict = await start(a, original.revision);
    await conflict.accept();
    await expect(conflict.finish()).rejects.toMatchObject({ code: 'FACEIT_LINK_CONFLICT' });
    expect((await api.read(a)).link?.playerId).toBe(original.playerId);
    source.playerId = randomUUID();
    const replace = await start(a, original.revision);
    await replace.accept();
    await replace.finish();
    const updated = (await api.read(a)).link!;
    expect(updated).toMatchObject({ playerId: source.playerId, data: null });
    await expect(api.unlink(a, original.revision)).rejects.toMatchObject({ code: 'FACEIT_LINK_CONFLICT' });
    await api.unlink(a, updated.revision);
    expect((await api.read(a)).link).toBeNull();
    expect((await api.read(b)).link).not.toBeNull();
  });

  it('creates one account for duplicate concurrent normalized usernames and stores Argon2id', async () => {
    const [first, duplicate] = await Promise.all([create('Fixture-One'), create('FIXTURE-ONE')]);
    expect(first.id).toBe(duplicate.id);
    expect([first.created, duplicate.created].sort()).toEqual([false, true]);
    const stored = await db.authPassword.findUniqueOrThrow({ where: { username: 'fixture-one' } });
    expect(stored.passwordHash).toMatch(/^\$argon2id\$v=19\$m=19456,t=2,p=1\$/u);
    expect(stored.passwordHash.includes(fixturePassword)).toBe(false);
    expect(await db.authUser.count({ where: { id: first.id } })).toBe(1);
  });

  it('issues a portable UUID, keeps secrets out of DTOs and survives a service restart', async () => {
    const user = await create('fixture-login');
    const issued = await login('fixture-login');
    expect(issued.body.user).toEqual({ id: user.id, username: 'fixture-login', displayName: 'Synthetic test account' });
    expect(issued.body).toMatchObject({ tokenType: 'Bearer', expiresIn: 720 });
    expect(JSON.stringify(issued.body)).not.toContain(issued.refreshToken);
    const stored = await db.authRefreshToken.findUniqueOrThrow({ where: { digest: secretDigest(issued.refreshToken) } });
    expect(stored.digest).not.toBe(issued.refreshToken);
    const replacement = await AuthService.create(second, config, keys);
    await expect(replacement.me(issued.body.accessToken)).resolves.toEqual(issued.body.user);
    await expect(replacement.refresh(issued.refreshToken)).resolves.toHaveProperty('body.user.id', user.id);
  });

  it('creates a Steam-only user, reuses its UUID and refuses to remove its verified link', async () => {
    const steamId = '76561197960265801';
    const flow = await verified(steamId);
    const competingFlow = await verified(steamId, undefined, other);
    const before = await db.authUser.count();
    await expect(finish(flow)).rejects.toMatchObject({ code: 'STEAM_SIGNUP_REQUIRED' });
    expect(await db.authUser.count()).toBe(before);
    const results = await Promise.allSettled([signup(flow), signup(competingFlow, other)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')?.reason).toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    const issued = results.find(result => result.status === 'fulfilled')!.value;
    const user = issued.body.user;
    expect(await db.authUser.count()).toBe(before + 1);
    await expect(auth.changeLogin(issued.body.accessToken, { steamId, password: fixturePassword }, '192.0.2.1', issued.refreshToken))
      .rejects.toMatchObject({ code: 'LAST_LOGIN_METHOD' });
    expect(user.username).toBeNull();
    expect(await db.authPassword.count({ where: { userId: user.id } })).toBe(0);
    expect(authPlayerLinkSchema.parse(await auth.readPlayerLink(issued.body.accessToken))).toMatchObject({
      schemaVersion: 'auth-player-link@2', steamId, source: 'STEAM', verificationStatus: 'VERIFIED',
    });
    await expect(auth.deletePlayerLink(issued.body.accessToken)).rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    await expect(auth.savePlayerLink(issued.body.accessToken, { steamId: '76561197960265810', nickname: 'Fixture' }))
      .rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    await expect(begin(issued.body.accessToken, auth, fixturePassword)).rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    await expect(finish(results[0]!.status === 'fulfilled' ? flow : competingFlow)).rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    const repeat = await finish(await verified(steamId));
    expect(repeat.body.user.id).toBe(user.id);
    await expect(auth.refresh(repeat.refreshToken)).resolves.toMatchObject({ body: { user } });
  });

  it('keeps verified ownership when summaries fail and enriches only an exact SteamID on a later login', async () => {
    const steamId = '76561197960265841';
    const avatarUrl = 'https://avatars.steamstatic.com/' + 'a'.repeat(40) + '_full.jpg';
    let status = 'offline';
    const requests: string[] = [];
    const api: typeof fetch = async (url, init) => {
      if (String(url).startsWith('https://steamcommunity.com/')) return verifySyntheticSteam(url, init);
      requests.push(String(url));
      if (status === 'offline') throw new Error('Synthetic outage');
      const steamid = status === 'wrong' ? '76561197960265842' : steamId;
      return Response.json({ response: { players: [{ steamid, personaname: 'Test Nick', avatarfull: avatarUrl }] } });
    };
    const service = await AuthService.create(db, { ...config, steamWebApiKey: 'fixture-key' }, keys, undefined, api);
    const original = await signup(await verified(steamId, undefined, service), service);
    expect(original.body.user.displayName).toBe('Steam ' + steamId);
    status = 'wrong';
    await finish(await verified(steamId, undefined, service), false, null, service);
    expect(await auth.readPlayerLink(original.body.accessToken, true)).toMatchObject({ nickname: 'Steam ' + steamId });
    status = 'ready';
    const enriched = await finish(await verified(steamId, undefined, service), false, null, service);
    expect(enriched.body.user.id).toBe(original.body.user.id);
    expect(await auth.readPlayerLink(enriched.body.accessToken)).not.toHaveProperty('avatarUrl');
    expect(authPlayerLinkSchema.parse(await auth.readPlayerLink(enriched.body.accessToken, true)))
      .toMatchObject({ steamId, nickname: 'Test Nick', avatarUrl, verificationStatus: 'VERIFIED' });
    expect(requests).toEqual(Array(3).fill('https://api.steampowered.com/ISteamUser/GetPlayerSummaries/v2/?steamids=' + steamId));
  });

  it('rolls back signup and proof consumption when session insertion fails', async () => {
    const steamId = '76561197960265843';
    const flow = await verified(steamId);
    const before = await db.authUser.count();
    await db.$executeRawUnsafe('ALTER TABLE "AuthSession" ADD CONSTRAINT test_reject_session CHECK (false) NOT VALID');
    try {
      await expect(signup(flow)).rejects.toThrow();
      expect(await db.authUser.count()).toBe(before);
      expect(await db.authExternalIdentity.count({ where: { providerUserId: steamId } })).toBe(0);
      expect(await db.authPlayerLink.count({ where: { steamId } })).toBe(0);
    } finally {
      await db.$executeRawUnsafe('ALTER TABLE "AuthSession" DROP CONSTRAINT test_reject_session');
    }
    await expect(signup(flow)).resolves.toHaveProperty('body.user.username', null);
  });

  it('links an unknown SteamID after an explicit password sign-in without a second account', async () => {
    const flow = await verified('76561197960265830');
    await expect(finish(flow)).rejects.toMatchObject({ code: 'STEAM_SIGNUP_REQUIRED' });
    await create('steam-existing');
    const local = await login('steam-existing');
    const id = local.body.user.id;
    expect((await finish(flow, true, local.refreshToken, auth, id)).body.user.id).toBe(id);
    expect((await finish(await verified('76561197960265830'))).body.user.id).toBe(id);
  });

  it('adds a password once, requires recent Steam proof and unlinks only with the right password and current link', async () => {
    const steamId = '76561197960265831';
    const initial = await signup(await verified(steamId));
    const input = { username: 'Steam-Local', password: fixturePassword };
    const ip = '192.0.2.101';
    const id = initial.body.user.id;
    await db.authSession.updateMany({ where: { userId: id }, data: { steamVerifiedAt: new Date(0) } });
    const renewed = await auth.refresh(initial.refreshToken);
    await expect(auth.changeLogin(renewed.body.accessToken, input, ip, renewed.refreshToken)).rejects.toMatchObject({ code: 'STEAM_REAUTH_REQUIRED' });
    const fresh = await finish(await verified(steamId));
    await expect(auth.changeLogin(fresh.body.accessToken, input, ip, renewed.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await create('taken-local');
    await expect(auth.changeLogin(fresh.body.accessToken, { ...input, username: 'taken-local' }, ip, fresh.refreshToken))
      .rejects.toMatchObject({ code: 'USERNAME_TAKEN' });
    const attempts = await Promise.allSettled([auth, other].map(service =>
      service.changeLogin(fresh.body.accessToken, input, ip, fresh.refreshToken)));
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    const added = attempts.find(result => result.status === 'fulfilled')!.value;
    expect(added.body.user).toMatchObject({ id, username: 'steam-local' });
    await expect(auth.refresh(fresh.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const unlink = (expected: string, password: string) =>
      auth.changeLogin(added.body.accessToken, { steamId: expected, password }, ip, added.refreshToken);
    await expect(unlink(steamId, 'wrong')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    await expect(unlink('76561197960265832', fixturePassword)).rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    const detached = await unlink(steamId, fixturePassword);
    expect(detached.body.user.id).toBe(id);
    await expect(auth.me(added.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.readPlayerLink(detached.body.accessToken)).resolves.toHaveProperty('state', 'UNLINKED');
    await expect(finish(await verified(steamId))).rejects.toMatchObject({ code: 'STEAM_SIGNUP_REQUIRED' });
    expect((await login('steam-local')).body.user.id).toBe(id);
  });

  it('allows explicit signup despite a foreign manual link and keeps both accounts independent', async () => {
    const steamId = '76561197960265844';
    const manual = await auth.register({ username: 'prior-manual', password: fixturePassword, steamId }, '192.0.2.94');
    const flow = await verified(steamId);
    const count = await db.authUser.count();
    await expect(finish(flow)).rejects.toMatchObject({ code: 'STEAM_LINK_REQUIRED' });
    expect(await db.authUser.count()).toBe(count);
    const owner = await signup(flow);
    expect(owner.body.user.id).not.toBe(manual.body.user.id);
    expect(await db.authUser.count()).toBe(count + 1);
    expect(await auth.readPlayerLink(manual.body.accessToken)).toMatchObject({ steamId, verificationStatus: 'UNVERIFIED' });
    expect(await auth.readPlayerLink(owner.body.accessToken)).toMatchObject({ steamId, verificationStatus: 'VERIFIED' });
    await expect(signup(flow)).rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    await expect(finish(await verified(steamId))).resolves.toHaveProperty('body.user.id', owner.body.user.id);
    await expect(auth.me(owner.body.accessToken)).resolves.toHaveProperty('id', owner.body.user.id);
    await expect(login('prior-manual')).resolves.toHaveProperty('body.user.id', manual.body.user.id);
    const attempted = await verified(steamId, manual.body.accessToken);
    await expect(finish(attempted, false, manual.refreshToken)).rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    await expect(auth.refresh(manual.refreshToken)).resolves.toHaveProperty('body.user.id', manual.body.user.id);
  });

  it.each(['LINK', 'CLAIM'])('allows %s despite another manual link and revokes only the linking account sessions', async mode => {
    const steamId = mode === 'LINK' ? '76561197960265845' : '76561197960265846';
    const manual = await auth.register({ username: 'prior-' + mode, password: fixturePassword, steamId }, '192.0.2.94');
    const name = 'owner-' + mode.toLowerCase();
    await create(name);
    const earlier = await login(name);
    const current = await login(name);
    const id = current.body.user.id;
    const flow = await verified(steamId, mode === 'LINK' ? current.body.accessToken : undefined);
    const issued = await finish(flow, mode === 'CLAIM', current.refreshToken, auth, id);
    expect(issued.body.user.id).toBe(id);
    for (const previous of [earlier, current]) {
      await expect(auth.me(previous.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
      await expect(auth.refresh(previous.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    }
    expect(await db.authSession.count({ where: { userId: id, revokedAt: null } })).toBe(1);
    expect(await auth.readPlayerLink(issued.body.accessToken)).toMatchObject({ steamId, verificationStatus: 'VERIFIED' });
    await expect(auth.refresh(issued.refreshToken)).resolves.toHaveProperty('body.user.id', id);
    expect(await auth.readPlayerLink(manual.body.accessToken)).toMatchObject({ steamId, verificationStatus: 'UNVERIFIED' });
  });

  it('requires authentication and explicit selection when several manual links use the same SteamID', async () => {
    const steamId = '76561197960265802';
    const first = await auth.register({ username: 'claim-first', password: fixturePassword, steamId }, '192.0.2.93');
    const secondAccount = await auth.register({ username: 'claim-second', password: fixturePassword, steamId }, '192.0.2.93');
    const count = await db.authUser.count();
    const flow = await verified(steamId);
    await expect(finish(flow, false, first.refreshToken)).rejects.toMatchObject({ code: 'STEAM_LINK_REQUIRED' });
    await expect(finish(flow, true)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const passwordLogin = await login('claim-second');
    await expect(finish(flow, true, passwordLogin.refreshToken, auth, first.body.user.id)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const confirmed = await finish(flow, true, passwordLogin.refreshToken, auth, secondAccount.body.user.id);
    expect(confirmed.body.user.id).toBe(secondAccount.body.user.id);
    await expect(auth.me(secondAccount.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.refresh(passwordLogin.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    expect(await db.authUser.count()).toBe(count);
    await expect(auth.readPlayerLink(first.body.accessToken)).resolves.toHaveProperty('verificationStatus', 'UNVERIFIED');
    await expect(auth.readPlayerLink(confirmed.body.accessToken)).resolves.toHaveProperty('verificationStatus', 'VERIFIED');
    await expect(finish(await verified(steamId))).resolves.toHaveProperty('body.user.id', secondAccount.body.user.id);
    const otherFlow = await verified(steamId, first.body.accessToken);
    await expect(finish(otherFlow, false, first.refreshToken)).rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    await expect(login('claim-second')).resolves.toHaveProperty('body.user.id', secondAccount.body.user.id);
  });

  it('serializes competing accounts on different connections and binds each link to its original session', async () => {
    const steamId = '76561197960265803';
    await create('steam-first');
    await create('steam-second');
    const a = await login('steam-first');
    const b = await login('steam-second');
    const first = await verified(steamId, a.body.accessToken);
    const secondFlow = await verified(steamId, b.body.accessToken, other);
    await expect(finish(first, false, b.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const results = await Promise.allSettled([finish(first, false, a.refreshToken), finish(secondFlow, false, b.refreshToken, other)]);
    expect(results.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(results.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'STEAM_LINK_CONFLICT' } });
    expect(await db.authExternalIdentity.count({ where: { providerUserId: steamId } })).toBe(1);
  });

  it('requires the Who Ruined password and a fresh Steam assertion to replace an identity', async () => {
    const oldId = '76561197960265804';
    const newId = '76561197960265805';
    await create('steam-replace');
    const initial = await login('steam-replace');
    const account = await finish(await verified(oldId, initial.body.accessToken), false, initial.refreshToken);
    await expect(auth.me(initial.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await auth.register({ username: 'manual-replacement', password: fixturePassword, steamId: newId }, '192.0.2.94');
    const oldSession = await finish(await verified(oldId));
    await expect(begin(account.body.accessToken, auth, 'wrong-password')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    const plainLink = await verified(newId, account.body.accessToken);
    await expect(finish(plainLink, false, account.refreshToken)).rejects.toMatchObject({ code: 'STEAM_LINK_CONFLICT' });
    const replacement = await verified(newId, account.body.accessToken, auth, fixturePassword);
    const kept = await finish(replacement, false, account.refreshToken);
    expect(kept.body.user.id).toBe(account.body.user.id);
    await expect(auth.me(oldSession.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.readPlayerLink(kept.body.accessToken)).resolves.toHaveProperty('steamId', newId);
    expect(await db.authExternalIdentity.count({ where: { providerUserId: oldId } })).toBe(0);
  });

  it('rejects forged, misbound and expired responses, consumes callbacks once and handles cancellation and outages', async () => {
    const steamId = '76561197960265806';
    const bad = await begin();
    await expect(auth.acceptSteamCallback(assertion(bad, steamId, 'forged').toString(), bad.key))
      .rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    await expect(auth.acceptSteamCallback(assertion(bad, steamId).toString(), bad.key))
      .rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    for (const [field, value] of [
      ['openid.return_to', 'https://wrong.example/callback'], ['openid.realm', 'https://wrong.example/'],
      ['openid.op_endpoint', 'https://wrong.example/openid'], ['openid.signed', 'identity'],
      ['openid.claimed_id', 'http://steamcommunity.com/openid/id/76561197960265807'],
      ['openid.response_nonce', '2000-01-01T00:00:00Zold'],
    ] as const) {
      const flow = await begin();
      const query = assertion(flow, steamId);
      query.set(field, value);
      await expect(auth.acceptSteamCallback(query.toString(), flow.key)).rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    }
    const expired = await begin();
    await db.authSteamFlow.update({ where: { digest: secretDigest(expired.key.split('.')[0]!) }, data: { expiresAt: new Date(0) } });
    await expect(auth.acceptSteamCallback(assertion(expired, steamId).toString(), expired.key))
      .rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    const cancelled = await begin();
    const query = assertion(cancelled, steamId);
    query.set('openid.mode', 'cancel');
    await expect(auth.acceptSteamCallback(query.toString(), bad.key)).rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    await expect(auth.acceptSteamCallback(query.toString(), cancelled.key)).resolves.toEqual({ result: 'cancelled' });
    await expect(finish(cancelled)).rejects.toMatchObject({ code: 'STEAM_FLOW_INVALID' });
    const offline = await begin();
    await expect(auth.acceptSteamCallback(assertion(offline, steamId, 'offline').toString(), offline.key))
      .rejects.toMatchObject({ code: 'AUTH_UNAVAILABLE' });
    expect(await db.authExternalIdentity.count({ where: { providerUserId: steamId } })).toBe(0);
  });

  it('registers one independent account and session for concurrent case variants', async () => {
    const steamId = '76561197960265729';
    const original = { username: 'Registration-Fixture', password: fixturePassword, steamId };
    const before = await db.authUser.count();
    const attempts = await Promise.allSettled([
      auth.register(original, '192.0.2.15'),
      other.register({ ...original, username: original.username.toLowerCase() }, '192.0.2.15'),
    ]);
    const winner = attempts.find(result => result.status === 'fulfilled');
    expect(attempts.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(attempts.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'USERNAME_TAKEN', status: 409 } });
    const issued = winner!.value;
    const account = issued.body.user;
    expect(await db.authUser.count()).toBe(before + 1);
    expect(await db.authSession.count({ where: { userId: account.id } })).toBe(1);
    expect(await db.authExternalIdentity.count({ where: { userId: account.id } })).toBe(0);
    await expect(auth.readPlayerLink(issued.body.accessToken)).resolves.toMatchObject({
      state: 'LINKED', steamId, nickname: account.displayName, source: 'MANUAL', verificationStatus: 'UNVERIFIED',
    });

    const separate = await auth.register({ username: 'Registration-No-Steam', password: fixturePassword }, '192.0.2.15');
    expect(separate.body.user.id).not.toBe(account.id);
    expect(separate.body.user.displayName).toBe('Registration-No-Steam');
    await expect(auth.readPlayerLink(separate.body.accessToken)).resolves.toMatchObject({ state: 'UNLINKED' });
    await auth.savePlayerLink(separate.body.accessToken, { steamId, nickname: 'Second account' });
    await auth.logout(issued.refreshToken);
    await expect(auth.me(issued.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const reissued = await login('registration-fixture');
    expect(reissued.body.user.id).toBe(account.id);
    await expect(auth.readPlayerLink(reissued.body.accessToken)).resolves.toMatchObject({ steamId, nickname: account.displayName });
  });

  it('rejects invalid, unknown and disabled users with the same login error', async () => {
    await create('fixture-disabled');
    const issued = await login('fixture-disabled');
    await maintainLocalUser(db, 'fixture-disabled', { kind: 'disable' });
    for (const result of [
      () => login('fixture-disabled'), () => login('not-present'), () => login('fixture-login', 'wrong-password'),
    ]) await expect(result()).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS', message: 'Invalid username or password.' });
    await expect(auth.me(issued.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.refresh(issued.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('rotates once under concurrent use on two connections, and revokes the family on reuse', async () => {
    await create('fixture-race');
    const issued = await login('fixture-race');
    const outcomes = await Promise.allSettled([auth.refresh(issued.refreshToken), other.refresh(issued.refreshToken)]);
    const success = outcomes.find(result => result.status === 'fulfilled');
    expect(outcomes.filter(result => result.status === 'fulfilled')).toHaveLength(1);
    expect(outcomes.find(result => result.status === 'rejected')).toMatchObject({ reason: { code: 'UNAUTHENTICATED' } });
    expect(success?.value.refreshToken).not.toBe(issued.refreshToken);
    await expect(auth.refresh(success!.value.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.me(success!.value.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('supports logout, repeated logout, explicit session revoke, and rejects an unknown refresh value', async () => {
    await create('fixture-logout');
    const issued = await login('fixture-logout');
    await auth.logout(issued.refreshToken);
    await auth.logout(issued.refreshToken);
    await expect(auth.refresh(issued.refreshToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.me(issued.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    await expect(auth.refresh(newRefreshToken())).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    const restored = await login('fixture-logout');
    await maintainLocalUser(db, 'fixture-logout', { kind: 'revoke-sessions' });
    await expect(auth.me(restored.body.accessToken)).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
  });

  it('enforces access, refresh idle and absolute expiration without a real wait', async () => {
    await create('fixture-expiration');
    const base = Date.now();
    let now = new Date(base);
    const timed = await AuthService.create(second, { ...config, accessSeconds: 60, idleSeconds: 120, refreshSeconds: 180 }, keys, () => now);
    const first = await timed.authenticateWithPassword('fixture-expiration', fixturePassword, '192.0.2.1');
    now = new Date(base + 80_000);
    await expect(timed.me(first.body.accessToken)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    await expect(timed.readPlayerLink(first.body.accessToken)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    await expect(timed.savePlayerLink(first.body.accessToken, { steamId: '76561197960265729', nickname: 'Synthetic' }))
      .rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    await expect(timed.deletePlayerLink(first.body.accessToken)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    const secondIssue = await timed.refresh(first.refreshToken);
    now = new Date(base + 181_000);
    await expect(timed.refresh(secondIssue.refreshToken)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
    const idle = await timed.authenticateWithPassword('fixture-expiration', fixturePassword, '192.0.2.1');
    now = new Date(base + 302_000);
    await expect(timed.refresh(idle.refreshToken)).rejects.toMatchObject({ code: 'SESSION_EXPIRED' });
  });

  it('stores one unverified link per account through updates, restarts and logout', async () => {
    const a = await create('fixture-link-a');
    const b = await create('fixture-link-b');
    const issue = await login('fixture-link-a');
    const token = issue.body.accessToken;
    const otherToken = (await login('fixture-link-b')).body.accessToken;
    const first = { steamId: '76561197960265729', nickname: 'Synthetic Alpha' };
    const replacement = { steamId: '76561197960265730', nickname: 'Synthetic New' };

    await expect(auth.readPlayerLink(token)).resolves.toMatchObject({ state: 'UNLINKED' });
    await expect(auth.savePlayerLink(token, first)).resolves.toMatchObject({
      schemaVersion: 'auth-player-link@1', state: 'LINKED', ...first, source: 'MANUAL', verificationStatus: 'UNVERIFIED',
    });
    await other.savePlayerLink(token, first);
    expect(await db.authPlayerLink.count({ where: { userId: a.id } })).toBe(1);
    await expect(auth.readPlayerLink(otherToken)).resolves.toMatchObject({ state: 'UNLINKED' });
    await auth.savePlayerLink(otherToken, { ...first, nickname: 'Independent choice' });
    await auth.savePlayerLink(token, replacement);
    const restarted = await AuthService.create(second, config, keys);
    await expect(restarted.readPlayerLink(token)).resolves.toMatchObject(replacement);
    await expect(restarted.readPlayerLink(otherToken)).resolves.toMatchObject({ ...first, nickname: 'Independent choice' });
    expect(await db.authExternalIdentity.count({ where: { userId: { in: [a.id, b.id] } } })).toBe(0);

    await auth.logout(issue.refreshToken);
    for (const result of [() => auth.readPlayerLink(token), () => auth.savePlayerLink(token, first), () => auth.deletePlayerLink(token)]) {
      await expect(result()).rejects.toMatchObject({ code: 'UNAUTHENTICATED' });
    }
    const activeAgain = (await login('fixture-link-a')).body.accessToken;
    await expect(auth.readPlayerLink(activeAgain)).resolves.toMatchObject(replacement);
    await expect(auth.deletePlayerLink(activeAgain)).resolves.toMatchObject({ state: 'UNLINKED' });
    await expect(auth.readPlayerLink(activeAgain)).resolves.toMatchObject({ state: 'UNLINKED' });
    await expect(auth.readPlayerLink(otherToken)).resolves.toMatchObject({ ...first, nickname: 'Independent choice' });
  });

  it('shares name and source login limits across connections and bounds concurrent Argon2 checks', async () => {
    const limit = { ...config, perIp: 2, perUsername: 2, argonSlots: 1 };
    const [a, b] = await Promise.all([AuthService.create(db, limit, keys), AuthService.create(second, limit, keys)]);
    for (const ip of ['192.0.2.44', '192.0.2.45']) {
      await expect(a.authenticateWithPassword('rate-target', fixturePassword, ip)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    await expect(b.authenticateWithPassword('rate-target', fixturePassword, '192.0.2.46')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    for (const username of ['other-user-a', 'other-user-b']) {
      await expect(a.authenticateWithPassword(username, fixturePassword, '192.0.2.50')).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    }
    await expect(b.authenticateWithPassword('other-user-c', fixturePassword, '192.0.2.50')).rejects.toMatchObject({ code: 'RATE_LIMITED' });
    await create('fixture-parallel');
    const attempts = await Promise.allSettled([
      a.authenticateWithPassword('fixture-parallel', fixturePassword, '192.0.2.60'),
      a.authenticateWithPassword('fixture-parallel', fixturePassword, '192.0.2.61'),
    ]);
    expect(attempts.some(result => result.status === 'fulfilled')).toBe(true);
    expect(attempts.filter(result => result.status === 'rejected').every(result => result.reason.code === 'RATE_LIMITED')).toBe(true);
    const crossProcess = await Promise.all([
      auth.authenticateWithPassword('fixture-parallel', fixturePassword, '192.0.2.70'),
      other.authenticateWithPassword('fixture-parallel', fixturePassword, '192.0.2.71'),
    ]);
    expect(crossProcess[0]?.refreshToken).not.toBe(crossProcess[1]?.refreshToken);
  });
});
