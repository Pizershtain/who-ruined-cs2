import 'reflect-metadata';
import { generateKeyPairSync, randomUUID } from 'node:crypto';
import { NestFactory } from '@nestjs/core';
import { describe, expect, it, vi } from 'vitest';
import { PrismaClient } from '../generated/client/index.js';
import { AuthController, AuthExceptions, authHttpConfig } from '../src/http.js';
import { readAuthConfig } from '../src/runtime.js';
import { AuthService, type Issued } from '../src/service.js';
import { newRefreshToken } from '../src/tokens.js';

const config = readAuthConfig({
  AUTH_MODE: 'local-dev', AUTH_ORIGIN: 'http://127.0.0.1:5173',
  AUTH_DATABASE_URL: 'postgresql://fixture@localhost/fixture', AUTH_SIGNING_KEY_FILE: 'fixture.pem',
});
const username = 'test-user';

describe('Auth password policy', () => {
  it('rejects short passwords even at the service boundary before storage', async () => {
    const keys = generateKeyPairSync('ec', { namedCurve: 'prime256v1' });
    const service = await AuthService.create({} as PrismaClient, config, keys);
    await expect(service.register({ username, password: '1234567' }, '127.0.0.1'))
      .rejects.toMatchObject({ code: 'INVALID_REQUEST' });
  });

  it('validates both password creation routes over HTTP without gating login or Steam signup', async () => {
    const issued: Issued = {
      body: { accessToken: 'fixture', tokenType: 'Bearer', expiresIn: 720,
        user: { id: randomUUID(), username, displayName: 'Fixture' } },
      refreshToken: newRefreshToken(), cookieUntil: new Date(Date.now() + 60_000),
    };
    const auth = {
      changePassword: vi.fn(), resetPassword: vi.fn(),
      startPasswordRecovery: vi.fn().mockResolvedValue({ key: 'proof', url: 'https://steamcommunity.com/openid/login?fixture' }),
      register: vi.fn().mockResolvedValue(issued), changeLogin: vi.fn().mockResolvedValue(issued),
      authenticateWithPassword: vi.fn().mockResolvedValue(issued), finishSteam: vi.fn().mockResolvedValue(issued),
    };
    const httpConfig = { ...config, origin: new URL(config.origin) };
    const app = await NestFactory.create({
      module: class PasswordTestModule {}, controllers: [AuthController],
      providers: [{ provide: AuthService, useValue: auth }, { provide: PrismaClient, useValue: {} },
        { provide: authHttpConfig, useValue: httpConfig }],
    }, { logger: false, abortOnError: false });
    try {
      app.setGlobalPrefix('api/v1');
      app.useGlobalFilters(new AuthExceptions());
      await app.listen(0, '127.0.0.1');
      const origin = await app.getUrl();
      httpConfig.origin.port = new URL(origin).port;
      const post = (path: string, data: object) => fetch(origin + '/api/v1/auth/' + path, {
        method: 'POST', body: JSON.stringify(data),
        headers: { origin, 'content-type': 'application/json', authorization: 'Bearer fixture',
          cookie: 'wrc_steam_dev=fixture; wrc_refresh_dev=' + issued.refreshToken },
      });
      for (const [path, status, handler] of [['register', 201, auth.register], ['password', 200, auth.changeLogin]] as const) {
        for (const size of [7, 1025]) {
          const response = await post(path, { username, password: 'a'.repeat(size) });
          expect(response.status).toBe(400);
          expect(await response.json()).toMatchObject({ error: { code: 'INVALID_REQUEST' } });
        }
        expect(handler).not.toHaveBeenCalled();
        for (const size of [8, 11, 12, 1024]) {
          const response = await post(path, { username, password: 'a'.repeat(size) });
          expect(response.status).toBe(status);
          expect(await response.json()).toEqual(issued.body);
        }
        expect(handler).toHaveBeenCalledTimes(4);
      }
      expect((await post('login', { username, password: 'fixture' })).status).toBe(200);
      expect((await post('steam/finish', { state: 's'.repeat(43), claim: false, create: true })).status).toBe(200);
      expect(auth.authenticateWithPassword).toHaveBeenCalledOnce();
      expect(auth.finishSteam).toHaveBeenCalledOnce();

      const change = { currentPassword: 'fixture', newPassword: 'new-pass', confirmation: 'new-pass' };
      const reset = { state: 'x'.repeat(43), newPassword: change.newPassword, confirmation: change.confirmation };
      const start = await post('password/recovery/start', {});
      expect(start.status).toBe(200);
      expect(start.headers.get('set-cookie')).toContain('HttpOnly');
      expect(await start.json()).toEqual({ url: 'https://steamcommunity.com/openid/login?fixture' });
      expect((await post('password/recovery/start', { username })).status).toBe(400);
      for (const [path, body] of [['password/change', change], ['password/reset', reset]] as const) {
        expect((await post(path, { ...body, confirmation: 'different' })).status).toBe(400);
        expect((await post(path, { ...body, newPassword: '1234567', confirmation: '1234567' })).status).toBe(400);
        expect((await post(path, { ...body, userId: randomUUID() })).status).toBe(400);
        const missingProof = await fetch(origin + '/api/v1/auth/' + path, {
          method: 'POST', headers: { origin, 'content-type': 'application/json' }, body: JSON.stringify(body),
        });
        expect(missingProof.status).toBe(path === 'password/change' ? 401 : 400);
        const response = await post(path, body);
        expect(response.status).toBe(204);
        expect(response.headers.get('set-cookie')).toContain('wrc_refresh_dev=;');
      }
      expect(auth.changePassword).toHaveBeenCalledOnce();
      expect(auth.resetPassword).toHaveBeenCalledOnce();
    } finally {
      await app.close();
    }
  });
});
