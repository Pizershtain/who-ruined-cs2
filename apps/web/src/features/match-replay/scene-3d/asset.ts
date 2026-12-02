import { z } from 'zod';

const point = z.tuple([z.number(), z.number(), z.number()]);
export const sha256 = z.string().regex(/^[a-f0-9]{64}$/u);
export const mapName = z.string().regex(/^[a-z0-9][a-z0-9_-]{0,63}$/u);
export const mapRevision = z.string().regex(/^[A-Za-z0-9][A-Za-z0-9._-]{0,95}$/u);
export const checkpoints = z.array(z.strictObject({ name: z.string().trim().min(1).max(100), game: point, scene: point })).min(3).max(16);
export const demoHashes = z.array(sha256).max(256);
const calibration = z.strictObject({
  scale: z.number().min(.0001).max(10),
  yawDegrees: z.number().min(-360).max(360),
  origin: point,
});
const commonManifest = {
  map: mapName,
  revision: mapRevision,
  glbSha256: sha256,
  calibration,
};
const manifestSchema = z.discriminatedUnion('schemaVersion', [z.strictObject({
  ...commonManifest,
  schemaVersion: z.literal('wrc-replay-3d-map@1'),
  checkpoints,
  verifiedDemoSha256: demoHashes.default([]),
}), z.strictObject({
  ...commonManifest,
  schemaVersion: z.literal('wrc-replay-3d-map@2'),
  verifiedDemoSha256: z.tuple([]),
  sourceSha256: sha256,
  calibrationSource: z.literal('source2viewer-21.2'),
})]);

export type MapManifest = z.infer<typeof manifestSchema>;
export type MapCalibration = MapManifest['calibration'];
export type ScenePoint = z.infer<typeof point>;
export type SceneFailure = 'bundle' | 'context' | 'secure-origin' | 'missing' | 'source';

export class ReplaySceneError extends Error {
  constructor(readonly reason: SceneFailure) {
    super(reason);
  }
}

const degrees = Math.PI / 180;
export const maxManifestBytes = 32 * 1024;
export const maxAssetBytes = 96 * 1024 * 1024;
export const sceneBudget = { drawCalls: 2_000, triangles: 1_500_000, texturePixels: 48_000_000, textureSide: 4096 };
export const exportedAssetBytes = 384 * 1024 * 1024;
export const exportedSceneBudget = { drawCalls: 16_000, triangles: 12_000_000, texturePixels: 64_000_000, textureSide: 384 };
export const source2ViewerCalibration: MapCalibration = { scale: .0254, yawDegrees: -90, origin: [0, 0, 0] };
const maxGlbMetadataBytes = 4 * 1024 * 1024;

export function sourceDirection(x: number, y: number, z: number, yawDegrees: number): ScenePoint {
  const angle = yawDegrees * degrees;
  const cos = Math.cos(angle);
  const sin = Math.sin(angle);
  return [x * cos - y * sin, z, -x * sin - y * cos];
}

export function sourcePosition(x: number, y: number, z: number, transform: MapCalibration): ScenePoint {
  const [dx, dy, dz] = sourceDirection(x, y, z, transform.yawDegrees);
  return [transform.origin[0] + dx * transform.scale, transform.origin[1] + dy * transform.scale,
    transform.origin[2] + dz * transform.scale];
}

export function sourceAim(yaw: number, pitch: number, mapYaw: number): ScenePoint {
  const vertical = pitch * degrees;
  const horizontal = yaw * degrees;
  const flat = Math.cos(vertical);
  return sourceDirection(flat * Math.cos(horizontal), flat * Math.sin(horizontal), -Math.sin(vertical), mapYaw);
}

