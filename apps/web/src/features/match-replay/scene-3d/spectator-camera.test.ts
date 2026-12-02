import { BoxGeometry, Group, Mesh, MeshBasicMaterial, Vector3 } from 'three';
import { describe, expect, it, vi } from 'vitest';
import { createSpectatorCamera } from './spectator-camera.js';

function setup(map = new Group()) {
  const canvas = Object.assign(new EventTarget(), { style: {}, ownerDocument: new EventTarget() }) as unknown as HTMLCanvasElement;
  return createSpectatorCamera(canvas, map, new Vector3(), 60, 1.8, vi.fn());
}

describe('3D spectator camera', () => {
  it('moves the observation point and position together, then keeps its pose when the target is missing', () => {
    const camera = setup();
    const first = { id: 'alpha', position: new Vector3(12, 0, 0), aim: null, alive: true };
    camera.observe('follow', first, 5, 50, true);
    const start = camera.draw(100).position.clone();
    const delta = new Vector3(5, 2, -3);
    const next = { ...first, position: first.position.clone().add(delta) };
    camera.observe('follow', next, 5, 50, false);
    const continued = camera.draw(116).position.clone();
    expect(continued.distanceTo(start.clone().add(delta))).toBeLessThan(1e-8);
    camera.observe('follow', null, 5, 50, false);
    expect(camera.draw(150).position.distanceTo(continued)).toBeLessThan(1e-8);
    const other = { ...first, id: 'bravo', position: new Vector3(-5, 0, 0) };
    camera.observe('follow', other, 5, 50, true);
    expect(camera.draw(160).position.distanceTo(other.position)).toBeLessThan(10);
    camera.dispose();
  });

  it('uses only supplied aim and retains the last view if a dead or unobserved player cannot supply it', () => {
    const camera = setup();
    const target = { id: 'alpha', position: new Vector3(1, 2, 3), alive: true, aim: new Vector3(1, 0, 0) };
    camera.observe('pov', target, 5, 50, true);
    const view = camera.draw(100);
    const observed = view.position.clone();
    expect(observed.y).toBeCloseTo(2 + 1.8 * .89);
    expect(view.getWorldDirection(new Vector3()).distanceTo(target.aim)).toBeLessThan(1e-8);
    camera.observe('pov', { ...target, alive: false, position: new Vector3(10, 0, 0) }, 5, 50, false);
    expect(camera.draw(116).position.distanceTo(observed)).toBeLessThan(1e-8);
    camera.observe('pov', { ...target, aim: null }, 5, 50, true);
    expect(camera.draw(132).position.distanceTo(observed)).toBeLessThan(1e-8);
    camera.observe('free', null, 5, 50, false);
    expect(camera.draw(148).position.distanceTo(observed)).toBeLessThan(1e-8);
    camera.dispose();
  });

  it('moves the camera inward when a wall blocks the path to the player', () => {
    const map = new Group();
    const geometry = new BoxGeometry(40, 40, .1);
    const material = new MeshBasicMaterial();
    const wall = new Mesh(geometry, material);
    wall.position.set(0, 0, 1);
    map.add(wall);
    const camera = setup(map);
    camera.observe('follow', { id: 'alpha', position: new Vector3(), aim: null, alive: true }, 5, 50, true);
    const view = camera.draw(100);
    expect(view.position.z).toBeLessThan(.95);
    expect(view.position.z).toBeGreaterThan(0);
    camera.dispose();
    geometry.dispose();
    material.dispose();
  });
});
