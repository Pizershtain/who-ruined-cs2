import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { createServer, request } from 'node:http';
import { resolve } from 'node:path';
import test from 'node:test';
import { setTimeout as delay } from 'node:timers/promises';

const repositoryRoot = resolve(import.meta.dirname, '../..');
const project = `wrc-gateway-test-${randomUUID().slice(0, 8)}`;

function compose(...args) {
  return execFileSync('docker', ['compose', '-p', project, '-f', 'tests/gateway/compose.yml', ...args], {
    cwd: repositoryRoot,
    encoding: 'utf8',
    stdio: ['ignore', 'pipe', 'pipe'],
  }).trim();
}

function openRequest(origin, path, options) {
  let outgoing;
  const response = new Promise((fulfill, reject) => {
    outgoing = request(origin, { ...options, path }, (incoming) => {
      const chunks = [];
      incoming.on('data', (chunk) => chunks.push(chunk));
      incoming.on('error', reject);
      incoming.on('end', () => {
        const body = Buffer.concat(chunks);
        fulfill({ status: incoming.statusCode, headers: incoming.headers, body, json: () => JSON.parse(body) });
      });
    });
    outgoing.on('error', reject);
    outgoing.setTimeout(75_000, () => outgoing.destroy(new Error('Test client timed out')));
  });
  return { outgoing, response };
}

// Only bootstrap probes may retry transport errors. Keep contract requests single-shot.
async function waitForService(send, path, service, timeoutMs = 15_000) {
  const deadline = performance.now() + timeoutMs;
  const label = `${service} via GET ${path}`;
  let last;
  let attempts = 0;
  while (performance.now() < deadline) {
    const remaining = Math.max(1, Math.ceil(deadline - performance.now()));
    attempts++;
    try {
      // Reuse the contract client's connection pool. A fresh socket can hit a different
      // Nginx worker while the original one still caches the old upstream address.
      const response = await send(path, { signal: AbortSignal.timeout(Math.min(remaining, 4000)) });
      if (response.status === 200) {
        const body = response.json();
        if (service === 'nginx') assert.deepEqual(body, { status: 'ok' }, label);
        else assert.equal(body.service, service, label);
        return response;
      }
      assert.ok([502, 503, 504].includes(response.status), `${label} returned HTTP ${response.status}`);
      last = `HTTP ${response.status}`;
    } catch (error) {
      if (!['ECONNREFUSED', 'ECONNRESET', 'ETIMEDOUT', 'ABORT_ERR'].includes(error.code)) throw error;
      last = `${error.code} ${error.message}`;
    }
    await delay(Math.min(250, Math.max(0, deadline - performance.now())));
  }
  assert.fail(`${label} not ready after ${timeoutMs} ms (${attempts} attempts), last result: ${last}`);
}

async function until(check, expected) {
  for (let attempt = 0; attempt < 60; attempt++) {
    const response = await check();
    if (expected(response)) return response;
    await delay(250);
  }
  assert.fail('Gateway condition was not observed within 15 seconds');
}

function assertError(response, status, code) {
  assert.equal(response.status, status);
  const body = response.json();
  assert.equal(body.error.code, code);
  assert.ok(body.requestId);
  assert.equal(response.headers['x-request-id'], body.requestId);
}

function client(origin) {
  return (path, options, body) => {
    const { outgoing, response } = openRequest(origin, path, options);
    outgoing.end(body);
    return response;
  };
}

test('readiness survives a socket reset and a temporary upstream outage', async (t) => {
  let attempts = 0;
  const server = createServer((req, res) => {
    attempts++;
    if (attempts === 1) return req.socket.destroy();
    if (attempts === 2) return res.writeHead(503).end();
    res.end(JSON.stringify({ service: 'core' }));
  });
  await new Promise((resolve, reject) => server.once('error', reject).listen(0, '127.0.0.1', resolve));
  t.after(() => server.close());
  await waitForService(client(`http://127.0.0.1:${server.address().port}`), '/api/v1/health', 'core');
  assert.equal(attempts, 3);
});

test('readiness rejects misrouting and reports a persistent failure with the path', async () => {
  const wrong = async () => ({ status: 200, json: () => ({ service: 'web' }) });
  await assert.rejects(waitForService(wrong, '/api/v1/health', 'core'), /core via GET/);
  await assert.rejects(waitForService(async () => ({ status: 404 }), '/', 'web'), /HTTP 404/);
  const reset = async () => { throw Object.assign(new Error('socket hang up'), { code: 'ECONNRESET' }); };
  await assert.rejects(waitForService(reset, '/healthz', 'nginx', 50), /nginx via GET \/healthz.*ECONNRESET/);
});

