import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import type { AuthSteamFinish, AuthLoginChange, AuthTokensDto } from '@who-ruined/contracts';
import { ApiClientError } from '../../shared/api/transport.js';
import { AuthSession, waitUntil } from './session.js';
import type { RefreshGuard, SessionEvent } from './coordination.js';

const user = { id: 'f5bc6530-d2f3-46fd-b299-d86f40a09cc2', username: 'fixture', displayName: 'Synthetic account' };
const tokens: AuthTokensDto = { accessToken: 'synthetic-token', tokenType: 'Bearer', expiresIn: 60, user };

function browser(canRefresh = true) {
  let guard: RefreshGuard = 'ready';
  let queue = Promise.resolve();
  const listeners = new Set<(event: SessionEvent) => void>();
  return () => {
    let own: ((event: SessionEvent) => void) | null = null;
    return {
      canRefresh: () => canRefresh,
      rotatesRefresh: () => true,
      exclusive<T>(task: () => Promise<T>) {
        const result = queue.then(task);
        queue = result.then(() => undefined, () => undefined);
        return result;
      },
      guard: () => guard,
      setGuard: (value: RefreshGuard) => { guard = value; },
      notify: (event: SessionEvent) => {
        for (const listener of listeners) if (listener !== own) listener(event);
      },
      listen: (callback: (event: SessionEvent) => void) => {
        own = callback;
        listeners.add(callback);
        return () => { listeners.delete(callback); };
      },
    };
  };
}

function api() {
  return { login: vi.fn(async () => tokens), register: vi.fn(async () => tokens), refresh: vi.fn(async () => tokens),
    savePassword: vi.fn(async () => undefined), logout: vi.fn(async () => undefined), me: vi.fn(async () => user),
    changeLogin: vi.fn<(input: AuthLoginChange, token: string) => Promise<AuthTokensDto>>(async () => tokens),
    steamFinish: vi.fn<(input: AuthSteamFinish) => Promise<AuthTokensDto>>(async () => tokens) };
}

beforeEach(() => vi.useFakeTimers());
afterEach(() => { vi.clearAllTimers(); vi.useRealTimers(); });

