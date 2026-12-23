import { createHash } from 'node:crypto';
import { faceitIdSchema } from '@who-ruined/contracts';
import { z } from 'zod';
import { AuthFault } from './fault.js';
import { boundedReply } from './provider-reply.js';
import type { AuthConfig } from './runtime.js';

export const faceitFlowSeconds = 600;
const issuer = 'https://api.faceit.com/auth';
type Settings = AuthConfig['faceit'];

export function connectUrl(config: Settings, state: string, verifier: string) {
  if (!config.clientId || !config.clientSecret) throw new AuthFault('FACEIT_UNAVAILABLE');
  const url = new URL('https://accounts.faceit.com/');
  url.search = new URLSearchParams({
    response_type: 'code', client_id: config.clientId, redirect_uri: config.redirectUri,
    scope: 'openid profile', state, code_challenge_method: 'S256',
    code_challenge: createHash('sha256').update(verifier).digest('base64url'),
  }).toString();
  return url.href;
}

export function callbackParams(query: string) {
  const params = new URLSearchParams(query);
  const state = params.get('state');
  const code = params.get('code');
  if (!state || !/^[A-Za-z0-9_-]{43}$/u.test(state) || new Set(params.keys()).size !== params.size
    || (params.has('iss') && params.get('iss') !== issuer)
    || (params.has('error') ? params.has('code') : !code || code.length > 2048)) throw new AuthFault('FACEIT_FLOW_INVALID');
  return { state, code, error: params.get('error') };
}

// Only the authenticated server-to-server UserInfo response supplies the subject.
// We never decode, retain or return the provider's ID or refresh tokens.
export async function exchangeCode(config: Settings, code: string, verifier: string, request: typeof fetch) {
  if (!config.clientId || !config.clientSecret) throw new AuthFault('FACEIT_UNAVAILABLE');
  const signal = AbortSignal.timeout(6000);
  const basic = Buffer.from(config.clientId + ':' + config.clientSecret).toString('base64');
  try {
    const token = await request(issuer + '/v1/oauth/token', {
      method: 'POST', redirect: 'error', signal,
      headers: { Authorization: 'Basic ' + basic, 'Content-Type': 'application/x-www-form-urlencoded' },
      body: new URLSearchParams({ grant_type: 'authorization_code', redirect_uri: config.redirectUri, code, code_verifier: verifier }),
    });
    if (token.status === 400) throw new AuthFault('FACEIT_FLOW_INVALID');
    const { access_token } = z.object({ access_token: z.string().min(1).max(8192) })
      .parse(JSON.parse(await boundedReply(token, 32_768)));
    const info = await request(issuer + '/v1/resources/userinfo', {
      headers: { Authorization: 'Bearer ' + access_token }, redirect: 'error', signal,
    });
    const { sub, guid } = z.object({ sub: faceitIdSchema.optional(), guid: faceitIdSchema.optional() })
      .parse(JSON.parse(await boundedReply(info, 32_768)));
    const id = sub ?? guid;
    if (!id || (sub && guid && sub !== guid)) throw new AuthFault('FACEIT_FLOW_INVALID');
    return id;
  } catch (error) {
    if (error instanceof AuthFault && error.code === 'FACEIT_FLOW_INVALID') throw error;
    throw new AuthFault('FACEIT_UNAVAILABLE');
  }
}
