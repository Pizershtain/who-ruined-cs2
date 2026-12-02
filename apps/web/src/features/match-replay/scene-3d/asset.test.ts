import { createHash } from 'node:crypto';
import { describe, expect, it } from 'vitest';
import { parseMapManifest, source2ViewerCalibration, sourceAim, sourcePosition, validateGlb, verifySceneBuffer } from './asset.js';

// Synthetic coordinate measurements and GLB container, with no Valve geometry.
const fixture = {
  schemaVersion: 'wrc-replay-3d-map@1', map: 'de_dust2', revision: 'synthetic-only', glbSha256: 'a'.repeat(64),
  calibration: { scale: .02, yawDegrees: 90, origin: [7, 3, 10] },
  checkpoints: [
    { name: 'Origin', game: [0, 0, 0], scene: [7, 3, 10] },
    { name: 'Forward', game: [100, 0, 0], scene: [7, 3, 8] },
    { name: 'Higher', game: [0, 100, 50], scene: [5, 4, 10] },
  ],
};

function glb(overrides: object = {}): ArrayBuffer {
  const json = JSON.stringify({ asset: { version: '2.0' }, meshes: [{}], buffers: [{ byteLength: 4 }], ...overrides });
  const encoded = new TextEncoder().encode(json.padEnd(Math.ceil(json.length / 4) * 4, ' '));
  const bytes = new ArrayBuffer(32 + encoded.byteLength);
  const view = new DataView(bytes);
  [0x46546c67, 2, bytes.byteLength, encoded.length, 0x4e4f534a].forEach((value, index) => view.setUint32(index * 4, value, true));
  new Uint8Array(bytes).set(encoded, 20);
  view.setUint32(20 + encoded.length, 4, true);
  view.setUint32(24 + encoded.length, 0x004e4942, true);
  return bytes;
}

describe('local 3D asset and calibration', () => {
  it('uses the pinned export axes and prevents imported maps from claiming demo verification', () => {
    const imported = {
      schemaVersion: 'wrc-replay-3d-map@2', map: 'de_nuke', revision: 'export-only',
      glbSha256: 'a'.repeat(64), sourceSha256: 'b'.repeat(64),
      calibrationSource: 'source2viewer-21.2', calibration: source2ViewerCalibration, verifiedDemoSha256: [],
    };
    const manifest = parseMapManifest(imported);
    const actual = sourcePosition(100, 200, -300, manifest.calibration);
    expect(actual[0]).toBeCloseTo(5.08);
    expect(actual[1]).toBeCloseTo(-7.62);
    expect(actual[2]).toBeCloseTo(2.54);
    expect(() => parseMapManifest({ ...imported, verifiedDemoSha256: ['c'.repeat(64)] })).toThrow('bundle');
    expect(() => parseMapManifest({ ...imported, calibration: { ...imported.calibration, yawDegrees: 0 } })).toThrow('bundle');
  });

  it('projects horizontal rotation, vertical height, and downward aim in the same scene coordinates', () => {
    const manifest = parseMapManifest(fixture);
    if (manifest.schemaVersion !== 'wrc-replay-3d-map@1') throw new Error('Expected the measured map manifest.');
    for (const { game, scene } of manifest.checkpoints) {
      const actual = sourcePosition(...game, manifest.calibration);
      scene.forEach((value, index) => expect(actual[index]).toBeCloseTo(value));
    }
    expect(sourceAim(0, 0, 0)).toEqual([1, -0, -0]);
    expect(sourceAim(90, 45, 0)[1]).toBeCloseTo(-Math.SQRT1_2);
    expect(sourceAim(90, 45, 0)[2]).toBeCloseTo(-Math.SQRT1_2);
    expect(sourceAim(0, 0, 90)[2]).toBeCloseTo(-1);
    expect(manifest.verifiedDemoSha256).toEqual([]);
  });

  it('accepts other map keys and rejects paths, collinear checks, and inconsistent calibration', () => {
    expect(parseMapManifest({ ...fixture, map: 'de_mirage' }).map).toBe('de_mirage');
    expect(() => parseMapManifest({ ...fixture, map: '../de_mirage' })).toThrow('bundle');
    expect(() => parseMapManifest({ ...fixture, checkpoints: [fixture.checkpoints[0], fixture.checkpoints[1], fixture.checkpoints[1]] })).toThrow('bundle');
    expect(() => parseMapManifest({ ...fixture, calibration: { ...fixture.calibration, scale: .03 } })).toThrow('bundle');
  });

  it('rejects external GLB resources and truncated data before invoking the loader', () => {
    expect(() => validateGlb(glb())).not.toThrow();
    expect(() => validateGlb(glb({ buffers: [{ uri: 'https://example.invalid/external.bin' }] }))).toThrow('bundle');
    expect(() => validateGlb(glb({ images: [{ uri: 'external.png' }] }))).toThrow('bundle');
    expect(() => validateGlb(glb().slice(0, -1))).toThrow('bundle');
  });

  it('verifies a downloaded scene against the exact GLB checksum', async () => {
    const bytes = glb();
    const digest = createHash('sha256').update(Buffer.from(bytes)).digest('hex');
    const manifest = parseMapManifest({ ...fixture, glbSha256: digest });
    await expect(verifySceneBuffer(manifest, bytes)).resolves.toBeUndefined();
    await expect(verifySceneBuffer(parseMapManifest(fixture), bytes)).rejects.toThrow('bundle');
  });
});
