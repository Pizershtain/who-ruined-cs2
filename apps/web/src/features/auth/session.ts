import type { AuthPasswordChange, AuthPasswordReset, AuthSteamFinish, AuthLoginChange, AuthRegistrationInput, AuthTokensDto, AuthUserDto } from '@who-ruined/contracts';
import { ApiClientError } from '../../shared/api/transport.js';
import { authApi } from './api.js';
import { browserCoordination, type SessionEvent } from './coordination.js';

type State = 'GUEST' | 'CHECKING' | 'AUTHENTICATED' | 'UNAVAILABLE';
type SessionAction = 'login' | 'register' | 'steam';
type Snapshot = { state: State; user: AuthUserDto | null; error: unknown; busy: boolean; logoutUnconfirmed: boolean };

function rejectedBeforeRotation(error: unknown) {
  return error instanceof ApiClientError && [400, 401, 403, 404, 409, 413, 414, 429].includes(error.status);
}

export function waitUntil(error: unknown, now: number): number {
  if (!(error instanceof ApiClientError) || error.status !== 429) return 0;
  const retryAfter = error.retryAfter ?? '';
  if (/^\d+$/u.test(retryAfter)) return now + Number(retryAfter) * 1_000;
  const retryDate = Date.parse(retryAfter);
  return Number.isFinite(retryDate) ? Math.max(now, retryDate) : now + 1_000;
}

export class AuthSession {
  private snapshot: Snapshot;
  private readonly listeners = new Set<() => void>();
  private generation = 0;
  private renewal: { generation: number; task: Promise<void> } | null = null;
  private access: { token: string; expiresAt: number } | null = null;
  private timer: ReturnType<typeof setTimeout> | undefined;
  // The service uses independent rate limits for registration, sign-in and Steam.
  private readonly retryAt: Record<SessionAction, number> = { login: 0, register: 0, steam: 0 };

  constructor(
    private readonly enabled: boolean,
    private readonly api: Omit<typeof authApi, 'steamStart' | 'recoveryStart'> = authApi,
    private readonly coordination = browserCoordination,
  ) {
    this.snapshot = { state: enabled ? 'CHECKING' : 'GUEST', user: null, error: null, busy: false, logoutUnconfirmed: false };
  }

  getSnapshot = () => this.snapshot;
  subscribe = (listener: () => void) => {
    this.listeners.add(listener);
    return () => { this.listeners.delete(listener); };
  };

  private update(fields: Partial<Snapshot>) {
    this.snapshot = { ...this.snapshot, ...fields };
    for (const listener of this.listeners) listener();
  }

  private clear() {
    clearTimeout(this.timer);
    this.access = null;
  }

  private accept(issued: AuthTokensDto, user = issued.user) {
    const duration = issued.expiresIn * 1_000;
    this.access = { token: issued.accessToken, expiresAt: Date.now() + duration };
    this.update({ state: 'AUTHENTICATED', user, error: null, logoutUnconfirmed: false });
    clearTimeout(this.timer);
    this.timer = setTimeout(() => {
      if (this.coordination.canRefresh()) void this.restore();
      else { this.clear(); this.update({ state: 'GUEST', user: null, error: new ApiClientError('SESSION_EXPIRED') }); }
    }, this.coordination.canRefresh() ? duration - Math.min(30_000, duration / 5) : duration);
  }

  connect(): () => void {
    if (!this.enabled) return () => undefined;
    const disconnect = this.coordination.listen(event => this.externalChange(event));
    void this.restore();
    return disconnect;
  }

  private externalChange(event: SessionEvent) {
    this.generation++;
    this.clear();
    if (event === 'login') {
      void this.restore();
    } else {
      const unconfirmed = event === 'logout-unconfirmed';
      this.update({ state: unconfirmed ? 'UNAVAILABLE' : 'GUEST', user: null,
        error: unconfirmed ? new ApiClientError('AUTH_UNAVAILABLE') : null, logoutUnconfirmed: unconfirmed });
    }
  }

  restore(): Promise<void> {
    if (!this.enabled || this.snapshot.busy) return Promise.resolve();
    const generation = this.generation;
    if (this.renewal?.generation === generation) return this.renewal.task;
    if (!this.access) this.update({ state: 'CHECKING', user: null, error: null, logoutUnconfirmed: false });

    const task = this.coordination.exclusive(async () => {
      if (generation !== this.generation) return;
      const guard = this.coordination.guard();
      if (guard === 'uncertain') throw new ApiClientError('AUTH_SESSION_UNCERTAIN');
      if (guard === 'guest' || !this.coordination.canRefresh()) {
        this.clear();
        this.update({ state: 'GUEST', user: null, error: null });
        return;
      }
      const rotates = this.coordination.rotatesRefresh();
      // A rotating request can consume the cookie without a response.
      if (rotates) this.coordination.setGuard('uncertain');
      let issued: AuthTokensDto;
      try {
        issued = await this.api.refresh();
      } catch (error) {
        if (!rotates && (generation !== this.generation || this.coordination.guard() !== 'ready')) return;
        if (error instanceof ApiClientError && error.status === 401) {
          this.coordination.setGuard('guest');
          this.coordination.notify('logout');
          if (generation === this.generation) {
            const expired = this.access !== null || error.code === 'SESSION_EXPIRED';
            this.clear();
            this.update({ state: 'GUEST', user: null, error: expired ? new ApiClientError('SESSION_EXPIRED') : null });
          }
          return;
        }
        if (rotates && rejectedBeforeRotation(error)) this.coordination.setGuard('ready');
        throw error;
      }
      if (rotates) this.coordination.setGuard('ready');
      if (generation === this.generation && (rotates || this.coordination.guard() === 'ready')) this.accept(issued);
    }).catch((error: unknown) => {
      if (generation === this.generation) {
        this.clear();
        this.update({ state: 'UNAVAILABLE', user: null, error });
      }
    }).finally(() => {
      if (this.renewal?.generation === generation) this.renewal = null;
    });
    this.renewal = { generation, task };
    return task;
  }

