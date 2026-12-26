import {
  Body, Catch, Controller, Delete, Get, HttpCode, HttpException, Inject, Optional, Post, Put, Req, Res,
  type ArgumentsHost, type ExceptionFilter,
} from '@nestjs/common';
import { randomUUID } from 'node:crypto';
import { isIP } from 'node:net';
import type { Request, Response } from 'express';
import { authPasswordChangeSchema, authPasswordResetSchema, authAddPasswordSchema, authSteamUnlinkSchema, authLoginSchema, authPlayerLinkInputSchema, authRegistrationSchema, authSteamFinishSchema, authSteamStartSchema, type AuthLoginChange } from '@who-ruined/contracts';
import { PrismaClient } from '../generated/client/index.js';
import { AuthFault } from './fault.js';
import { AuthService, type Issued } from './service.js';
import type { AuthConfig } from './runtime.js';
import { faceitFinishSchema, faceitRevisionSchema, faceitStartSchema } from '@who-ruined/contracts';
import { faceitFlowSeconds } from './faceit-connect.js';
import { steamFlowLifetime } from './steam-openid.js';

export const authHttpConfig = Symbol('authHttpConfig');
export const authLoopback = Symbol('authLoopback');
type AuthEndpoint = { auth: AuthService; config: AuthConfig };

function requestHost(request: Request, config: AuthConfig) {
  return config.trustGateway ? request.headers['x-forwarded-host'] : request.headers.host;
}

export function assertBrowserOrigin(request: Request, config: AuthConfig, write: boolean, allowQuery = false): void {
  const host = requestHost(request, config);
  const scheme = config.trustGateway ? request.headers['x-forwarded-proto'] : 'http';
  const fetchSite = request.headers['sec-fetch-site'];
  if (host !== config.origin.host || scheme + ':' !== config.origin.protocol
    || (write && (request.headers.origin !== config.origin.origin
      || (fetchSite !== undefined && fetchSite !== 'same-origin')))) throw new AuthFault('AUTH_ORIGIN_NOT_ALLOWED');
  if (!allowQuery && request.originalUrl.includes('?')) throw new AuthFault('INVALID_REQUEST');
}

export function clientAddress(request: Request, trustGateway: boolean): string {
  const raw = trustGateway ? request.headers['x-real-ip'] : request.socket.remoteAddress;
  if (typeof raw !== 'string' || !isIP(raw)) throw new AuthFault('INVALID_REQUEST');
  return raw.toLowerCase().replace(/^::ffff:(?=\d)/u, '');
}

function cookieName(config: AuthConfig): string {
  if (config.lan) return 'wrc_refresh_lan_dev';
  return config.local ? 'wrc_refresh_dev' : '__Host-wrc_refresh';
}

function cookieOptions(config: AuthConfig) {
  return { httpOnly: true, path: '/', sameSite: 'strict', secure: !config.local } as const;
}

export function readRefreshCookie(raw: string | undefined, name: string): string | null {
  const value = readCookie(raw, name);
  return value && /^[A-Za-z0-9_-]{43}$/u.test(value) && Buffer.from(value, 'base64url').toString('base64url') === value ? value : null;
}

function readCookie(raw: string | undefined, name: string): string | null {
  if (!raw || raw.length > 8192) return null;
  const pairs = raw.split(';').map(part => part.trim()).filter(part => part.startsWith(name + '='));
  return pairs.length === 1 ? pairs[0]!.slice(name.length + 1) : null;
}

function faceitCookieName(config: AuthConfig) {
  return config.local ? 'wrc_faceit_dev' : '__Host-wrc_faceit';
}

function steamCookieName(config: AuthConfig): string {
  if (config.lan) return 'wrc_steam_lan_dev';
  return config.local ? 'wrc_steam_dev' : '__Host-wrc_steam';
}

function providerCookieOptions(config: AuthConfig) {
  return { ...cookieOptions(config), sameSite: 'lax' } as const;
}

function bearer(request: Request): string {
  const header = request.headers.authorization;
  const value = header && header.length < 2048 ? /^Bearer ([A-Za-z0-9_.-]+)$/iu.exec(header)?.[1] : undefined;
  if (!value) throw new AuthFault('UNAUTHENTICATED');
  return value;
}

