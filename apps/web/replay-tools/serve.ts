import { fileURLToPath } from 'node:url';
import { createReplayAssetServer } from './local-source.js';

async function main(): Promise<void> {
  const cache = process.env.WRC_REPLAY_3D_CACHE;
  const port = Number(process.env.WRC_REPLAY_3D_PORT ?? '5186');
  if (!cache) throw new Error('Set WRC_REPLAY_3D_CACHE to an absolute, external prepared directory.');
  if (!Number.isInteger(port) || port < 1 || port > 65_535) throw new Error('Invalid WRC_REPLAY_3D_PORT.');
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const server = await createReplayAssetServer(repo, cache);
  server.on('error', (error: Error) => {
    console.error(error.message);
    process.exitCode = 1;
  });
  server.listen(port, '127.0.0.1', () => console.log('Replay asset source listening at http://127.0.0.1:' + port));
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
