import { mkdtemp, mkdir, readFile, readdir, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { Document, NodeIO } from '@gltf-transform/core';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { fitCalibration, measurementsSchema } from '../../../../replay-tools/calibration.js';
import { createReplayAssetServer } from '../../../../replay-tools/local-source.js';
import { prepareMap } from '../../../../replay-tools/prepare.js';
import { readPreparedScene, localMapPrefix } from './catalog.js';
import { sourcePosition, type MapCalibration, type ScenePoint } from './asset.js';

const temporary: string[] = [];
afterEach(async () => {
  vi.unstubAllGlobals();
  await Promise.all(temporary.splice(0).map(path => rm(path, { recursive: true, force: true })));
});

const demoSha = '4'.repeat(64);
const transform: MapCalibration = { origin: [14, 8, 24], scale: .0254, yawDegrees: 37 };
const measurements = {
  sourceRevision: 'synthetic-only',
  measurement: 'Synthetic triangle fixture. No CS2 map resources.',
  verifiedDemoSha256: [demoSha],
  checkpoints: ([[0, 0, 0], [100, 0, 0], [0, 120, 25], [-70, -35, 100]] as ScenePoint[]).map((game, index) => ({
    name: 'Synthetic ' + index, game, scene: sourcePosition(...game, transform),
  })),
};

async function fixture() {
  const root = await mkdtemp(join(tmpdir(), 'wrc-replay-3d-'));
  temporary.push(root);
  const input = join(root, 'input');
  const cache = join(root, 'cache');
  const location = join(input, 'de_fixture');
  await mkdir(location, { recursive: true });
  await mkdir(cache);
  const document = new Document();
  const buffer = document.createBuffer();
  const scene = document.createScene();
  for (let i = 0; i < 10; i++) {
    const positions = document.createAccessor().setType('VEC3').setBuffer(buffer)
      .setArray(new Float32Array([0, 0, 0, 5, 0, 0, 0, 0, 5]));
    const primitive = document.createPrimitive().setAttribute('POSITION', positions);
    scene.addChild(document.createNode().setMesh(document.createMesh().addPrimitive(primitive)).setTranslation([i, 0, 0]));
  }
  await new NodeIO().write(join(location, 'map.glb'), document);
  await writeFile(join(location, 'measurements.json'), JSON.stringify(measurements));
  return { input, cache, location };
}

describe('prepared local 3D maps with synthetic geometry', () => {
  it('fits a rotated transform and rejects an inconsistent independent height', () => {
    const verified = measurementsSchema.parse(measurements);
    const result = fitCalibration(verified.checkpoints);
    expect(result.calibration.scale).toBeCloseTo(transform.scale, 12);
    expect(result.calibration.yawDegrees).toBeCloseTo(transform.yawDegrees, 12);
    expect(result.errorsMetres.every(error => error < 1e-12)).toBe(true);
    verified.checkpoints[3]!.scene[1] += .5;
    expect(() => fitCalibration(verified.checkpoints)).toThrow('Synthetic 3');
  });

  it('deduplicates unchanged geometry, reuses the result and refuses a corrupted cache hit', async () => {
    const { input, cache } = await fixture();
    const first = await prepareMap(input, cache, 'de_fixture', false);
    expect(first.outputBytes).toBeLessThan(first.inputBytes);
    if (!('before' in first)) throw new Error('Expected cold preparation metrics.');
    expect(first.before.triangles).toBe(10);
    expect(first.after.triangles).toBe(10);
    expect(first.after.drawCalls).toBe(first.before.drawCalls);
    const second = await prepareMap(input, cache, 'de_fixture', false);
    expect(second).toMatchObject({ cacheHit: true, glbSha256: first.glbSha256, outputBytes: first.outputBytes });
    const folder = join(cache, 'de_fixture');
    const binary = join(folder, 'scene-' + first.glbSha256 + '.glb');
    const corrupted = await readFile(binary);
    corrupted[0] = 0;
    await writeFile(binary, corrupted);
    await expect(prepareMap(input, cache, 'de_fixture', false)).rejects.toThrow('checksum');
  });

  it('rejects a partial export before publishing any scene or demo pointer', async () => {
    const { input, cache, location } = await fixture();
    await writeFile(join(location, 'map.glb'), Buffer.from([1, 2, 3]));
    await expect(prepareMap(input, cache, 'de_fixture', false)).rejects.toThrow('bundle');
    expect(await readdir(join(cache, 'de_fixture'))).toEqual([]);
  });

  it('prefers exact localhost bindings, allows a calibrated preview on a miss, and fails closed on corruption', async () => {
    const { input, cache, location: inputMap } = await fixture();
    const result = await prepareMap(input, cache, 'de_fixture', false);
    const http = await createReplayAssetServer(process.cwd(), cache);
    try {
      await new Promise<void>(resolve => http.listen(0, '127.0.0.1', resolve));
      const location = http.address();
      if (!location || typeof location !== 'object') throw new Error('Missing test server address.');
      const base = 'http://127.0.0.1:' + location.port;
      const nativeFetch = globalThis.fetch;
      const routes: string[] = [];
      vi.stubGlobal('fetch', (url: string, init?: RequestInit) => {
        routes.push(url);
        return nativeFetch(base + url, { ...init, headers: { 'Sec-Fetch-Site': 'same-origin' } });
      });
      const signal = new AbortController().signal;
      await expect(readPreparedScene('de_fixture', demoSha, signal)).resolves.toMatchObject({
        manifest: { map: 'de_fixture', glbSha256: result.glbSha256, verifiedDemoSha256: [demoSha] },
      });
      expect(routes).toHaveLength(2);
      const sceneUrl = base + routes[1]!;
      const headers = { 'Sec-Fetch-Site': 'same-origin', 'If-None-Match': '"' + result.glbSha256 + '"' };
      expect((await nativeFetch(sceneUrl, { headers })).status).toBe(304);
      const sceneHead = await nativeFetch(sceneUrl, { method: 'HEAD', headers: { 'Sec-Fetch-Site': 'same-origin' } });
      expect(sceneHead.headers.get('Content-Type')).toBe('model/gltf-binary');
      expect(sceneHead.headers.get('Cache-Control')).toContain('immutable');
      expect((await nativeFetch(sceneUrl, { headers: { 'Sec-Fetch-Site': 'cross-site' } })).status).toBe(404);
      expect((await nativeFetch(base + localMapPrefix + 'de_fixture/measurements.json', { headers })).status).toBe(404);
      expect((await nativeFetch(base + '/', { headers })).status).toBe(404);
      await expect(readPreparedScene('de_fixture', '5'.repeat(64), signal)).rejects.toThrow('missing');
      expect(routes).toHaveLength(4);
      await expect(prepareMap(input, cache, 'de_fixture', false, true)).resolves.toMatchObject({ cacheHit: true, preview: true });

      const measurementsPath = join(inputMap, 'measurements.json');
      await writeFile(measurementsPath, JSON.stringify({
        ...measurements, sourceRevision: 'synthetic-preview-v2', verifiedDemoSha256: [],
      }));
      await expect(prepareMap(input, cache, 'de_fixture', false)).rejects.toThrow('--preview');
      await prepareMap(input, cache, 'de_fixture', false, true);

      routes.length = 0;
      await expect(readPreparedScene('de_fixture', '5'.repeat(64), signal)).resolves.toMatchObject({
        manifest: { revision: 'synthetic-preview-v2', glbSha256: result.glbSha256, verifiedDemoSha256: [] },
      });
      expect(routes).toHaveLength(3);
      expect(routes[1]).toBe(localMapPrefix + 'de_fixture/preview.json');
      routes.length = 0;
      await expect(readPreparedScene('de_fixture', demoSha, signal)).resolves.toMatchObject({
        manifest: { revision: 'synthetic-only', verifiedDemoSha256: [demoSha] },
      });
      expect(routes).toHaveLength(2);
      expect(routes.some(url => url.endsWith('preview.json'))).toBe(false);

      routes.length = 0;
      await writeFile(join(cache, 'de_fixture', 'demo-' + demoSha + '.json'), '');
      await expect(readPreparedScene('de_fixture', demoSha, signal)).rejects.toThrow('bundle');
      expect(routes).toHaveLength(1);
    } finally {
      await new Promise<void>((resolve, reject) => http.close(error => error ? reject(error) : resolve()));
    }
  });
});
