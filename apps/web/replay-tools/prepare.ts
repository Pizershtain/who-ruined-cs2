import { createHash, randomUUID } from 'node:crypto';
import { link, mkdir, readFile, realpath, rename, stat, unlink, writeFile } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeIO, PropertyType, type Document } from '@gltf-transform/core';
import { KHRMaterialsEmissiveStrength, KHRMaterialsUnlit, KHRTextureTransform } from '@gltf-transform/extensions';
import { dedup } from '@gltf-transform/functions';
import { z } from 'zod';
import { exportedAssetBytes, mapName, maxAssetBytes, maxManifestBytes, parseMapManifest, sceneBudget, validateGlb } from '../src/features/match-replay/scene-3d/asset.js';
import { previewManifestFile } from '../src/features/match-replay/scene-3d/catalog.js';
import { fitCalibration, measurementsSchema } from './calibration.js';
import { within } from './local-source.js';

const sourceLimit = 256 * 1024 * 1024;
const preparationVersion = 'replay-map-preparation@1/gltf-transform-4.5.1';
const extensions = [KHRMaterialsUnlit, KHRMaterialsEmissiveStrength, KHRTextureTransform];
const supportedExtensions = new Set<string>(extensions.map(extension => extension.EXTENSION_NAME));
const provenance = z.strictObject({
  preparationVersion: z.string(),
  sourceSha256: z.string(),
  measurement: z.string(),
  manifest: z.unknown(),
});

function digest(value: string | Buffer | Uint8Array): string {
  return createHash('sha256').update(value).digest('hex');
}

async function boundedRead(root: string, path: string, maximumBytes: number): Promise<Buffer> {
  const resolved = await realpath(path);
  if (!within(root, resolved)) throw new Error('File resolves outside its directory.');
  const info = await stat(resolved);
  if (!info.isFile() || !info.size || info.size > maximumBytes) throw new Error('File is missing or exceeds its size limit.');
  return readFile(resolved);
}

