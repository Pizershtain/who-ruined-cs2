import { describe, expect, it } from 'vitest';
import { finishFloor, requestFloor } from './useRadarFloor.js';

const upper = { id: 'default', minZ: 0, maxZ: 1000, imageUrl: '/upper.png' };
const lower = { id: 'lower', minZ: -1000, maxZ: 0, imageUrl: '/lower.png' };
const bitmap = (width = 1024, height = width) => ({ naturalWidth: width, naturalHeight: height }) as HTMLImageElement;
const initial = requestFloor(upper, null);
const ready = finishFloor(initial, initial, bitmap());

describe('2D replay floor transitions', () => {
  it('keeps the previous bitmap and effect layer together during a slow load and on failure', () => {
    const pending = requestFloor(lower, ready.displayed);
    expect(pending.displayed?.layer).toBe(upper);
    expect(pending.failed).toBe(false);
    for (const result of [null, bitmap(1024, 512), bitmap(256)]) {
      const error = finishFloor(pending, pending, result);
      expect(error.failed).toBe(true);
      expect(error.displayed).toBe(ready.displayed);
    }
  });

  it('publishes the new layer only after a successful retry', () => {
    const pending = requestFloor(lower, ready.displayed);
    const error = finishFloor(pending, pending, null);
    const retry = requestFloor(lower, error.displayed);
    expect(retry.failed).toBe(false);
    expect(retry.displayed).toBe(ready.displayed);
    const image = bitmap(2048);
    expect(finishFloor(retry, retry, image).displayed).toEqual({ layer: lower, image });
  });

  it('ignores late successes and errors even when switching back to the same URL', () => {
    const first = requestFloor(lower, ready.displayed);
    const back = requestFloor(upper, first.displayed);
    const last = requestFloor(lower, back.displayed);
    expect(finishFloor(back, first, bitmap())).toBe(back);
    expect(finishFloor(last, first, null)).toBe(last);
    expect(finishFloor(last, first, bitmap())).toBe(last);
    const done = finishFloor(last, last, bitmap());
    expect(done.displayed?.layer).toBe(lower);
    expect(finishFloor(done, first, null)).toBe(done);
  });

  it('never marks an unloaded floor as displayed on an initial error', () => {
    const error = finishFloor(initial, initial, null);
    expect(error.failed).toBe(true);
    expect(error.displayed).toBeNull();
  });
});
