import { faceitRoomIdSchema, steamShareLink, type ImportError } from '@who-ruined/contracts';
import type { ImportSource } from './ports.js';

export class ImportFailure extends Error {
  constructor(readonly code: ImportError) { super(code); }
}

export type DemoResource = { url: URL; source: ImportSource };
type Input = { kind: 'ROOM'; id: string } | { kind: 'SHARE' } | { kind: 'DIRECT'; resource: DemoResource };

function parse(value: string): URL {
  // Reject ambiguous authorities and path normalization before URL canonicalization.
  if (!/^https?:\/\/[a-z0-9.-]+\//iu.test(value) || /[\\#\s\p{Cc}]/u.test(value)
    || /(?:%|\/\.\.?\/)/u.test(value.split('?')[0]!)) throw new ImportFailure('INVALID_LINK');
  try { return new URL(value); } catch { throw new ImportFailure('INVALID_LINK'); }
}

// Bucket names on shared storage are tenant-controlled. Never wildcard a bucket prefix.
const storageHosts = new Set([
  'demos-europe-central-faceit-cdn.s3.eu-central-003.backblazeb2.com',
  'demos-us-east-faceit-cdn.s3.us-east-005.backblazeb2.com',
]);
const isFaceitHost = (host: string) => host === 'demos.faceit.com' || storageHosts.has(host)
  || /^demos-[a-z0-9-]+\.faceit-cdn\.net$/u.test(host);

export function demoResource(value: string, expected?: ImportSource['provider']): DemoResource {
  const url = parse(value);
  const steam = /^replay\d{1,5}\.valve\.net$/u.test(url.hostname) && /^\/730\/\d{1,24}_\d{1,20}\.dem(?:\.bz2)?$/u.test(url.pathname);
  const faceit = url.protocol === 'https:' && isFaceitHost(url.hostname)
    && /^\/(?:cs2|csgo)\/[a-zA-Z0-9_-]{1,180}\.dem(?:\.(?:gz|zst|zstd))?$/u.test(url.pathname);
  const provider = steam ? 'STEAM' : faceit ? 'FACEIT' : null;
  if (!provider || (expected && provider !== expected)) throw new ImportFailure('INVALID_LINK');
  return { url, source: { provider } };
}

export function classifyLink(value: string): Input {
  if (steamShareLink.test(value)) return { kind: 'SHARE' };
  const url = parse(value);
  if (url.protocol === 'https:' && ['www.faceit.com', 'faceit.com'].includes(url.hostname)) {
    const room = /^\/(?:[a-z]{2}(?:-[a-z]{2})?\/)?cs2\/room\/([^/]+)(?:\/(?:scoreboard|overview|stats))?\/?$/iu.exec(url.pathname);
    const id = faceitRoomIdSchema.safeParse(room?.[1]).data;
    if (!id) throw new ImportFailure('INVALID_LINK');
    return { kind: 'ROOM', id: id.toLowerCase() };
  }
  return { kind: 'DIRECT', resource: demoResource(value) };
}