@Catch()
export class AuthExceptions implements ExceptionFilter {
  catch(error: unknown, host: ArgumentsHost): void {
    const response = host.switchToHttp().getResponse<Response>();
    const requestId = response.getHeader('x-request-id') ?? randomUUID();
    response.setHeader('Cache-Control', 'no-store').setHeader('x-request-id', requestId);
    if (error instanceof AuthFault) {
      if (error.retryAfter) response.setHeader('Retry-After', error.retryAfter);
      response.status(error.status).json({ error: { code: error.code, message: error.message }, requestId });
      return;
    }
    const status = error instanceof HttpException ? error.getStatus() : 500;
    if (status >= 400 && status < 500) {
      const code = status === 413 ? 'SIZE_LIMIT' : status === 404 ? 'NOT_FOUND' : 'INVALID_REQUEST';
      response.status(status).json({ error: { code, message: 'Request rejected.' }, requestId });
      return;
    }
    console.error(JSON.stringify({ event: 'auth_request_failed', requestId }));
    const fault = new AuthFault('AUTH_UNAVAILABLE');
    response.status(fault.status).json({ error: { code: fault.code, message: fault.message }, requestId });
  }
}

@Controller('auth')
export class AuthController {
  constructor(
    @Inject(AuthService) private readonly auth: AuthService,
    @Inject(authHttpConfig) private readonly config: AuthConfig,
    @Inject(PrismaClient) private readonly db: PrismaClient,
    @Optional() @Inject(authLoopback) private readonly loopback?: AuthEndpoint,
  ) {}

  private endpoint(request: Request, write: boolean, allowQuery = false): AuthEndpoint {
    const selected = this.loopback && requestHost(request, this.loopback.config) === this.loopback.config.origin.host
      ? this.loopback : { auth: this.auth, config: this.config };
    assertBrowserOrigin(request, selected.config, write, allowQuery);
    return selected;
  }

  private writeCookie(response: Response, issued: Issued, config: AuthConfig) {
    response.cookie(cookieName(config), issued.refreshToken, { ...cookieOptions(config), expires: issued.cookieUntil });
    return issued.body;
  }

  @Post('login')
  @HttpCode(200)
  async login(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    if (!request.is('application/json')) throw new AuthFault('INVALID_REQUEST');
    const input = authLoginSchema.safeParse(payload);
    if (!input.success || Buffer.byteLength(input.data.password) > 1024) throw new AuthFault('INVALID_REQUEST');
    try {
      const issued = await auth.authenticateWithPassword(input.data.username, input.data.password, clientAddress(request, config.trustGateway));
      console.info(JSON.stringify({ event: 'auth_login_accepted', requestId: response.getHeader('x-request-id') }));
      return this.writeCookie(response, issued, config);
    } catch (error) {
      console.info(JSON.stringify({ event: 'auth_login_rejected', requestId: response.getHeader('x-request-id') }));
      throw error;
    }
  }

  @Post('register')
  @HttpCode(201)
  async register(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    if (!request.is('application/json')) throw new AuthFault('INVALID_REQUEST');
    const input = authRegistrationSchema.safeParse(payload);
    if (!input.success) throw new AuthFault('INVALID_REQUEST');
    const issued = await auth.register(input.data, clientAddress(request, config.trustGateway));
    return this.writeCookie(response, issued, config);
  }

  @Post('password')
  @HttpCode(200)
  async addPassword(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const input = authAddPasswordSchema.safeParse(payload);
    if (!input.success) throw new AuthFault('INVALID_REQUEST');
    return this.changeLogin(request, response, input.data);
  }

  @Post('steam/unlink')
  @HttpCode(200)
  async unlinkSteam(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const input = authSteamUnlinkSchema.safeParse(payload);
    if (!input.success || Buffer.byteLength(input.data.password) > 1024) throw new AuthFault('INVALID_REQUEST');
    return this.changeLogin(request, response, input.data);
  }

  private async changeLogin(request: Request, response: Response, input: AuthLoginChange) {
    const { auth, config } = this.endpoint(request, true);
    if (!request.is('application/json')) throw new AuthFault('INVALID_REQUEST');
    const issued = await auth.changeLogin(bearer(request), input, clientAddress(request, config.trustGateway),
      readRefreshCookie(request.headers.cookie, cookieName(config)));
    return this.writeCookie(response, issued, config);
  }

