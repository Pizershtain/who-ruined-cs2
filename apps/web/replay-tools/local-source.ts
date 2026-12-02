import { createReadStream } from 'node:fs';
import { realpath, stat } from 'node:fs/promises';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { isAbsolute, join, relative, sep } from 'node:path';
import { pipeline } from 'node:stream/promises';
import { exportedAssetBytes, mapName, maxManifestBytes } from '../src/features/match-replay/scene-3d/asset.js';
import { localMapPrefix, previewManifestFile } from '../src/features/match-replay/scene-3d/catalog.js';

export function within(root: string, entry: string): boolean {
  const path = relative(root, entry);
  return !isAbsolute(path) && path !== '..' && !path.startsWith('..' + sep);
}

export async function externalDirectory(repo: string, configured: string): Promise<string> {
  if (!isAbsolute(configured)) throw new Error('Use an absolute directory outside the repository.');
  const directory = await realpath(configured);
  if (within(await realpath(repo), directory) || !(await stat(directory)).isDirectory()) {
    throw new Error('Use an existing directory outside the repository.');
  }
  return directory;
}

async function serve(root: string, request: IncomingMessage, response: ServerResponse): Promise<void> {
  const [map, file, extra] = request.url!.slice(localMapPrefix.length).split('/');
  const json = file === previewManifestFile || (!!file && /^demo-[a-f0-9]{64}\.json$/u.test(file));
  const glb = !!file && /^scene-[a-f0-9]{64}\.glb$/u.test(file);
  const fromLocalhost = /^(127\.0\.0\.1|localhost|\[::1\])(?::[0-9]+)?$/u.test(request.headers.host ?? '')
    && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(request.socket.remoteAddress ?? '')
    && request.headers['sec-fetch-site'] === 'same-origin';
  if (!fromLocalhost || (request.method !== 'GET' && request.method !== 'HEAD') || extra !== undefined
    || !mapName.safeParse(map).success || !file || (!json && !glb)) {
    response.writeHead(404).end();
    return;
  }

  const path = await realpath(join(root, map!, file));
  if (!within(root, path)) { response.writeHead(422).end(); return; }
  const info = await stat(path);
  if (!info.isFile() || info.size === 0 || info.size > (json ? maxManifestBytes : exportedAssetBytes)) {
    response.writeHead(422).end();
    return;
  }

  // Only the content-addressed scene is immutable. Manifests may be published after a miss.
  const etag = glb ? '"' + file.slice(6, -4) + '"' : undefined;
  response.setHeader('Cross-Origin-Resource-Policy', 'same-origin');
  response.setHeader('X-Content-Type-Options', 'nosniff');
  response.setHeader('Cache-Control', glb ? 'private, max-age=31536000, immutable, no-transform' : 'no-store');
  if (etag) {
    response.setHeader('ETag', etag);
    if (request.headers['if-none-match'] === etag) { response.writeHead(304).end(); return; }
  }
  response.setHeader('Content-Type', json ? 'application/json' : 'model/gltf-binary');
  response.setHeader('Content-Length', info.size);
  if (request.method === 'HEAD') { response.end(); return; }
  await pipeline(createReadStream(path), response);
}

export async function createReplayAssetServer(repo: string, configured: string): Promise<Server> {
  const root = await externalDirectory(repo, configured);
  return createServer((request, response) => {
    response.setHeader('Cache-Control', 'no-store');
    if (!request.url?.startsWith(localMapPrefix)) { response.writeHead(404).end(); return; }
    void serve(root, request, response).catch((error: unknown) => {
      const missing = error instanceof Error && 'code' in error && error.code === 'ENOENT';
      if (!response.headersSent) response.writeHead(missing ? 404 : 500).end();
      else response.destroy();
    });
  });
}
