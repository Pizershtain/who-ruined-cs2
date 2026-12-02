import { z } from 'zod';
import { checkpoints, demoHashes, mapRevision, sourcePosition, type MapCalibration, type ScenePoint } from '../src/features/match-replay/scene-3d/asset.js';

export const measurementsSchema = z.strictObject({
  sourceRevision: mapRevision,
  measurement: z.string().trim().min(1).max(500),
  checkpoints: checkpoints.min(4),
  verifiedDemoSha256: demoHashes.default([]),
});

export function fitCalibration(points: z.infer<typeof checkpoints>): { calibration: MapCalibration; errorsMetres: number[] } {
  // The final point is an independent check, so it cannot make the model fit itself.
  const training = points.slice(0, -1);
  const origin = (key: 'game' | 'scene'): ScenePoint => {
    const sum: ScenePoint = [0, 0, 0];
    for (const point of training) {
      sum[0] += point[key][0] / training.length;
      sum[1] += point[key][1] / training.length;
      sum[2] += point[key][2] / training.length;
    }
    return sum;
  };
  const [gx, gy, gz] = origin('game');
  const [sx, sy, sz] = origin('scene');
  let xx = 0, xy = 0, yy = 0, direct = 0, cross = 0;
  for (const { game: [x, y], scene: [u, , w] } of training) {
    const dx = x - gx;
    const dy = y - gy;
    xx += dx * dx;
    xy += dx * dy;
    yy += dy * dy;
    direct += dx * (u - sx) - dy * (w - sz);
    cross += -dx * (w - sz) - dy * (u - sx);
  }
  if (xx * yy - xy * xy <= 1) throw new Error('Calibration points must span two horizontal axes.');
  const calibration: MapCalibration = {
    scale: Math.hypot(direct, cross) / (xx + yy),
    yawDegrees: Math.atan2(cross, direct) * 180 / Math.PI,
    origin: [0, 0, 0],
  };
  const [dx, dy, dz] = sourcePosition(gx, gy, gz, calibration);
  calibration.origin = [sx - dx, sy - dy, sz - dz];
  const errorsMetres = points.map(({ game, scene }) => {
    const [x, y, z] = sourcePosition(...game, calibration);
    return Math.hypot(x - scene[0], y - scene[1], z - scene[2]);
  });
  if (errorsMetres.some(value => !Number.isFinite(value) || value > .25)) {
    throw new Error('Calibration exceeds 0.25 m at: ' + points.filter((_, i) => errorsMetres[i]! > .25).map(point => point.name).join(', '));
  }
  const last = points.at(-1)!;
  if (training.some(point => Math.hypot(...point.game.map((value, i) => value - last.game[i]!)) < 1)) {
    throw new Error('The independent checkpoint must be a separate measured location.');
  }
  return { calibration, errorsMetres };
}
