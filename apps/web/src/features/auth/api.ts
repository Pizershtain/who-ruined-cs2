import { authSteamRedirectSchema, authTokensSchema, authUserSchema, type AuthSteamFinish, type AuthPasswordChange, type AuthPasswordReset, type AuthLoginChange, type AuthRegistrationInput, type AuthSteamStart } from '@who-ruined/contracts';
import { z } from 'zod';
import { request } from '../../shared/api/transport.js';

const shared = { credentials: 'same-origin', cache: 'no-store' } as const;
const post = () => ({ ...shared, method: 'POST', signal: AbortSignal.timeout(15_000) });

export const authApi = {
  login: (username: string, password: string) => request('/api/v1/auth/login', {
    ...post(), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify({ username, password }),
  }, authTokensSchema),
  register: (input: AuthRegistrationInput) => request('/api/v1/auth/register', {
    ...post(), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }, authTokensSchema),
  recoveryStart: () => request('/api/v1/auth/password/recovery/start', {
    ...post(), headers: { 'Content-Type': 'application/json' }, body: '{}',
  }, authSteamRedirectSchema),
  savePassword: (input: AuthPasswordChange | AuthPasswordReset, token?: string) =>
    request('state' in input ? '/api/v1/auth/password/reset' : '/api/v1/auth/password/change', {
      ...post(), body: JSON.stringify(input),
      headers: { 'Content-Type': 'application/json', ...(token && { Authorization: 'Bearer ' + token }) },
    }, z.undefined()),
  steamStart: (input: AuthSteamStart, token?: string) => request('/api/v1/auth/steam/start', {
    ...post(), headers: {
      'Content-Type': 'application/json',
      ...(token ? { Authorization: `Bearer ${token}` } : {}),
    },
    body: JSON.stringify(input),
  }, authSteamRedirectSchema),
  steamFinish: (input: AuthSteamFinish) => request('/api/v1/auth/steam/finish', {
    ...post(), headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(input),
  }, authTokensSchema),
  changeLogin: (input: AuthLoginChange, token: string) => request('username' in input
    ? '/api/v1/auth/password' : '/api/v1/auth/steam/unlink', {
    ...post(), headers: { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` },
    body: JSON.stringify(input),
  }, authTokensSchema),
  refresh: () => request('/api/v1/auth/refresh', post(), authTokensSchema),
  logout: () => request('/api/v1/auth/logout', post(), z.undefined()),
  me: (token: string) => request('/api/v1/auth/me', { ...shared,
    headers: { Authorization: `Bearer ${token}` }, signal: AbortSignal.timeout(15_000),
  }, authUserSchema),
};
