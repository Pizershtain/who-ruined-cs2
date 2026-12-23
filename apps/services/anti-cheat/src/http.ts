import { randomUUID } from 'node:crypto';
import { createServer, type Server, type ServerResponse } from 'node:http';
import { faceitRoomIdSchema, faceitIdSchema, type PublicApiErrorCode, type PublicApiErrorEnvelope } from '@who-ruined/contracts';
import { BanStatusRequestError } from './match-roster.js';
import type { BanStatusService } from './service.js';

const route = /^\/api\/v1\/matches\/([A-Za-z0-9](?:[A-Za-z0-9:_-]|%3[aA]){0,159})\/ban-status\/?$/u;

function send(response: ServerResponse, status: number, body: unknown): void {
  response.statusCode = status;
  response.end(JSON.stringify(body));
}

export function createBanStatusServer(service: BanStatusService): Server {
  return createServer({ headersTimeout: 5000, requestTimeout: 5000, keepAliveTimeout: 5000 }, async (request, response) => {
    const requestId = randomUUID();
    response.setHeader('content-type', 'application/json; charset=utf-8');
    response.setHeader('cache-control', 'no-store');
    response.setHeader('x-request-id', requestId);
    const error = (status: number, code: PublicApiErrorCode, message: string): void =>
      send(response, status, { requestId, error: { code, message } } satisfies PublicApiErrorEnvelope);
    const target = request.url ?? '';
    const queryStart = target.indexOf('?');
    const path = queryStart === -1 ? target : target.slice(0, queryStart);
    if (path === '/healthz' && queryStart === -1 && request.method === 'GET') {
      send(response, 200, { status: 'ok' });
      return;
    }

    // Private service route. Gateway never forwards this prefix.
    const room = /^\/internal\/v1\/faceit-matches\/([^/]+)$/u.exec(target);
    if (room && request.method === 'GET') {
      const id = faceitRoomIdSchema.safeParse(room[1]);
      if (!id.success) return error(422, 'INVALID_REQUEST', 'Invalid match ID.');
      try { send(response, 200, await service.rooms.get(id.data)); }
      catch { error(503, 'INTERNAL_ERROR', 'Match unavailable.'); }
      return;
    }
    const profile = /^\/internal\/v1\/faceit\/([^/]+)$/u.exec(target);
    if (profile && request.method === 'GET') {
      const id = faceitIdSchema.safeParse(profile[1]);
      if (!id.success) return error(422, 'INVALID_REQUEST', 'Invalid player ID.');
      try { send(response, 200, await service.faceitProfile(id.data)); }
      catch { error(500, 'INTERNAL_ERROR', 'Profile unavailable.'); }
      return;
    }
    const matchId = path.match(route)?.[1];
    if (!matchId || request.method !== 'GET') {
      error(404, 'MATCH_NOT_FOUND', 'Route not found.');
      return;
    }
    if (queryStart !== -1 || Number(request.headers['content-length'] ?? 0) > 0 || request.headers['transfer-encoding']) {
      error(422, 'INVALID_REQUEST', 'Ban checks accept only a match ID in the path.');
      return;
    }

    try { send(response, 200, await service.forMatch(decodeURIComponent(matchId))); }
    catch (failure) {
      if (failure instanceof BanStatusRequestError) error(failure.status, failure.code, failure.message);
      else error(500, 'INTERNAL_ERROR', 'Ban status could not be read.');
    }
  });
}
