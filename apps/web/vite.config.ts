import { defineConfig, type Connect, type Plugin, type ProxyOptions } from 'vite';
import ts from 'typescript';
import type { MatchData, playerProfileSchema, playerProfileHistorySchema } from '@who-ruined/contracts';
import type { z } from 'zod';
import { displayMapName } from './src/shared/map-art.js';
import { supportedLanguages } from './src/shared/i18n/locale-catalog.js';
import material from './src/shared/ui/share-material.js';
import preview from './src/shared/ui/share-preview.js';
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

function previewCatalog() {
  const maps = Object.fromEntries(Object.entries(artwork).map(([key, art]) => [
    key, { name: displayMapName(key), image: art.thumbnail ?? art.background ?? art.cover },
  ]));
  const languages = Object.fromEntries(supportedLanguages.map(locale => {
    const read = (ns: string) => JSON.parse(readFileSync(new URL('./src/shared/i18n/locales/' + locale + '/' + ns + '.json', import.meta.url), 'utf8'));
    const player = read('player');
    const match = read('match');
    const entries = [...Object.values(material.keys), ...preview.labels].map(key => {
      const value = (key === 'active-rating' ? player : match)[key] ?? player[key];
      if (!value) throw new Error('Missing share label ' + locale + '/' + key);
      return [key, value];
    });
    return [locale, Object.fromEntries(entries)];
  }));
  return { maps, languages };
}

function sharePreviews(): Plugin {
  const catalog = previewCatalog();
  const handler = (index: () => Promise<string>): Connect.NextHandleFunction => async (request, response, next) => {
    if (request.method !== 'GET' || !request.url?.includes('share=')) return next();
    try {
      const url = new URL(request.url, 'http://localhost');
      const lang = url.searchParams.get('hl') ?? 'en';
      const target = material.target(decodeURIComponent(url.pathname), url.searchParams.get('share') ?? '', Object.fromEntries(url.searchParams), lang);
      if (!target) return next();
      const read = async <T,>(path: string): Promise<T> => {
        const result = await fetch(new URL(path, process.env.API_URL ?? 'http://127.0.0.1:5173'), {
          redirect: 'error', signal: AbortSignal.timeout(3000),
        });
        if (!result.ok || !result.body) throw new Error('Public preview unavailable');
        const parts: Buffer[] = [];
        let size = 0;
        for await (const chunk of result.body) {
          size += chunk.length;
          if (size > 8 * 1024 * 1024) throw new Error('Preview response too large');
          parts.push(Buffer.from(chunk));
        }
        return JSON.parse(Buffer.concat(parts).toString('utf8'));
      };
      const [shell, data, history] = await Promise.all([
        index(), read<MatchData | z.infer<typeof playerProfileSchema>>(target.api),
        target.history ? read<z.infer<typeof playerProfileHistorySchema>>(target.history).catch(() => undefined) : undefined,
      ]);
      const html = preview.render(shell, 'http://' + request.headers.host, target, lang, catalog, data, history);
      response.writeHead(200, { 'Content-Type': 'text/html; charset=utf-8', 'Cache-Control': 'no-store' }).end(html);
    } catch { next(); }
  };
  return {
    name: 'public-share-previews',
    configureServer(server) {
      server.middlewares.use(handler(() => server.transformIndexHtml('/index.html', readFileSync('index.html', 'utf8'))));
    },
    configurePreviewServer(server) {
      server.middlewares.use(handler(async () => readFileSync(server.config.build.outDir + '/index.html', 'utf8')));
    },
    generateBundle() {
      // The Web container loads these two small, dependency-free modules with nginx njs.
      for (const name of ['share-material', 'share-preview']) {
        const input = readFileSync(new URL('./src/shared/ui/' + name + '.ts', import.meta.url), 'utf8');
        const { outputText } = ts.transpileModule(input, { compilerOptions: { target: ts.ScriptTarget.ES5, module: ts.ModuleKind.ES2015 } });
        this.emitFile({ type: 'asset', fileName: '_share/' + name + '.js', source: outputText });
      }
      this.emitFile({ type: 'asset', fileName: '_share/catalog.json', source: JSON.stringify(catalog) });
    },
  };
}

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
  plugins: [react(), replayRoute, sharePreviews()],
  optimizeDeps: { include: ['three/addons/utils/SkeletonUtils.js', 'three-mesh-bvh'] },
  define: { __MATCH_MAP_COVERS__: JSON.stringify(covers), __MAP_ARTWORK__: JSON.stringify(artwork) },
  server: { port: 5174, strictPort: true, proxy },
  preview: { host: '0.0.0.0', port: 5174, strictPort: true, proxy }
});