describe('Auth session on a shared browser origin', () => {
  it('finishes Steam through the same coordinated session and preserves the guard when a manual link suggests sign-in', async () => {
    const service = api();
    const coordination = browser()();
    const auth = new AuthSession(true, service, coordination);
    const state = 'a'.repeat(43);
    service.steamFinish.mockRejectedValueOnce(new ApiClientError('STEAM_LINK_REQUIRED', 409));
    await expect(auth.finishSteam({ state, claim: false })).resolves.toBe(false);
    expect(coordination.guard()).toBe('ready');
    expect(auth.getSnapshot().error).toMatchObject({ code: 'STEAM_LINK_REQUIRED' });
    await expect(auth.finishSteam({ state, claim: true, accountId: user.id })).resolves.toBe(true);
    expect(auth.getSnapshot()).toMatchObject({ state: 'AUTHENTICATED', user });
    expect(service.steamFinish.mock.calls).toEqual([[{ state, claim: false }], [{ state, claim: true, accountId: user.id }]]);
  });

  it.each(['STEAM_SIGNUP_REQUIRED', 'STEAM_LINK_REQUIRED'])('allows explicit signup after %s, then accepts a rotated login method session', async code => {
    const service = api();
    const auth = new AuthSession(true, service, browser()());
    const state = 's'.repeat(43);
    service.steamFinish.mockRejectedValueOnce(new ApiClientError(code, 409));
    expect(await auth.finishSteam({ state, claim: false })).toBe(false);
    expect(auth.getSnapshot().user).toBeNull();
    expect(service.steamFinish).toHaveBeenCalledTimes(1);
    expect(await auth.finishSteam({ state, claim: false, create: true })).toBe(true);
    const input = { username: 'test-user', password: 'synthetic-password' };
    service.changeLogin.mockResolvedValueOnce({ ...tokens, accessToken: 'replacement' });
    expect(await auth.changeLogin(input)).toBe(true);
    expect(service.changeLogin).toHaveBeenCalledWith(input, tokens.accessToken);
    expect(await auth.withAccess(async token => token)).toBe('replacement');
  });

  it('uses the same session for registration, preserves the cookie guard on conflict and rejects duplicate submits', async () => {
    const service = api();
    const coordination = browser()();
    const a = new AuthSession(true, service, coordination);
    const input = { username: 'fixture', password: 'synthetic-password' };
    service.register.mockRejectedValueOnce(new ApiClientError('USERNAME_TAKEN', 409));
    await expect(a.register(input)).resolves.toBe(false);
    expect(coordination.guard()).toBe('ready');
    expect(a.getSnapshot()).toMatchObject({ state: 'GUEST', error: { code: 'USERNAME_TAKEN' } });
    await expect(Promise.all([a.register(input), a.register(input)])).resolves.toEqual([true, false]);
    expect(a.getSnapshot()).toMatchObject({ state: 'AUTHENTICATED', user });
    expect(service.register).toHaveBeenCalledTimes(2);
    expect(service.login).not.toHaveBeenCalled();
  });

  it('keeps the session after rejection and clears both tabs after a successful password update', async () => {
    const makeTab = browser();
    const service = api();
    const a = new AuthSession(true, service, makeTab());
    const b = new AuthSession(true, service, makeTab());
    const stop = b.connect();
    await Promise.all([a.restore(), b.restore()]);
    const input = { currentPassword: 'fixture', newPassword: 'synthetic', confirmation: 'synthetic' };
    service.savePassword.mockRejectedValueOnce(new ApiClientError('INVALID_CREDENTIALS', 401));
    await expect(a.savePassword(input)).rejects.toMatchObject({ code: 'INVALID_CREDENTIALS' });
    expect(a.getSnapshot().user).toEqual(user);
    await a.savePassword(input);
    expect(service.savePassword).toHaveBeenCalledWith(input, tokens.accessToken);
    for (const tab of [a, b]) expect(tab.getSnapshot()).toMatchObject({ state: 'GUEST', user: null });
    const recovery = { state: 'a'.repeat(43), newPassword: 'synthetic', confirmation: 'synthetic' };
    await a.savePassword(recovery);
    expect(service.savePassword).toHaveBeenLastCalledWith(recovery, undefined);
    expect(service.login).not.toHaveBeenCalled();
    stop();
  });

  it('coalesces parallel readers on expiry and serializes refresh requests across tabs', async () => {
    const makeTab = browser();
    const service = api();
    const a = new AuthSession(true, service, makeTab());
    const b = new AuthSession(true, service, makeTab());
    let inFlight = 0;
    service.refresh.mockImplementation(async () => {
      expect(++inFlight).toBe(1);
      await Promise.resolve();
      inFlight--;
      return tokens;
    });
    await Promise.all([a.restore(), a.restore(), b.restore()]);
    expect(service.refresh).toHaveBeenCalledTimes(2);
    vi.setSystemTime(Date.now() + 61_000);
    await expect(Promise.all([a.currentUser(), a.currentUser()])).resolves.toEqual([user, user]);
    expect(service.refresh).toHaveBeenCalledTimes(3);
    expect(service.me).toHaveBeenCalledWith(tokens.accessToken);
    expect(a.getSnapshot()).not.toHaveProperty('accessToken');
  });

  it('renews a live session from the server TTL and propagates a confirmed logout', async () => {
    const makeTab = browser();
    const service = api();
    const a = new AuthSession(true, service, makeTab());
    const b = new AuthSession(true, service, makeTab());
    const disconnect = b.connect();
    await b.restore();
    await vi.advanceTimersByTimeAsync(48_000);
    expect(service.refresh).toHaveBeenCalledTimes(2);
    await a.logout();
    expect(b.getSnapshot()).toMatchObject({ state: 'GUEST', user: null });
    await b.restore();
    expect(service.refresh).toHaveBeenCalledTimes(2);
    disconnect();
  });

  it('keeps ambiguous refreshes blocked across reloads and tabs until a password login', async () => {
    const makeTab = browser();
    const service = api();
    service.refresh.mockRejectedValueOnce(new ApiClientError('NETWORK_ERROR'));
    const a = new AuthSession(true, service, makeTab());
    const b = new AuthSession(true, service, makeTab());
    await Promise.all([a.restore(), b.restore()]);
    expect(service.refresh).toHaveBeenCalledTimes(1);
    expect(b.getSnapshot()).toMatchObject({ state: 'UNAVAILABLE', error: { code: 'AUTH_SESSION_UNCERTAIN' } });
    await expect(a.login('fixture', 'synthetic-password')).resolves.toBe(true);
    await new AuthSession(true, service, makeTab()).restore();
    expect(service.refresh).toHaveBeenCalledTimes(2);
  });

  it('finishes an in-flight rotation before logout and distinguishes unconfirmed logout', async () => {
    const service = api();
    const a = new AuthSession(true, service, browser()());
    let resolveRefresh: (value: AuthTokensDto) => void = () => undefined;
    service.refresh.mockImplementationOnce(() => new Promise(resolve => { resolveRefresh = resolve; }));
    const refresh = a.restore();
    await Promise.resolve();
    const logout = a.logout();
    expect(service.logout).not.toHaveBeenCalled();
    resolveRefresh(tokens);
    await Promise.all([refresh, logout]);
    expect(a.getSnapshot()).toMatchObject({ state: 'GUEST' });
    await a.login('fixture', 'synthetic-password');
    service.logout.mockRejectedValueOnce(new ApiClientError('NETWORK_ERROR'));
    await a.logout();
    expect(a.getSnapshot()).toMatchObject({ state: 'UNAVAILABLE', user: null, logoutUnconfirmed: true });
  });

  it('honors Retry-After and the manual sign-in fallback without Web Locks', async () => {
    const service = api();
    const a = new AuthSession(true, service, browser(false)());
    await a.restore();
    expect(service.refresh).not.toHaveBeenCalled();
    expect(a.getSnapshot().state).toBe('GUEST');
    const limit = new ApiClientError('RATE_LIMITED', 429, undefined, undefined, '5');
    expect(waitUntil(limit, 1_000)).toBe(6_000);
    service.login.mockRejectedValueOnce(limit);
    await expect(a.login('fixture', 'synthetic-password')).resolves.toBe(false);
    await expect(a.login('fixture', 'synthetic-password')).resolves.toBe(false);
    expect(service.login).toHaveBeenCalledTimes(1);
    await vi.advanceTimersByTimeAsync(5_000);
    await expect(a.login('fixture', 'synthetic-password')).resolves.toBe(true);
  });

  it('keeps a registration cooldown across form changes without blocking sign-in', async () => {
    const service = api();
    const auth = new AuthSession(true, service, browser()());
    const input = { username: 'fixture', password: 'synthetic-password' };
    service.register.mockRejectedValueOnce(new ApiClientError('RATE_LIMITED', 429, undefined, undefined, '5'));
    await expect(auth.register(input)).resolves.toBe(false);
    expect(auth.retryDeadline('register')).toBe(Date.now() + 5000);
    await expect(auth.register(input)).resolves.toBe(false);
    expect(service.register).toHaveBeenCalledTimes(1);
    await expect(auth.login(input.username, input.password)).resolves.toBe(true);
    await vi.advanceTimersByTimeAsync(5000);
    expect(auth.retryDeadline('register')).toBe(0);
  });
});
