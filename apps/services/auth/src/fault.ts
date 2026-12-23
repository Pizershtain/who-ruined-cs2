import type { AuthErrorCode } from '@who-ruined/contracts';

const faults = {
  INVALID_CREDENTIALS: [401, 'Invalid username or password.'],
  UNAUTHENTICATED: [401, 'Authentication required.'],
  SESSION_EXPIRED: [401, 'The session has expired.'],
  AUTH_ORIGIN_NOT_ALLOWED: [403, 'Request origin is not allowed.'],
  RATE_LIMITED: [429, 'Too many login attempts.'],
  USERNAME_TAKEN: [409, 'This username is already taken.'],
  INVALID_REQUEST: [400, 'Invalid request.'],
  AUTH_UNAVAILABLE: [503, 'Authentication is temporarily unavailable.'],
  FACEIT_FLOW_INVALID: [400, 'FACEIT link request is invalid or expired.'],
  FACEIT_LINK_CONFLICT: [409, 'FACEIT account conflict.'],
  FACEIT_UNAVAILABLE: [503, 'FACEIT is unavailable.'],
  STEAM_SIGNUP_REQUIRED: [409, 'Create an account or sign in to link Steam.'],
  STEAM_REAUTH_REQUIRED: [409, 'Sign in with Steam again to continue.'],
  LAST_LOGIN_METHOD: [409, 'Add a password before removing Steam.'],
  STEAM_LINK_REQUIRED: [409, 'Sign in to link Steam to an existing account or create a new account.'],
  STEAM_LINK_CONFLICT: [409, 'This Steam identity cannot be linked to this account.'],
  STEAM_FLOW_INVALID: [400, 'The Steam sign-in request is invalid or expired.'],
} as const satisfies Partial<Record<AuthErrorCode, readonly [number, string]>>;

export class AuthFault extends Error {
  readonly status: number;
  constructor(readonly code: keyof typeof faults, readonly retryAfter?: number) {
    const [status, message] = faults[code];
    super(message);
    this.status = status;
  }
}