export function parseMapManifest(input: unknown): MapManifest {
  const result = manifestSchema.safeParse(input);
  if (!result.success) throw new ReplaySceneError('bundle');
  const manifest = result.data;
  if (manifest.schemaVersion === 'wrc-replay-3d-map@2') {
    const { scale, yawDegrees, origin } = manifest.calibration;
    if (scale !== source2ViewerCalibration.scale || yawDegrees !== source2ViewerCalibration.yawDegrees
      || origin.some(value => value !== 0)) throw new ReplaySceneError('bundle');
    return manifest;
  }
  const [first, ...others] = manifest.checkpoints;
  const [x0, y0] = first!.game;
  const spansPlane = others.some(({ game: [x1, y1] }) => others.some(({ game: [x2, y2] }) =>
    Math.abs((x1 - x0) * (y2 - y0) - (y1 - y0) * (x2 - x0)) > 1));
  if (!spansPlane || others.every(({ game }) => Math.abs(game[2] - first!.game[2]) < 1)
    || manifest.checkpoints.some(({ game, scene }) => {
      const actual = sourcePosition(...game, manifest.calibration);
      return Math.hypot(actual[0] - scene[0], actual[1] - scene[1], actual[2] - scene[2]) > .25;
    })) throw new ReplaySceneError('bundle');
  return manifest;
}

const glbMetadata = z.object({
  asset: z.object({ version: z.literal('2.0') }),
  buffers: z.array(z.object({ uri: z.never().optional() })).length(1),
  images: z.array(z.object({ uri: z.never().optional(), bufferView: z.number().int().nonnegative() })).max(128).optional(),
  meshes: z.array(z.unknown()).min(1).max(2_000),
  nodes: z.array(z.unknown()).max(4_000).optional(),
  animations: z.array(z.never()).max(0).optional(),
  skins: z.array(z.never()).max(0).optional(),
  extensionsUsed: z.array(z.string()).default([]),
  extensionsRequired: z.array(z.string()).default([]),
});

export function validateGlb(bytes: ArrayBuffer | Uint8Array, maxBytes = maxAssetBytes, imported = false): { extensionsUsed: string[]; extensionsRequired: string[] } {
  if (bytes.byteLength < 28 || bytes.byteLength > maxBytes) throw new ReplaySceneError('bundle');
  const buffer = bytes instanceof Uint8Array ? bytes.buffer : bytes;
  const offset = bytes instanceof Uint8Array ? bytes.byteOffset : 0;
  const header = new DataView(buffer, offset, bytes.byteLength);
  const jsonLength = header.getUint32(12, true);
  const binStart = 20 + jsonLength;
  if (header.getUint32(0, true) !== 0x46546c67 || header.getUint32(4, true) !== 2
    || header.getUint32(8, true) !== bytes.byteLength || header.getUint32(16, true) !== 0x4e4f534a
    || jsonLength > (imported ? 24 * 1024 * 1024 : maxGlbMetadataBytes) || jsonLength % 4 !== 0 || binStart + 8 > bytes.byteLength
    || header.getUint32(binStart + 4, true) !== 0x004e4942
    || binStart + 8 + header.getUint32(binStart, true) !== bytes.byteLength) throw new ReplaySceneError('bundle');
  const json: unknown = JSON.parse(new TextDecoder('utf-8', { fatal: true }).decode(new Uint8Array(buffer, offset + 20, jsonLength)));
  const parsed = (imported ? importedGlbMetadata : glbMetadata).safeParse(json);
  if (!parsed.success) throw new ReplaySceneError('bundle');
  return parsed.data;
}

const importedGlbMetadata = glbMetadata.extend({
  buffers: z.array(z.object({ uri: z.never().optional() })).min(1).max(2),
  images: z.array(z.object({ uri: z.never().optional(), bufferView: z.number().int().nonnegative() })).max(2_000).optional(),
  meshes: z.array(z.unknown()).min(1).max(16_000),
  nodes: z.array(z.unknown()).max(24_000).optional(),
  skins: z.array(z.unknown()).max(512).optional(),
  animations: z.array(z.unknown()).max(2_000).optional(),
});

export async function verifySceneBuffer(manifest: MapManifest, bytes: ArrayBuffer): Promise<void> {
  if (!globalThis.crypto?.subtle) throw new ReplaySceneError('secure-origin');
  const imported = manifest.schemaVersion === 'wrc-replay-3d-map@2';
  validateGlb(bytes, imported ? exportedAssetBytes : maxAssetBytes, imported);
  const digest = new Uint8Array(await crypto.subtle.digest('SHA-256', bytes));
  const hex = Array.from(digest, byte => byte.toString(16).padStart(2, '0')).join('');
  if (hex !== manifest.glbSha256) throw new ReplaySceneError('bundle');
}
