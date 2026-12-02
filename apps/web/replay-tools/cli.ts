import { readdir, realpath } from 'node:fs/promises';
import { join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { parseArgs } from 'node:util';
import { mapName } from '../src/features/match-replay/scene-3d/asset.js';
import { externalDirectory, within } from './local-source.js';
import { prepareMap } from './prepare.js';

async function main(): Promise<void> {
  const { values } = parseArgs({
    args: process.argv.slice(2),
    options: {
      game: { type: 'string' },
      input: { type: 'string' },
      exports: { type: 'string' },
      'texture-side': { type: 'string' },
      cache: { type: 'string' },
      map: { type: 'string', multiple: true },
      original: { type: 'boolean' },
      preview: { type: 'boolean' },
      help: { type: 'boolean', short: 'h' },
    },
  });
  if (values.help) {
    console.log('replay:maps:prepare --game <CS2 directory>');
    console.log('replay:maps:prepare --input <authorized GLBs directory> --cache <external cache> [--map <name> ...] [--original] [--preview]');
    console.log('replay:maps:prepare --exports <local glTF exports> --cache <external cache> [--map <name> ...] [--texture-side 128|256]');
    return;
  }
  if (values.game) {
    if (values.input || values.exports || values.cache || values.map || values.original || values.preview || values['texture-side']) {
      throw new Error('--game is an inventory-only command.');
    }
    const root = await realpath(join(values.game, 'game', 'csgo', 'maps'));
    const entries = await readdir(root, { withFileTypes: true });
    const maps = entries.filter(entry => entry.isFile() && entry.name.endsWith('.vpk') && !entry.name.endsWith('_vanity.vpk'))
      .map(entry => entry.name.slice(0, -4)).filter(map => mapName.safeParse(map).success).sort();
    console.log(JSON.stringify({ kind: 'installed-archive-inventory', maps }));
    return;
  }
  const source = values.exports ?? values.input;
  if (!source || !values.cache || (values.exports && (values.input || values.original || values.preview))
    || (!values.exports && values['texture-side'])) throw new Error('Provide --input or --exports, plus --cache. Use --help.');
  const textureSide = Number(values['texture-side'] ?? 256);
  if (textureSide !== 128 && textureSide !== 256) throw new Error('--texture-side must be 128 or 256.');
  const repo = fileURLToPath(new URL('../../../', import.meta.url));
  const [input, cache] = await Promise.all([externalDirectory(repo, source), externalDirectory(repo, values.cache)]);
  if (within(input, cache) || within(cache, input)) throw new Error('Input and cache must be separate directories.');
  const entries = await readdir(input, { withFileTypes: true });
  const candidates = entries.filter(entry => entry.isDirectory() && mapName.safeParse(entry.name).success).map(entry => entry.name);
  const available = values.exports ? candidates.filter(map => /^(de|cs|ar|dz)_/u.test(map)) : candidates;
  const selected = values.map ? [...new Set(values.map)] : available.sort();
  if (selected.length === 0) throw new Error('No map directories in the authorized input.');
  for (const map of selected) {
    try {
      if (!available.includes(map)) throw new Error('No such map directory in the authorized input.');
      const prepared = values.exports
        ? await (await import('./import-export.js')).importExportedMap(input, cache, map, textureSide)
        : await prepareMap(input, cache, map, values.original ?? false, values.preview ?? false);
      console.log(JSON.stringify(prepared));
    } catch (error) {
      console.error(JSON.stringify({ map, error: error instanceof Error ? error.message : String(error) }));
      process.exitCode = 1;
    }
  }
}

void main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : String(error));
  process.exitCode = 1;
});
