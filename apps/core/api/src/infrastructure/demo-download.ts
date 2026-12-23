import { lookup } from 'node:dns/promises';
import { get as httpGet, type IncomingMessage } from 'node:http';
import { get as httpsGet } from 'node:https';
import { BlockList, isIP } from 'node:net';
import { demoResource, ImportFailure, type DemoResource } from '../application/import-source.js';

const blocked = new BlockList();
for (const [prefix, bits] of [
  ['0.0.0.0', 8], ['10.0.0.0', 8], ['100.64.0.0', 10], ['127.0.0.0', 8], ['169.254.0.0', 16],
  ['172.16.0.0', 12], ['192.0.0.0', 24], ['192.0.2.0', 24], ['192.88.99.0', 24], ['192.168.0.0', 16],
  ['198.18.0.0', 15], ['198.51.100.0', 24], ['203.0.113.0', 24], ['224.0.0.0', 3],
] as const) blocked.addSubnet(prefix, bits);
const globalV6 = new BlockList();
globalV6.addSubnet('2000::', 3, 'ipv6');
for (const [prefix, bits] of [['2001::', 23], ['2001:db8::', 32], ['2002::', 16], ['3fff::', 20]] as const) {
  blocked.addSubnet(prefix, bits, 'ipv6');
}

type Address = { address: string; family: number };
type Resolve = (host: string) => Promise<Address[]>;
const resolve: Resolve = host => lookup(host, { all: true, verbatim: false });

function isPublic({ address, family }: Address) {
  if (isIP(address) !== family || address.includes('%')) return false;
  if (family === 4) return !blocked.check(address);
  return family === 6 && globalV6.check(address, 'ipv6') && !blocked.check(address, 'ipv6');
}

// Keep the original Host and TLS name. Pin the socket to an already validated answer.
function connect(url: URL, ip: Address, signal: AbortSignal): Promise<IncomingMessage> {
  const get = url.protocol === 'https:' ? httpsGet : httpGet;
  return new Promise((accept, reject) => {
    const req = get(url, {
      signal, agent: false, family: ip.family,
      lookup: (_name, _options, done) => done(null, ip.address, ip.family),
      headers: { 'Accept-Encoding': 'identity' },
    }, accept);
    req.once('error', reject);
  });
}

function expired(url: URL) {
  const params = url.searchParams;
  const stamp = params.get('X-Amz-Date')?.match(/^(\d{4})(\d\d)(\d\d)T(\d\d)(\d\d)(\d\d)Z$/u);
  const ttl = params.get('X-Amz-Expires');
  if (stamp && ttl && /^\d+$/u.test(ttl)) {
    const [, y, m, d, h, min, s] = stamp.map(Number);
    return Date.UTC(y!, m! - 1, d!, h!, min!, s!) + Number(ttl) * 1000 <= Date.now();
  }
  const until = params.get('Expires');
  return !!until && /^\d{10}$/u.test(until) && Number(until) * 1000 <= Date.now();
}

export async function download(resource: DemoResource, signal: AbortSignal, max: number,
  dns = resolve, open = connect): Promise<IncomingMessage> {
  let { url } = demoResource(resource.url.href, resource.source.provider);
  for (let redirects = 0; redirects <= 3; redirects++) {
    if (expired(url)) throw new ImportFailure('EXPIRED');
    signal.throwIfAborted();
    const answers = await new Promise<Address[]>((accept, reject) => {
      const stop = () => reject(new ImportFailure('TRANSFER_FAILED'));
      signal.addEventListener('abort', stop, { once: true });
      void dns(url.hostname).then(accept, reject).finally(() => signal.removeEventListener('abort', stop));
    });
    if (!answers.length || !answers.every(isPublic)) throw new ImportFailure('INVALID_LINK');
    const response = await open(url, answers[0]!, signal);
    const status = response.statusCode;
    if (status === 200) {
      const length = response.headers['content-length'];
      if (length && Number(length) > max) {
        response.destroy();
        throw new ImportFailure('SIZE_LIMIT');
      }
      return response;
    }
    response.destroy();
    if (status && [301, 302, 303, 307, 308].includes(status) && response.headers.location) {
      const next = new URL(response.headers.location, url);
      if (url.protocol === 'https:' && next.protocol !== 'https:') throw new ImportFailure('INVALID_LINK');
      url = demoResource(next.href, resource.source.provider).url;
      continue;
    }
    if (status === 410) throw new ImportFailure('EXPIRED');
    if (status === 404) throw new ImportFailure('NOT_AVAILABLE');
    if (status === 429) throw new ImportFailure('RATE_LIMITED');
    if (status === 401 || status === 403) throw new ImportFailure('ACCESS_DENIED');
    throw new ImportFailure('PROVIDER_UNAVAILABLE');
  }
  throw new ImportFailure('INVALID_LINK');
}