  @Post('refresh')
  @HttpCode(200)
  async refresh(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    try {
      const token = readRefreshCookie(request.headers.cookie, cookieName(config));
      if (!token) throw new AuthFault('UNAUTHENTICATED');
      const issued = await auth.refresh(token);
      // A LAN refresh never writes a cookie that could overwrite a newer login or logout from another tab.
      return config.lan ? issued.body : this.writeCookie(response, issued, config);
    } catch (error) {
      if (!config.lan && error instanceof AuthFault && error.status === 401) response.clearCookie(cookieName(config), cookieOptions(config));
      throw error;
    }
  }

  @Get('faceit')
  faceit(@Req() request: Request) {
    return this.endpoint(request, false).auth.faceit.read(bearer(request));
  }

  @Post('faceit/start')
  @HttpCode(200)
  async faceitStart(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    const input = faceitStartSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success) throw new AuthFault('INVALID_REQUEST');
    const flow = await auth.faceit.start(bearer(request), input.data.revision);
    response.cookie(faceitCookieName(config), flow.verifier, { ...providerCookieOptions(config), maxAge: faceitFlowSeconds * 1000 });
    return { url: flow.url };
  }

  @Get('faceit/callback')
  async faceitCallback(@Req() request: Request, @Res() response: Response) {
    response.setHeader('Referrer-Policy', 'no-referrer');
    const { auth, config } = this.endpoint(request, false, true);
    const verifier = readRefreshCookie(request.headers.cookie, faceitCookieName(config));
    const params = new URLSearchParams({ tab: 'about', faceit: 'invalid' });
    if (verifier) {
      try {
        const state = await auth.faceit.callback(new URL(request.originalUrl, config.origin).search, verifier);
        params.set('faceit', state ? 'ready' : 'cancelled');
        if (state) params.set('state', state);
      } catch (error) {
        if (!(error instanceof AuthFault)) throw error;
        if (error.code === 'FACEIT_UNAVAILABLE') params.set('faceit', 'unavailable');
      }
    }
    response.redirect(303, '/profile?' + params);
  }

  @Post('faceit/finish')
  @HttpCode(204)
  async faceitFinish(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    const input = faceitFinishSchema.safeParse(payload);
    const verifier = readRefreshCookie(request.headers.cookie, faceitCookieName(config));
    if (!request.is('application/json') || !input.success || !verifier) throw new AuthFault('FACEIT_FLOW_INVALID');
    await auth.faceit.finish(bearer(request), input.data.state, verifier);
    response.clearCookie(faceitCookieName(config), providerCookieOptions(config));
  }

  @Post('faceit/refresh')
  @HttpCode(204)
  async faceitRefresh(@Req() request: Request, @Body() payload: unknown) {
    const { auth } = this.endpoint(request, true);
    const input = faceitRevisionSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success) throw new AuthFault('INVALID_REQUEST');
    await auth.faceit.refresh(bearer(request), input.data.revision);
  }

  @Post('faceit/unlink')
  @HttpCode(204)
  async faceitUnlink(@Req() request: Request, @Body() payload: unknown) {
    const { auth } = this.endpoint(request, true);
    const input = faceitRevisionSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success) throw new AuthFault('INVALID_REQUEST');
    await auth.faceit.unlink(bearer(request), input.data.revision);
  }

  @Post('password/change')
  @HttpCode(204)
  async changePassword(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    const input = authPasswordChangeSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success) throw new AuthFault('INVALID_REQUEST');
    await auth.changePassword(bearer(request), input.data, clientAddress(request, config.trustGateway));
    response.clearCookie(cookieName(config), cookieOptions(config));
  }

  @Post('password/recovery/start')
  @HttpCode(200)
  async startRecovery(@Req() request: Request, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    if (!request.is('application/json') || Object.keys(request.body ?? {}).length) throw new AuthFault('INVALID_REQUEST');
    const flow = await auth.startPasswordRecovery(clientAddress(request, config.trustGateway));
    return this.writeSteamFlow(response, flow, config);
  }

  @Post('password/reset')
  @HttpCode(204)
  async resetPassword(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    const input = authPasswordResetSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success) throw new AuthFault('INVALID_REQUEST');
    const key = readCookie(request.headers.cookie, steamCookieName(config));
    if (!key) throw new AuthFault('STEAM_FLOW_INVALID');
    await auth.resetPassword(key, input.data, clientAddress(request, config.trustGateway));
    response.clearCookie(steamCookieName(config), providerCookieOptions(config));
    response.clearCookie(cookieName(config), cookieOptions(config));
  }

  @Post('steam/start')
  @HttpCode(200)
  async steamStart(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    const input = authSteamStartSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success
      || (input.data.mode === 'REPLACE' && Buffer.byteLength(input.data.password) > 1024)) throw new AuthFault('INVALID_REQUEST');
    const flow = await auth.startSteam(clientAddress(request, config.trustGateway),
      input.data.mode === 'LOGIN' ? undefined : bearer(request), input.data.mode === 'REPLACE' ? input.data.password : undefined);
    return this.writeSteamFlow(response, flow, config);
  }

  private writeSteamFlow(response: Response, flow: { key: string; url: string }, config: AuthConfig) {
    response.cookie(steamCookieName(config), flow.key, { ...providerCookieOptions(config), maxAge: steamFlowLifetime * 1000 });
    response.setHeader('Referrer-Policy', 'no-referrer');
    return { url: flow.url };
  }

  @Get('steam/callback')
  async steamCallback(@Req() request: Request, @Res() response: Response): Promise<void> {
    response.setHeader('Referrer-Policy', 'no-referrer');
    const { auth, config } = this.endpoint(request, false, true);
    const key = readCookie(request.headers.cookie, steamCookieName(config));
    const queryStart = request.originalUrl.indexOf('?');
    const redirect = new URLSearchParams({ steam: 'invalid' });
    if (key && queryStart >= 0) {
      try {
        const outcome = await auth.acceptSteamCallback(request.originalUrl.slice(queryStart + 1), key);
        redirect.set('steam', outcome.result);
        if (outcome.result === 'ready' || outcome.result === 'recovery') redirect.set('state', outcome.state);
        else response.clearCookie(steamCookieName(config), providerCookieOptions(config));
      } catch (error) {
        if (!(error instanceof AuthFault)) throw error;
        if (error.code === 'AUTH_UNAVAILABLE') redirect.set('steam', 'unavailable');
      }
    }
    response.redirect(303, '/auth/steam?' + redirect);
  }

  @Post('steam/finish')
  @HttpCode(200)
  async steamFinish(@Req() request: Request, @Body() payload: unknown, @Res({ passthrough: true }) response: Response) {
    const { auth, config } = this.endpoint(request, true);
    const input = authSteamFinishSchema.safeParse(payload);
    if (!request.is('application/json') || !input.success) throw new AuthFault('INVALID_REQUEST');
    const key = readCookie(request.headers.cookie, steamCookieName(config));
    if (!key) throw new AuthFault('STEAM_FLOW_INVALID');
    const issued = await auth.finishSteam(key, input.data, readRefreshCookie(request.headers.cookie, cookieName(config)));
    response.clearCookie(steamCookieName(config), providerCookieOptions(config));
    return this.writeCookie(response, issued, config);
  }

  @Post('logout')
  @HttpCode(204)
  async logout(@Req() request: Request, @Res({ passthrough: true }) response: Response): Promise<void> {
    const { auth, config } = this.endpoint(request, true);
    await auth.logout(readRefreshCookie(request.headers.cookie, cookieName(config)));
    response.clearCookie(cookieName(config), cookieOptions(config));
  }

  @Get('me')
  me(@Req() request: Request) {
    return this.endpoint(request, false).auth.me(bearer(request));
  }

  @Get('player-link')
  playerLink(@Req() request: Request) {
    return this.endpoint(request, false).auth.readPlayerLink(bearer(request), request.headers.prefer === 'include="steam-avatar"');
  }

  @Put('player-link')
  savePlayerLink(@Req() request: Request, @Body() payload: unknown) {
    const { auth } = this.endpoint(request, true);
    const token = bearer(request);
    if (!request.is('application/json')) throw new AuthFault('INVALID_REQUEST');
    const input = authPlayerLinkInputSchema.safeParse(payload);
    if (!input.success) throw new AuthFault('INVALID_REQUEST');
    return auth.savePlayerLink(token, input.data);
  }

  @Delete('player-link')
  deletePlayerLink(@Req() request: Request) {
    return this.endpoint(request, true).auth.deletePlayerLink(bearer(request));
  }

  @Get('health')
  health() { return { status: 'ok' }; }

  @Get('ready')
  async ready() {
    await this.db.$queryRaw`SELECT 1 FROM "AuthUser" LIMIT 1`;
    return { status: 'ready' };
  }
}
