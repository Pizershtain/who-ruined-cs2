import { defineConfig, type Connect, type Plugin, type ProxyOptions } from 'vite';
import react from '@vitejs/plugin-react';
import { readdirSync, readFileSync } from 'node:fs';
import { localMapPrefix } from './src/features/match-replay/scene-3d/catalog.js';

// Keep historical radar revisions available for replays. Only the active one dresses new reports.
const catalogue: { revision: string } = JSON.parse(readFileSync(new URL('../../scripts/radar-catalog.json', import.meta.url), 'utf8'));
const manifest: { maps: Record<string, { calibration: { imageUrl: string } }> } = JSON.parse(
  readFileSync(new URL(`./public/maps/${catalogue.revision}/manifest.json`, import.meta.url), 'utf8'),
);
const covers = Object.fromEntries(Object.entries(manifest.maps).map(([name, entry]) => [name, entry.calibration.imageUrl]));

// Only ship paths to checked-in artwork. Demo map names never become request URLs.
const artworkRoot = new URL('./public/who-ruined/maps/', import.meta.url);
const artwork = Object.fromEntries(readdirSync(artworkRoot).filter(map => /^[a-z0-9_]+$/.test(map)).map(map => {
  const files = readdirSync(new URL(map + '/', artworkRoot));
  const url = (file: string) => '/who-ruined/maps/' + map + '/' + file;
  const asset = (name: string) => files.includes(name) ? url(name) : undefined;
  const angles = files.filter(file => /^background(?:-\d{2})?\.(webp|png)$|^background-\d{2}\.jpg$/.test(file));
  return [map, {
    icon: asset('icon.png'), background: asset('background.jpg'), thumbnail: asset('cover.jpg'),
    cover: asset('cover.webp'), angles: angles.sort().map(url),
  }];
}));

function apiProxy(): ProxyOptions {
  return {
    target: process.env.API_URL ?? 'http://127.0.0.1:5173',
    changeOrigin: true,
    configure(proxy) {
      proxy.on('proxyReq', (request, incoming) => {
        // Vite is the browser's origin in development. Preserve any other
        // Origin for the upstream to validate.
        if (incoming.headers.origin === `http://${incoming.headers.host}`) request.removeHeader('origin');
      });
    },
  };
}

const replaySource = process.env.WRC_REPLAY_3D_SOURCE;
if (replaySource && !/^http:\/\/127\.0\.0\.1:[0-9]{1,5}$/u.test(replaySource)) {
  throw new Error('WRC_REPLAY_3D_SOURCE must be a loopback HTTP origin with an explicit port.');
}
const publicRadarRevisions = readdirSync(new URL('./public/maps/', import.meta.url)).filter(name => /^[a-f0-9]{40}$/.test(name));
const privateRadarRoute = '^/maps/(?!(?:' + publicRadarRevisions.join('|') + ')/)([a-f0-9]{40})/([a-z0-9_]+)\\.png$';
const proxy = {
  '/api': apiProxy(),
  ...(replaySource ? {
    [localMapPrefix]: { target: replaySource, changeOrigin: true },
    [privateRadarRoute]: { target: replaySource, changeOrigin: true,
      rewrite: (path: string) => path.replace(new RegExp(privateRadarRoute), localMapPrefix + '$2/radar-$1.png') },
  } : {}),
};

const noReplaySource: Connect.NextHandleFunction = (request, response, next) => {
  if (replaySource || !request.url?.startsWith(localMapPrefix)) { next(); return; }
  response.writeHead(404, { 'Cache-Control': 'no-store' }).end();
};

const replayRoute: Plugin = {
  name: 'replay-asset-route',
  configureServer(server) { server.middlewares.use(noReplaySource); },
  configurePreviewServer(server) { server.middlewares.use(noReplaySource); },
};

export default defineConfig({
  plugins: [react(), replayRoute],
  optimizeDeps: { include: ['three/addons/utils/SkeletonUtils.js', 'three-mesh-bvh'] },
  define: { __MATCH_MAP_COVERS__: JSON.stringify(covers), __MAP_ARTWORK__: JSON.stringify(artwork) },
  server: { port: 5174, strictPort: true, proxy },
  preview: { host: '0.0.0.0', port: 5174, strictPort: true, proxy }
});