test('Nginx Gateway preserves public HTTP and isolates independent upstreams', async (t) => {
  // Node 22 may still report a passing parent in after() when only a child failed.
  let subtestFailed = false;
  t.afterEach((child) => { if (!child.passed) subtestFailed = true; });
  t.after(() => {
    if (!t.passed || subtestFailed) {
      for (const args of [['ps', '--all'], ['logs', '--no-color', '--timestamps', '--tail', '200']]) {
        try {
          console.error(`[${project}] compose ${args[0]}\n${compose(...args)}`);
        } catch (error) {
          console.error(`[${project}] ${args[0]} failed`, error.stderr || error.message);
        }
      }
    }
    compose('down');
  });
  compose('up', '--build', '-d', 'gateway', 'web', 'api');
  const origin = `http://${compose('port', 'gateway', '8080')}`;
  const send = client(origin);
  const profile = '/api/v1/players/76561198000000000/profile';
  await waitForService(send, '/healthz', 'nginx');
  await waitForService(send, '/api/v1/health', 'core');
  await waitForService(send, '/', 'web');

  await t.test('Anti-Cheat stays optional and has a single public GET route', async () => {
    const path = '/api/v1/matches/demo%3Afixture/ban-status';
    assertError(await send(path), 503, 'UPSTREAM_UNAVAILABLE');
    assert.equal((await send('/api/v1/matches/demo')).json().service, 'core');
    compose('up', '-d', 'anti-cheat');
    await waitForService(send, path, 'anti-cheat');
    for (const host of ['localhost:5173', '192.0.2.10:5173']) {
      const result = await send(path, { headers: { Host: host, Origin: 'http://' + host } });
      assert.equal(result.status, 200);
      assert.equal(result.json().service, 'anti-cheat');
      assert.equal(result.json().target, '/api/v1/matches/demo:fixture/ban-status');
    }
    assertError(await send(path, { method: 'POST' }), 404, 'NOT_FOUND');
    assertError(await send('/api/v1/anti-cheat/healthz'), 404, 'NOT_FOUND');
    compose('stop', 'anti-cheat');
    assertError(await send(path), 503, 'UPSTREAM_UNAVAILABLE');
    assert.equal((await send('/api/v1/matches/demo')).json().service, 'core');
  });

  await t.test('Core/Web work without Profiles, with a typed outage and subsequent recovery', async () => {
    assertError(await send(profile), 503, 'UPSTREAM_UNAVAILABLE');
    compose('up', '-d', 'profiles');
    let body = (await waitForService(send, profile, 'profiles')).json();
    assert.equal(body.service, 'profiles');
    body = (await send(`${profile}/matches?limit=2&cursor=a%3Db`)).json();
    assert.equal(body.target, `${profile}/matches?limit=2&cursor=a%3Db`);
    assert.equal((await send('/matches/demo/players/example')).json().service, 'web');
  });

  await t.test('Auth routes are explicit, preserve Origin and cookies, and fail independently', async () => {
    assertError(await send('/api/v1/auth/me'), 503, 'AUTH_UNAVAILABLE');
    assert.equal((await send('/api/v1/health')).status, 200);
    assert.equal((await send(profile)).status, 200);
    compose('up', '-d', 'auth');
    await waitForService(send, '/api/v1/auth/me', 'auth');
    const headers = { Origin: origin, Cookie: 'fixture_auth=synthetic', 'X-Real-IP': '192.0.2.42' };
    for (const route of ['login', 'register', 'refresh', 'logout']) {
      const result = await send(`/api/v1/auth/${route}?echoHeaders`, { method: 'POST', headers });
      assert.equal(result.status, 200);
      assert.equal(result.json().headers.origin, origin);
      assert.equal(result.json().headers.cookie, headers.Cookie);
      assert.notEqual(result.json().headers.realIp, headers['X-Real-IP']);
      assert.deepEqual(result.headers['set-cookie'], ['fixture_auth=synthetic; HttpOnly; SameSite=Strict; Path=/']);
    }
    const core = await send('/api/v1/matches?echoHeaders', { headers });
    assert.equal(core.json().headers.cookie, null);
    for (const path of ['health', 'ready', 'register', 'dev-user', 'login']) assertError(await send('/api/v1/auth/' + path), 404, 'NOT_FOUND');
    assertError(await send('/api/v1/auth/refresh', { method: 'POST', headers: { 'Content-Length': 4097 } }), 413, 'SIZE_LIMIT');
    assertError(await send('/api/v1/auth/register', { method: 'POST', headers: { 'Content-Length': 4097 } }), 413, 'SIZE_LIMIT');
    for (const method of ['GET', 'PUT', 'DELETE']) {
      const link = await send('/api/v1/auth/player-link?echoHeaders', { method, headers: { Origin: origin } });
      assert.equal(link.status, 200);
      assert.equal(link.json().method, method);
      assert.equal(link.json().headers.origin, origin);
    }
    for (const method of ['POST', 'PATCH', 'OPTIONS']) {
      assertError(await send('/api/v1/auth/player-link', { method }), 404, 'NOT_FOUND');
    }
    for (const [method, suffix] of [
      ['POST', 'start'], ['POST', 'finish'], ['GET', 'callback?state=synthetic&openid.mode=cancel'],
    ]) {
      const path = '/api/v1/auth/steam/' + suffix;
      const result = await send(path, { method, headers });
      assert.equal(result.status, 200);
      assert.equal(result.json().target, path);
    }
    assertError(await send('/api/v1/auth/steam/callback', { method: 'POST' }), 404, 'NOT_FOUND');
    assertError(await send('/api/v1/auth/steam/start'), 404, 'NOT_FOUND');
  });

  await t.test('password change and recovery reach Auth with the correct body limits', async () => {
    const headers = {
      Origin: origin, Cookie: 'fixture_auth=synthetic', Authorization: 'Bearer synthetic',
      'Content-Type': 'application/json',
    };
    for (const [suffix, limit] of [['change', 20480], ['recovery/start', 4096], ['reset', 20480]]) {
      const path = '/api/v1/auth/password/' + suffix;
      const target = path + '?echoHeaders&echoBody';
      const payload = '{}'.padEnd(limit);
      const result = await send(target, { method: 'POST', headers }, payload);
      assert.equal(result.status, 200, path);
      const body = result.json();
      assert.equal(body.service, 'auth');
      assert.equal(body.method, 'POST');
      assert.equal(body.target, target);
      assert.equal(body.payload, payload);
      assert.equal(body.contentType, headers['Content-Type']);
      assert.equal(body.authorization, headers.Authorization);
      assert.equal(body.headers.origin, origin);
      assert.equal(body.headers.cookie, headers.Cookie);
      assert.deepEqual(result.headers['set-cookie'], ['fixture_auth=synthetic; HttpOnly; SameSite=Strict; Path=/']);
      assertError(await send(path, { method: 'POST', headers: { 'Content-Length': limit + 1 } }), 413, 'SIZE_LIMIT');
      for (const method of ['GET', 'PUT', 'DELETE', 'OPTIONS']) {
        assertError(await send(path, { method }), 404, 'NOT_FOUND');
      }
    }
    assertError(await send('/api/v1/auth/password/recovery', { method: 'POST' }), 404, 'NOT_FOUND');
  });

  await t.test('demo import creation and progress are limited to public Core routes', async () => {
    const path = '/api/v1/demo-imports';
    const progress = path + '/b6bea7e7-4321-4f13-8c77-a7924e38b0a1';
    const payload = JSON.stringify({ links: ['https://example.invalid/demo?x=1&y=2'] });
    const headers = { 'Content-Type': 'application/json', Cookie: 'fixture_auth=synthetic' };
    const target = path + '?echoHeaders&echoBody';
    const created = await send(target, { method: 'POST', headers }, payload);
    assert.equal(created.status, 200);
    const body = created.json();
    assert.equal(body.service, 'core');
    assert.equal(body.method, 'POST');
    assert.equal(body.target, target);
    assert.equal(body.headers.cookie, null);
    assert.equal(body.contentType, headers['Content-Type']);
    assert.equal(body.payload, payload);
    for (const [method, target] of [['GET', progress], ['OPTIONS', path], ['OPTIONS', progress]]) {
      const result = await send(target, { method });
      assert.equal(result.status, 200);
      assert.deepEqual(result.json(), { service: 'core', target, method });
    }
    for (const [method, target] of [
      ['GET', path], ['POST', progress], ['DELETE', progress], ['PUT', path],
      ['GET', path + '/invalid'], ['GET', progress + '/private'],
    ]) assertError(await send(target, { method }), 404, 'NOT_FOUND');
  });

  await t.test('allowed routes preserve method, query, encoded IDs, typed errors and bytes', async () => {
    for (const [method, path] of [
      ['GET', '/api/v1/matches?cursor=next'],
      ['GET', '/api/v1/jobs/job-1'],
      ['GET', '/api/v1/matches/match-1/replay/rounds/round%3A1?version=2'],
      ['GET', '/api/v1/matches/match-1/players/player:1/report'],
      ['POST', '/api/v1/matches/match-1/rescore'],
      ['DELETE', '/api/v1/matches/match-1'],
      ['OPTIONS', '/api/v1/matches/match-1/rescore'],
    ]) {
      const { status, json } = await send(path, { method });
      assert.equal(status, 200, `${method} ${path}`);
      assert.deepEqual(json(), { service: 'core', target: path.replace('%3A', ':'), method });
    }
    assert.equal((await send(profile, { method: 'HEAD' })).body.length, 0);
    assertError(await send('/api/v1/matches?typed'), 422, 'FIXTURE_ERROR');
    assertError(await send('/api/v1/matches?typed=unavailable'), 503, 'FIXTURE_ERROR');
    assert.deepEqual((await send('/api/v1/matches/match-1/replay?bytes')).body, Buffer.from([0x00, 0x29, 0xfe, 0xff]));
  });

  await t.test('API dispatch is fail closed for private, ambiguous, unknown and wrong-method paths', async () => {
    for (const path of [
      '/api/v1/internal/match-publications',
      '/api/v1/internal/match-publications/example',
      '/api/v1/unknown',
      '/api/v1/matches/one/unknown',
      '/api/v1//matches',
      '/api/v1/%69nternal/match-publications',
      '/api/v1/internal%2Fmatch-publications',
      '/api/v1/matches/../internal/match-publications',
      '/api/v1/matches/%2e%2e/internal/match-publications',
      '/api/v1/matches/../../../',
      '/API/v1/internal/match-publications',
      '/api/docs',
    ]) {
      const reply = await send(path, { headers: { Authorization: 'Bearer synthetic' } });
      assert.ok([400, 404].includes(reply.status), path);
      assert.equal(reply.headers['content-type'], 'application/json', path);
    }
    assertError(await send(profile, { method: 'POST' }), 404, 'NOT_FOUND');
  });

  await t.test('forwarded headers are generated by Gateway and cross-origin is preserved', async () => {
    const path = '/api/v1/matches?echoHeaders';
    const upstream = await send(path, { headers: {
      Origin: origin,
      Forwarded: 'for=synthetic',
      'X-Forwarded-For': 'synthetic',
      'X-Real-IP': 'synthetic',
      'X-Request-ID': 'synthetic',
    } });
    const { headers } = upstream.json();
    assert.equal(headers.origin, null);
    assert.equal(headers.forwarded, null);
    assert.notEqual(headers.forwardedFor, 'synthetic');
    assert.equal(headers.forwardedFor, headers.realIp);
    assert.equal(headers.requestId, upstream.headers['x-request-id']);
    assert.equal((await send(path, { headers: { Origin: 'https://other.example' } })).json().headers.origin, 'https://other.example');
  });

  await t.test('streams large incomplete uploads, cancels on disconnect and rejects oversized bodies', async () => {
    const path = '/api/v1/matches';
    const readProgress = () => send('/api/v1/health?uploadStatus');
    const size = 8 * 1024 * 1024;
    const partial = openRequest(origin, path, { method: 'POST', headers: { 'Content-Length': size } });
    partial.outgoing.write(Buffer.alloc(1024));
    await until(readProgress, (response) => response.json().startedUploads === 1);
    partial.outgoing.end(Buffer.alloc(size - 1024));
    const accepted = await partial.response;
    assert.equal(accepted.status, 202);
    assert.equal(accepted.json().receivedBytes, size);

    const cancelled = openRequest(origin, path, { method: 'POST' });
    cancelled.outgoing.write(Buffer.alloc(1024));
    const rejected = assert.rejects(cancelled.response);
    await until(readProgress, (response) => response.json().startedUploads === 2);
    cancelled.outgoing.destroy();
    await rejected;
    await until(readProgress, (response) => response.json().abortedUploads === 1);

    assertError(await send(path, { method: 'POST', headers: { 'Content-Length': 2050 * 1024 * 1024 } }), 413, 'SIZE_LIMIT');
    assert.equal((await readProgress()).json().startedUploads, 2);
  });

  await t.test('Core outage leaves Profiles and Gateway live, and Core recovers', async () => {
    compose('stop', 'api');
    assertError(await send('/api/v1/matches'), 503, 'UPSTREAM_UNAVAILABLE');
    assert.equal((await send(profile)).status, 200);
    assert.equal((await send('/healthz')).status, 200);
    compose('up', '-d', 'api');
    await waitForService(send, '/api/v1/health', 'core');
  });

  await t.test('Gateway returns a typed 504 when the upstream is silent past the read timeout', async () => {
    assertError(await send('/api/v1/health?stall'), 504, 'UPSTREAM_TIMEOUT');
  });
});
