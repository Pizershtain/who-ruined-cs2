import { Box3, DoubleSide, Mesh, PerspectiveCamera, Raycaster, Vector2, Vector3, type Object3D } from 'three';
import { OrbitControls } from 'three/addons/controls/OrbitControls.js';

export type CameraMode = 'free' | 'follow' | 'pov';
export type CameraTarget = { id: string; position: Vector3; aim: Vector3 | null; alive: boolean };
const movementKeys = new Set(['KeyW', 'KeyA', 'KeyS', 'KeyD', 'KeyQ', 'KeyE']);

export function createSpectatorCamera(canvas: HTMLCanvasElement, model: Object3D, center: Vector3, extent: number,
  height: number, invalidate: () => void) {
  const orbit = new PerspectiveCamera(50, 1, Math.max(.005, extent / 10_000), extent * 6);
  const view = orbit.clone();
  const controls = new OrbitControls(orbit, canvas);
  controls.minDistance = height * .35;
  controls.maxDistance = extent * 2.8;
  controls.maxPolarAngle = Math.PI * .82;
  controls.cursor.copy(center);
  controls.maxTargetRadius = extent;
  const direction = new Vector3();
  const offset = new Vector3();
  const shift = new Vector3();
  const focus = new Vector3();
  const right = new Vector3();
  const ray = new Raycaster();
  const lastRayStart = new Vector3(Infinity, 0, 0);
  const lastRayOffset = new Vector3(Infinity, 0, 0);
  let lastRayDistance = Infinity;
  const keys = new Set<string>();
  const collisionMeshes: { mesh: Mesh; bounds: Box3 }[] = [];
  model.updateMatrixWorld(true);
  model.traverseVisible(node => {
    if (!(node instanceof Mesh)) return;
    if (!node.geometry.boundingBox) node.geometry.computeBoundingBox();
    // Instanced maps need the entire instance set in the broad phase.
    const bounds = new Box3().setFromObject(node);
    if (!bounds.isEmpty()) collisionMeshes.push({ mesh: node, bounds });
  });

  function distanceToMap(start: Vector3, rayDirection: Vector3, length: number, bothSides: boolean) {
    ray.set(start, rayDirection);
    ray.near = height * .07;
    ray.far = length;
    let distance = length;
    for (const { mesh, bounds } of collisionMeshes) {
      if (!ray.ray.intersectsBox(bounds)) continue;
      const materials = Array.isArray(mesh.material) ? mesh.material : [mesh.material];
      // The visible map surface can face inward or outward relative to the camera.
      const opaque = materials.filter(material => material.visible && !material.transparent);
      if (opaque.length === 0) continue;
      const sides = opaque.map(material => material.side);
      try {
        if (bothSides) opaque.forEach(material => { material.side = DoubleSide; });
        const hit = ray.intersectObject(mesh, false).find(item => opaque.includes(materials[item.face?.materialIndex ?? 0]!));
        if (hit && hit.distance < distance) {
          distance = hit.distance;
          ray.far = distance;
        }
      } finally {
        if (bothSides) opaque.forEach((material, index) => { material.side = sides[index]!; });
      }
    }
    return distance;
  }

  let mode: CameraMode = 'free';
  let target: CameraTarget | null = null;
  let observedId: string | null = null;
  let hasView = false;
  let speed = 5;
  let previousFrame = 0;
  let obstructionDistance = Infinity;
  function overview(): void {
    controls.target.copy(center);
    orbit.position.copy(center).addScaledVector(new Vector3(.65, .60, .65), extent);
    controls.update();
    invalidate();
  }
  overview();
  controls.addEventListener('change', invalidate);

  function observe(nextMode: CameraMode, nextTarget: CameraTarget | null, freeSpeed: number, fov: number, cut: boolean) {
    speed = freeSpeed;
    if (fov !== view.fov) { view.fov = fov; view.updateProjectionMatrix(); }
    const entering = nextMode !== mode;
    if (entering) {
      if (nextMode === 'free' && hasView) {
        orbit.position.copy(view.position);
        if (mode === 'pov') {
          view.getWorldDirection(direction);
          controls.target.copy(view.position).addScaledVector(direction, height * 3);
        }
      }
      mode = nextMode;
      observedId = null;
      keys.clear();
      controls.enabled = mode !== 'pov';
      controls.enablePan = mode === 'free';
      controls.minDistance = height * (mode === 'follow' ? 1.15 : .35);
      controls.maxDistance = mode === 'follow' ? height * 16 : extent * 2.8;
      if (mode === 'free') controls.update();
    }
    if (entering || cut || nextTarget?.id !== observedId) obstructionDistance = Infinity;
    target = nextTarget;
    if (mode === 'follow' && target) {
      focus.copy(target.position);
      focus.y += height * (target.alive ? .72 : .24);
      if (!observedId) {
        offset.copy(orbit.position).sub(controls.target).setLength(height * 4);
        orbit.position.copy(focus).add(offset);
      } else {
        shift.copy(focus).sub(controls.target);
        orbit.position.add(shift);
      }
      controls.target.copy(focus);
      controls.update();
      observedId = target.id;
    }
    invalidate();
  }

  function draw(now: number): PerspectiveCamera {
    const elapsed = Math.min(.05, (now - previousFrame) / 1000);
    previousFrame = now;
    if (mode === 'free') {
      if (keys.size > 0) {
        orbit.getWorldDirection(direction);
        right.crossVectors(direction, orbit.up).normalize();
        shift.set(0, 0, 0);
        shift.addScaledVector(direction, Number(keys.has('KeyW')) - Number(keys.has('KeyS')));
        shift.addScaledVector(right, Number(keys.has('KeyD')) - Number(keys.has('KeyA')));
        shift.y += Number(keys.has('KeyE')) - Number(keys.has('KeyQ'));
        shift.normalize().multiplyScalar(speed * height * elapsed);
        orbit.position.add(shift);
        controls.target.add(shift);
        controls.update();
        invalidate();
      }
      view.position.copy(orbit.position);
      view.quaternion.copy(orbit.quaternion);
    } else if (mode === 'follow' && target) {
      offset.copy(orbit.position).sub(controls.target);
      const distance = offset.length();
      direction.copy(offset).normalize();
      if (lastRayStart.distanceToSquared(controls.target) > .0001 || lastRayOffset.distanceToSquared(offset) > .0001) {
        lastRayStart.copy(controls.target);
        lastRayOffset.copy(offset);
        lastRayDistance = distanceToMap(controls.target, direction, distance, true);
      }
      const unobstructed = Math.min(distance, lastRayDistance);
      const safeDistance = unobstructed < distance ? Math.max(height * .07, unobstructed - height * .15) : distance;
      // Retract immediately at a wall, but ease the extension when leaving it.
      obstructionDistance = Math.min(safeDistance, obstructionDistance + elapsed * height * 16);
      view.position.copy(controls.target).addScaledVector(direction, obstructionDistance);
      view.lookAt(controls.target);
      if (obstructionDistance + .001 < safeDistance) invalidate();
    } else if (mode === 'pov' && target?.alive && target.aim) {
      view.position.copy(target.position);
      view.position.y += height * .89;
      view.lookAt(focus.copy(view.position).add(target.aim));
    } else if (!hasView) {
      view.position.copy(orbit.position);
      view.quaternion.copy(orbit.quaternion);
    }
    view.updateMatrixWorld();
    hasView = true;
    return view;
  }

  function onKey(event: KeyboardEvent) {
    if (event.altKey || event.ctrlKey || event.metaKey || mode !== 'free' || !movementKeys.has(event.code)) return;
    event.preventDefault();
    if (!keys.size) previousFrame = performance.now();
    keys.add(event.code);
    invalidate();
  }
  const keyUp = (event: KeyboardEvent) => { keys.delete(event.code); };
  const blur = () => keys.clear();
  canvas.addEventListener('keydown', onKey);
  canvas.addEventListener('keyup', keyUp);
  canvas.addEventListener('blur', blur);
  return {
    observe, overview, draw,
    aimAt(point: Vector3) {
      offset.copy(orbit.position).sub(controls.target).setLength(height * 4);
      controls.target.copy(point);
      orbit.position.copy(point).add(offset);
      controls.update();
      invalidate();
    },
    resize(aspect: number) {
      orbit.aspect = view.aspect = aspect;
      orbit.updateProjectionMatrix();
      view.updateProjectionMatrix();
    },
    pick(pointer: Vector2, models: Object3D[]): Object3D | null {
      const cursor = new Raycaster();
      cursor.setFromCamera(pointer, view);
      const hit = cursor.intersectObjects(models, true).find(item => {
        let node: Object3D | null = item.object;
        while (node && node.visible) node = node.parent;
        return node === null;
      });
      if (!hit || distanceToMap(cursor.ray.origin, cursor.ray.direction, hit.distance, false) + .001 < hit.distance) return null;
      return hit.object;
    },
    dispose() {
      controls.removeEventListener('change', invalidate);
      controls.dispose();
      canvas.removeEventListener('keydown', onKey);
      canvas.removeEventListener('keyup', keyUp);
      canvas.removeEventListener('blur', blur);
    },
  };
}