function absent(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

export async function publishFile(folder: string, file: string, bytes: Buffer | Uint8Array | string, replace = false): Promise<void> {
  const path = join(folder, file);
  const same = async () => {
    try { return digest(await boundedRead(folder, path, exportedAssetBytes)) === digest(bytes); }
    catch (error) { if (absent(error)) return false; throw error; }
  };
  if (await same()) return;
  const temporary = join(folder, '.prepare-' + randomUUID());
  try {
    await writeFile(temporary, bytes, { flag: 'wx' });
    if (replace) await rename(temporary, path);
    else await link(temporary, path);
  } catch (error) {
    if (!(error instanceof Error && 'code' in error && error.code === 'EEXIST')) throw error;
    if (!await same()) throw new Error('Conflicting prepared file: ' + file);
  } finally {
    await unlink(temporary).catch(error => { if (!absent(error)) throw error; });
  }
}

export function sceneStats(document: Document) {
  const root = document.getRoot();
  const scene = root.getDefaultScene() ?? root.listScenes()[0];
  if (!scene) throw new Error('The GLB has no scene.');
  let drawCalls = 0, triangles = 0;
  scene.traverse(node => {
    for (const primitive of node.getMesh()?.listPrimitives() ?? []) {
      const positions = primitive.getAttribute('POSITION')?.getCount();
      const count = primitive.getIndices()?.getCount() ?? positions;
      if (primitive.getMode() !== 4 || !positions || !count || count % 3 !== 0) {
        throw new Error('The scene must contain complete triangle primitives.');
      }
      drawCalls++;
      triangles += count / 3;
    }
  });
  if (!drawCalls) throw new Error('The default scene is empty.');
  let texturePixels = 0, maxTextureSide = 0;
  for (const texture of root.listTextures()) {
    const size = texture.getSize();
    if (!size || !size.every(value => Number.isInteger(value) && value > 0)) throw new Error('An embedded texture has invalid dimensions.');
    texturePixels += size[0] * size[1];
    maxTextureSide = Math.max(maxTextureSide, ...size);
  }
  return { drawCalls, triangles, texturePixels, maxTextureSide, textures: root.listTextures().length };
}

export async function prepareMap(input: string, cache: string, map: string, original: boolean, preview = false) {
  mapName.parse(map);
  const source = await realpath(join(input, map));
  if (!within(input, source)) throw new Error('Map directory resolves outside input.');
  const measurements = measurementsSchema.parse(JSON.parse(
    (await boundedRead(source, join(source, 'measurements.json'), maxManifestBytes)).toString('utf8')));
  if (!preview && measurements.verifiedDemoSha256.length === 0) {
    throw new Error('Use --preview to publish a map without verified recordings.');
  }
  const binary = await boundedRead(source, join(source, 'map.glb'), sourceLimit);
  const sourceSha256 = digest(binary);
  const { calibration, errorsMetres } = fitCalibration(measurements.checkpoints);
  const demoHashes = [...new Set(measurements.verifiedDemoSha256)].sort();
  const id = digest(JSON.stringify([preparationVersion, sourceSha256, measurements, original]));
  const cacheDir = join(cache, map);
  await mkdir(cacheDir, { recursive: true });
  const folder = await realpath(cacheDir);
  if (!within(cache, folder)) throw new Error('Map cache directory resolves outside cache.');
  const preparedName = 'prepared-' + id + '.json';
  let manifest;
  let summary;
  let cacheHit = false;
  try {
    const stored = provenance.parse(JSON.parse((await boundedRead(folder, join(folder, preparedName), maxManifestBytes)).toString('utf8')));
    if (stored.sourceSha256 !== sourceSha256 || stored.preparationVersion !== preparationVersion
      || stored.measurement !== measurements.measurement) throw new Error('Cached provenance is invalid.');
    manifest = parseMapManifest(stored.manifest);
    const cached = await boundedRead(folder, join(folder, 'scene-' + manifest.glbSha256 + '.glb'), maxAssetBytes);
    if (digest(cached) !== manifest.glbSha256) throw new Error('The cached scene checksum is invalid.');
    if (manifest.schemaVersion !== 'wrc-replay-3d-map@1' || manifest.map !== map || manifest.revision !== measurements.sourceRevision
      || JSON.stringify(manifest.verifiedDemoSha256) !== JSON.stringify(demoHashes)
      || JSON.stringify(manifest.checkpoints) !== JSON.stringify(measurements.checkpoints)
      || JSON.stringify(manifest.calibration) !== JSON.stringify(calibration)) throw new Error('Cached manifest binding is invalid.');
    summary = { inputBytes: binary.byteLength, outputBytes: cached.byteLength };
    cacheHit = true;
  } catch (error) {
    if (!absent(error)) throw error;
    const started = performance.now();
    const raw = validateGlb(binary, sourceLimit);
    if ([...raw.extensionsUsed, ...raw.extensionsRequired].some(name => !supportedExtensions.has(name))) {
      throw new Error('The input uses extensions outside the supported static GLB profile.');
    }
    const io = new NodeIO().registerExtensions(extensions);
    const document = await io.readBinary(binary);
    const before = sceneStats(document);
    let bytes: Uint8Array = binary;
    let after = before;
    if (!original) {
      await document.transform(dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MESH, PropertyType.MATERIAL] }));
      const candidate = await io.writeBinary(document);
      if (candidate.byteLength < binary.byteLength) {
        after = sceneStats(document);
        if (after.drawCalls !== before.drawCalls || after.triangles !== before.triangles) {
          throw new Error('Deduplication changed the rendered primitive counts.');
        }
        bytes = candidate;
      }
    }
    validateGlb(bytes);
    if (after.drawCalls > sceneBudget.drawCalls || after.triangles > sceneBudget.triangles
      || after.texturePixels > sceneBudget.texturePixels || after.maxTextureSide > sceneBudget.textureSide) {
      throw new Error('The scene exceeds the rendering budgets: ' + JSON.stringify(after));
    }
    manifest = parseMapManifest({
      schemaVersion: 'wrc-replay-3d-map@1', map, revision: measurements.sourceRevision,
      glbSha256: digest(bytes), calibration, checkpoints: measurements.checkpoints, verifiedDemoSha256: demoHashes,
    });
    await publishFile(folder, 'scene-' + manifest.glbSha256 + '.glb', bytes);
    await publishFile(folder, preparedName, JSON.stringify({
      preparationVersion, sourceSha256, measurement: measurements.measurement, manifest,
    }));
    summary = { inputBytes: binary.byteLength, outputBytes: bytes.byteLength, preparationMs: performance.now() - started, before, after };
  }
  for (const demo of demoHashes) await publishFile(folder, 'demo-' + demo + '.json', JSON.stringify(manifest));
  if (preview) await publishFile(folder, previewManifestFile, JSON.stringify({ ...manifest, verifiedDemoSha256: [] }), true);
  return { map, preparationVersion, cacheHit, preview, sourceRevision: measurements.sourceRevision, sourceSha256,
    glbSha256: manifest.glbSha256, checkpoints: measurements.checkpoints.map((point, index) => ({
      name: point.name, metres: errorsMetres[index], independent: index === errorsMetres.length - 1,
    })), measurement: measurements.measurement, ...summary };
}
