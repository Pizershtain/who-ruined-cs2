import { createHash } from 'node:crypto';
import { createReadStream } from 'node:fs';
import { mkdir, readFile, realpath, stat } from 'node:fs/promises';
import { join } from 'node:path';
import { NodeIO, PropertyType, type GLTF } from '@gltf-transform/core';
import { EXTMeshoptCompression, KHRLightsPunctual } from '@gltf-transform/extensions';
import { dedup } from '@gltf-transform/functions';
import { MeshoptEncoder } from 'meshoptimizer';
import sharp from 'sharp';
import { z } from 'zod';
import { exportedAssetBytes, exportedSceneBudget, parseMapManifest, sha256, source2ViewerCalibration, validateGlb } from '../src/features/match-replay/scene-3d/asset.js';
import { previewManifestFile } from '../src/features/match-replay/scene-3d/catalog.js';
import { within } from './local-source.js';
import { publishFile, sceneStats } from './prepare.js';

const importerVersion = 'local-gltf@1/sharp-0.35.6/meshopt-1.1.1';
const metadataSchema = z.object({
  asset: z.object({ version: z.literal('2.0'), generator: z.string().regex(/^Source 2 Viewer 21\.2\.0\.0\b/u) }),
  buffers: z.array(z.object({ uri: z.string(), byteLength: z.number().int().positive().max(800 * 1024 ** 2) })).length(1),
  images: z.array(z.object({ uri: z.string() })).min(1).max(2_000),
  extensionsUsed: z.array(z.literal('KHR_lights_punctual')).optional(),
  extensionsRequired: z.array(z.literal('KHR_lights_punctual')).optional(),
  skins: z.array(z.unknown()).max(512).optional(),
  animations: z.array(z.unknown()).max(2_000).optional(),
});
const exportInfo = z.object({
  map: z.string(), gltfFile: z.string(), gltfBytes: z.number().int().positive(),
  vpkSha256: sha256, cliSha256: sha256, status: z.literal('RAW_EXPORT_UNCALIBRATED'),
});

async function fileUnder(folder: string, uri: string): Promise<{ path: string; size: number }> {
  const parts = decodeURIComponent(uri).split('/');
  if (parts.some(part => part === '.' || part === '..' || !/^[a-zA-Z0-9_ .()%-]+$/u.test(part))) {
    throw new Error('Unsupported or unsafe relative resource URI: ' + uri);
  }
  const path = await realpath(join(folder, ...parts));
  if (!within(folder, path)) throw new Error('Resource resolves outside the map export.');
  const info = await stat(path);
  if (!info.isFile() || !info.size) throw new Error('Resource is absent or empty: ' + uri);
  return { path, size: info.size };
}

async function hashFile(path: string): Promise<string> {
  const hash = createHash('sha256');
  for await (const chunk of createReadStream(path)) hash.update(chunk);
  return hash.digest('hex');
}

function isMissing(error: unknown): boolean {
  return error instanceof Error && 'code' in error && error.code === 'ENOENT';
}

function ordinaryBytes(bytes: Uint8Array): Uint8Array<ArrayBuffer> {
  return bytes.buffer instanceof ArrayBuffer
    ? new Uint8Array(bytes.buffer, bytes.byteOffset, bytes.byteLength) : Uint8Array.from(bytes);
}