  async withAccess<T>(request: (token: string) => Promise<T>): Promise<T> {
    if (!this.access || Date.now() >= this.access.expiresAt) await this.restore();
    if (!this.access || Date.now() >= this.access.expiresAt) throw new ApiClientError('UNAUTHENTICATED', 401);
    const generation = this.generation;
    const data = await request(this.access.token);
    if (generation !== this.generation || !this.access) throw new ApiClientError('UNAUTHENTICATED', 401);
    return data;
  }

  currentUser(): Promise<AuthUserDto> {
    return this.withAccess(token => this.api.me(token));
  }

  login(username: string, password: string): Promise<boolean> {
    return this.start('login', () => this.api.login(username, password));
  }

  register(input: AuthRegistrationInput): Promise<boolean> {
    return this.start('register', () => this.api.register(input));
  }

  finishSteam(input: AuthSteamFinish): Promise<boolean> {
    return this.start('steam', () => this.api.steamFinish(input));
  }

  async changeLogin(input: AuthLoginChange): Promise<boolean> {
    const userId = this.snapshot.user?.id;
    const token = await this.withAccess(async access => access);
    if (!userId || userId !== this.snapshot.user?.id) throw new ApiClientError('UNAUTHENTICATED', 401);
    return this.start('steam', () => this.api.changeLogin(input, token));
  }

  retryDeadline(action: SessionAction) {
    return this.retryAt[action] > Date.now() ? this.retryAt[action] : 0;
  }

  private async start(action: SessionAction, issue: () => Promise<AuthTokensDto>): Promise<boolean> {
    if (!this.enabled || this.snapshot.busy || this.retryDeadline(action)) return false;
    const generation = ++this.generation;
    const currentUser = action === 'steam' ? this.snapshot.user : null;
    if (!currentUser) this.clear();
    this.update({ state: currentUser ? 'AUTHENTICATED' : 'GUEST', user: currentUser, error: null, busy: true, logoutUnconfirmed: false });
    try {
      return await this.coordination.exclusive(async () => {
        const guard = this.coordination.guard();
        this.coordination.setGuard('uncertain');
        let issued: AuthTokensDto;
        try { issued = await issue(); }
        catch (error) {
          if (rejectedBeforeRotation(error)) this.coordination.setGuard(guard);
          throw error;
        }
        this.coordination.setGuard('ready');
        this.coordination.notify('login');
        this.accept(issued);
        try {
          const verified = await this.currentUser();
          if (verified.id !== issued.user.id) throw new ApiClientError('INVALID_RESPONSE');
          this.update({ user: verified });
        } catch (error) {
          // The successful token response also authenticates the user. A
          // transport hiccup during the optional read does not undo login.
          if (error instanceof ApiClientError && (error.status === 401 || error.code === 'INVALID_RESPONSE')) {
            this.clear();
            throw error;
          }
        }
        return true;
      });
    } catch (error) {
      this.retryAt[action] = waitUntil(error, Date.now());
      if (currentUser && generation === this.generation && this.access && Date.now() < this.access.expiresAt
        && rejectedBeforeRotation(error)) {
        this.update({ error });
        return false;
      }
      this.clear();
      this.update({ state: rejectedBeforeRotation(error) ? 'GUEST' : 'UNAVAILABLE', user: null, error });
      return false;
    } finally {
      this.update({ busy: false });
    }
  }

  async savePassword(input: AuthPasswordChange | AuthPasswordReset) {
    const generation = this.generation;
    const token = 'state' in input ? undefined : await this.withAccess(async access => access);
    if (!this.enabled || generation !== this.generation || this.snapshot.busy) throw new ApiClientError('UNAUTHENTICATED');
    this.update({ busy: true });
    try {
      await this.coordination.exclusive(async () => {
        if (generation !== this.generation) throw new ApiClientError('UNAUTHENTICATED');
        await this.api.savePassword(input, token);
        this.coordination.setGuard('guest');
        this.coordination.notify('logout');
        this.externalChange('logout');
      });
    } finally {
      this.update({ busy: false });
    }
  }

  async logout(): Promise<void> {
    if (this.snapshot.busy) return;
    const generation = ++this.generation;
    this.clear();
    this.update({ busy: true, error: null });
    try {
      await this.coordination.exclusive(async () => {
        this.coordination.setGuard('uncertain');
        try {
          await this.api.logout();
        } catch (error) {
          this.coordination.notify('logout-unconfirmed');
          throw error;
        }
        this.coordination.setGuard('guest');
        this.coordination.notify('logout');
        this.update({ state: 'GUEST', user: null, logoutUnconfirmed: false });
      });
    } catch (error) {
      if (generation === this.generation) this.update({ state: 'UNAVAILABLE', user: null, error, logoutUnconfirmed: true });
    } finally {
      this.update({ busy: false });
    }
  }
}