export async function importExportedMap(root: string, cache: string, map: string, textureSide: 128 | 256) {
  const start = performance.now();
  const input = await realpath(join(root, map));
  if (!within(root, input)) throw new Error('Map directory resolves outside input.');
  const source = await fileUnder(input, map + '.gltf');
  if (source.size > 24 * 1024 ** 2) throw new Error('glTF metadata exceeds 24 MiB.');
  const jsonBytes = await readFile(source.path);
  const raw: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(jsonBytes));
  const metadata = metadataSchema.parse(raw);
  // NodeIO interprets the full glTF document after validating all local resources.
  const json = raw as GLTF.IGLTF;
  const geometry = metadata.buffers[0]!;
  const files = new Map<string, { path: string; size: number; hash: string }>();
  const sourceHash = createHash('sha256').update(jsonBytes);
  for (const uri of [...new Set([geometry.uri, ...metadata.images.map(image => image.uri)])].sort()) {
    const file = await fileUnder(input, uri);
    if (uri === geometry.uri ? file.size !== geometry.byteLength : file.size > 64 * 1024 ** 2) {
      throw new Error('Unexpected resource size: ' + uri);
    }
    const hash = await hashFile(file.path);
    files.set(uri, { ...file, hash });
    sourceHash.update(JSON.stringify([uri, hash]));
  }
  let upstream;
  try {
    const info = await fileUnder(input, '.export-info.json');
    if (info.size > 32_768) throw new Error('Export metadata exceeds 32 KiB.');
    upstream = exportInfo.parse(JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(await readFile(info.path))));
    if (upstream.map !== map || upstream.gltfFile !== map + '.gltf' || upstream.gltfBytes !== source.size) {
      throw new Error('The export metadata does not bind to this scene.');
    }
    sourceHash.update(JSON.stringify(upstream));
  } catch (error) { if (!isMissing(error)) throw error; }
  const sourceSha256 = sourceHash.digest('hex');
  const revision = 'import-' + createHash('sha256').update(JSON.stringify([importerVersion, sourceSha256, textureSide])).digest('hex');
  const output = join(cache, map);
  await mkdir(output, { recursive: true });
  const folder = await realpath(output);
  if (!within(cache, folder)) throw new Error('Map cache directory resolves outside cache.');
  const receipt = revision + '.json';
  const sourceBytes = source.size + [...files.values()].reduce((total, file) => total + file.size, 0);
  try {
    const entry = await fileUnder(folder, receipt);
    if (entry.size > 32_768) throw new Error('Invalid imported map receipt size.');
    const manifest = parseMapManifest(JSON.parse(await readFile(entry.path, 'utf8')));
    if (manifest.schemaVersion !== 'wrc-replay-3d-map@2' || manifest.sourceSha256 !== sourceSha256
      || manifest.map !== map || manifest.revision !== revision) throw new Error('Invalid imported map receipt binding.');
    const glb = await fileUnder(folder, 'scene-' + manifest.glbSha256 + '.glb');
    if (glb.size > exportedAssetBytes || await hashFile(glb.path) !== manifest.glbSha256) throw new Error('Imported GLB is corrupt.');
    await publishFile(folder, previewManifestFile, JSON.stringify(manifest), true);
    return { map, revision, sourceBytes, glbBytes: glb.size, cacheHit: true, elapsedMs: performance.now() - start };
  } catch (error) { if (!isMissing(error)) throw error; }

  const resources: Record<string, Uint8Array<ArrayBuffer>> = Object.create(null);
  async function verifiedBytes(uri: string): Promise<Buffer> {
    const file = files.get(uri)!;
    const bytes = await readFile(file.path);
    if (createHash('sha256').update(bytes).digest('hex') !== file.hash) throw new Error('Resource changed during import: ' + uri);
    return bytes;
  }
  resources[geometry.uri] = ordinaryBytes(await verifiedBytes(geometry.uri));
  const optimizedTextures = new Map<string, string>();
  for (let index = 0; index < metadata.images.length; index++) {
    const uri = metadata.images[index]!.uri;
    const hash = files.get(uri)!.hash;
    let filename = optimizedTextures.get(hash);
    if (!filename) {
      filename = 'texture-' + index + '.png';
      resources[filename] = ordinaryBytes(await sharp(await verifiedBytes(uri), { limitInputPixels: 100_000_000 })
        .resize({ width: textureSide, height: textureSide, fit: 'inside', withoutEnlargement: true })
        .png().toBuffer());
      optimizedTextures.set(hash, filename);
    }
    json.images![index]!.uri = filename;
    json.images![index]!.mimeType = 'image/png';
  }
  const io = new NodeIO().registerExtensions([KHRLightsPunctual, EXTMeshoptCompression])
    .registerDependencies({ 'meshopt.encoder': MeshoptEncoder });
  const document = await io.readJSON({ json, resources });
  const before = sceneStats(document);
  await document.transform(dedup({ propertyTypes: [PropertyType.ACCESSOR, PropertyType.TEXTURE, PropertyType.MESH, PropertyType.MATERIAL] }));
  const after = sceneStats(document);
  if (after.triangles !== before.triangles || after.drawCalls !== before.drawCalls) throw new Error('Geometry changed during deduplication.');
  if (after.drawCalls > exportedSceneBudget.drawCalls || after.triangles > exportedSceneBudget.triangles
    || after.texturePixels > exportedSceneBudget.texturePixels || after.maxTextureSide > exportedSceneBudget.textureSide) {
    throw new Error('Imported map exceeds measured browser budgets: ' + JSON.stringify(after));
  }
  const deduplicatedBytes = (await io.writeBinary(document)).byteLength;
  await MeshoptEncoder.ready;
  // The encoder packs existing accessors. No quantization or simplification transform runs.
  document.createExtension(EXTMeshoptCompression).setRequired(true)
    .setEncoderOptions({ method: EXTMeshoptCompression.EncoderMethod.QUANTIZE });
  const outputBytes = await io.writeBinary(document);
  validateGlb(outputBytes, exportedAssetBytes, true);
  const manifest = parseMapManifest({
    schemaVersion: 'wrc-replay-3d-map@2', map, revision, sourceSha256,
    glbSha256: createHash('sha256').update(outputBytes).digest('hex'),
    calibrationSource: 'source2viewer-21.2', calibration: source2ViewerCalibration, verifiedDemoSha256: [],
  });
  await publishFile(folder, 'scene-' + manifest.glbSha256 + '.glb', outputBytes);
  await publishFile(folder, receipt, JSON.stringify(manifest));
  await publishFile(folder, previewManifestFile, JSON.stringify(manifest), true);
  return { map, revision, sourceBytes, glbBytes: outputBytes.byteLength, deduplicatedBytes, cacheHit: false,
    elapsedMs: performance.now() - start, textureSide, vpkSha256: upstream?.vpkSha256 ?? null, before, after };
}
