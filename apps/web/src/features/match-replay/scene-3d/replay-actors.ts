import {
  BoxGeometry, BufferGeometry, Color, CylinderGeometry, DoubleSide, Float32BufferAttribute, Group, Mesh, MeshStandardMaterial, RingGeometry,
  type Object3D,
} from 'three';
import { mergeGeometries } from 'three/addons/utils/BufferGeometryUtils.js';
import type { ReplayMetadata, ReplayRoundArtifact } from '@who-ruined/contracts';
import type { PresentedReplayState } from '../geometry.js';
import { countReplayEventsAtTick } from '../playback.js';
import { activeReplayEquipmentIcon } from '../equipment-icons.js';
import { sourceAim, sourcePosition, type MapCalibration } from './asset.js';

const sideColors = { T: 0xf39660, CT: 0x7ccafa, unknown: 0xbbb2a4 };
type Part = [BufferGeometry, number, number, number, number];

function sculpt(parts: Part[]): BufferGeometry {
  const sources = parts.map(([geometry, shade, x, y, z]) => {
    const color = new Color(shade);
    geometry.translate(x, y, z);
    const colors = new Float32Array(geometry.getAttribute('position').count * 3);
    for (let i = 0; i < colors.length; i += 3) color.toArray(colors, i);
    geometry.setAttribute('color', new Float32BufferAttribute(colors, 3));
    return geometry;
  });
  const result = mergeGeometries(sources)!;
  sources.forEach(geometry => geometry.dispose());
  return result;
}

const block = (x: number, y: number, z: number) => new BoxGeometry(x, y, z);
const tapered = (top: number, bottom: number, height: number, depth: number) =>
  new CylinderGeometry(top, bottom, height, 8).scale(1, 1, depth);

const weaponByIcon = {
  ak: 'rifle', rifle: 'rifle', famas: 'rifle', sniper: 'sniper', glock: 'pistol', silenced: 'pistol',
  pistol: 'pistol', deagle: 'pistol', revolver: 'pistol', tec9: 'pistol', mac10: 'smg', mp5: 'smg',
  p90: 'smg', shotgun: 'shotgun', mg: 'machineGun',
} as const;

function weaponModel(length: number, profile: 'long' | 'short' | 'scope' | 'pump' | 'heavy') {
  const parts: Part[] = [
    [block(.043, .048, length * .53), 0x7d8388, 0, 0, length * .42],
    [block(.033, .06, .038), 0x56595d, 0, -.037, .028],
    [block(.023, .024, length * .38), 0x373a3d, 0, .009, length * .84],
  ];
  if (profile !== 'short') parts.push([block(.027, .063, .095), 0x4a4b51, 0, .002, -.032]);
  if (profile === 'scope') parts.push([block(.034, .032, .10), 0xa2a7ad, 0, .042, length * .32]);
  if (profile === 'pump') parts.push([block(.064, .049, .09), 0x7e6852, 0, -.020, length * .60]);
  if (profile === 'heavy') parts.push([block(.084, .081, .070), 0x787955, 0, -.043, length * .30]);
  return sculpt(parts);
}

export function createReplayActors(players: ReplayMetadata['players'], transform: MapCalibration) {
  const height = transform.scale * 72;
  const root = new Group();
  const torso = sculpt([
    [tapered(.146, .117, .26, .68), 0x9ca3a7, 0, .666, 0],
    [block(.205, .18, .046), 0xf8f8f8, 0, .674, .102],
    [block(.16, .194, .068), 0x57595b, 0, .677, -.096],
    [block(.245, .055, .174), 0x494b51, 0, .517, 0],
    [block(.060, .055, .045), 0x66686b, -.065, .594, .119],
    [block(.060, .055, .045), 0x66686b, .065, .594, .119],
    [tapered(.048, .052, .08, .9), 0x666b70, 0, .809, 0],
    [tapered(.079, .066, .142, 1), 0xd4d7da, 0, .899, 0],
    [tapered(.061, .080, .044, 1), 0xebedf0, 0, .981, -.003],
    [block(.12, .035, .023), 0x33373d, 0, .916, .067],
  ]);
  const arm = sculpt([
    [tapered(.059, .041, .154, .87), 0xbbbec0, 0, -.063, 0],
    [block(.102, .077, .105), 0x6d6f72, 0, -.005, 0],
    [tapered(.041, .033, .115, .91), 0x95989b, 0, -.182, .017],
    [block(.056, .054, .052), 0x5d6066, 0, -.244, .028],
  ]);
  const leg = sculpt([
    [tapered(.067, .055, .232, .92), 0x84878d, 0, -.1, 0],
    [tapered(.053, .043, .225, .91), 0x72787d, 0, -.328, 0],
    [block(.079, .069, .019), 0x55595e, 0, -.212, .052],
    [block(.097, .058, .161), 0x3e4248, 0, -.47, .038],
  ]);
  const paintFor = (color: number) => ({
    alive: new MeshStandardMaterial({ color, vertexColors: true, roughness: .8 }),
    dead: new MeshStandardMaterial({ color: new Color(color).multiplyScalar(.50), vertexColors: true, roughness: .86 }),
  });
  const materials = { T: paintFor(sideColors.T), CT: paintFor(sideColors.CT), unknown: paintFor(sideColors.unknown) };
  const weapons = {
    pistol: weaponModel(.13, 'short'), smg: weaponModel(.25, 'long'), rifle: weaponModel(.39, 'long'),
    sniper: weaponModel(.51, 'scope'), shotgun: weaponModel(.43, 'pump'), machineGun: weaponModel(.42, 'heavy'),
  };
  const steel = new MeshStandardMaterial({ color: 0xc3c6c8, vertexColors: true, roughness: .8 });
  const ring = new RingGeometry(.26, .295, 24).rotateX(-Math.PI / 2);
  const selection = new MeshStandardMaterial({ color: 0xffe6af, emissive: 0x695438, side: DoubleSide });
  const actors = players.map(player => {
    const body = new Group();
    body.name = player.id;
    body.visible = false;
    body.scale.setScalar(height);
    const pose = new Group();
    const chest = new Mesh(torso, materials.unknown.alive);
    const arms = [-.167, .167].map(x => {
      const mesh = new Mesh(arm, materials.unknown.alive);
      mesh.position.set(x, .745, 0);
      return mesh;
    });
    const legs = [-.070, .070].map(x => {
      const mesh = new Mesh(leg, materials.unknown.alive);
      mesh.position.set(x, .5, 0);
      return mesh;
    });
    pose.add(chest, ...arms, ...legs);
    const indicator = new Mesh(ring, selection);
    indicator.position.y = .024;
    const weapon = new Mesh(weapons.pistol, steel);
    weapon.position.set(.03, -.247, .045);
    weapon.rotation.x = 1.13;
    arms[1]!.add(weapon);
    body.add(pose, indicator);
    root.add(body);
    return { body, pose, chest, arms, legs, indicator, weapon };
  });

  return {
    root,
    height,
    update(states: readonly PresentedReplayState[], sideByTeam: Readonly<Record<string, string | undefined>> | undefined,
      selectedId: string | null, hideSelected: boolean, motion: ReadonlyMap<number, number>, seconds: number, reducedMotion: boolean,
      loadouts: ReadonlyMap<number, string | null>) {
      for (const actor of actors) actor.body.visible = false;
      for (const { playerIndex, x, y, z, yaw, alive } of states) {
        const actor = actors[playerIndex];
        const player = players[playerIndex];
        if (!actor || !player || x === null || y === null || z === null) continue;
        const selected = player.id === selectedId;
        if (selected && hideSelected) continue;
        const side = sideByTeam?.[player.teamId];
        const paint = materials[side === 'T' || side === 'CT' ? side : 'unknown'][alive ? 'alive' : 'dead'];
        actor.body.position.set(...sourcePosition(x, y, z, transform));
        actor.body.visible = true;
        actor.indicator.visible = selected;
        actor.pose.rotation.set(alive ? 0 : -Math.PI * .5, 0, 0);
        actor.pose.position.y = alive ? 0 : .10;
        // A missing angle has no directional indicator. Neutral orientation still shows the body.
        const [dx, , dz] = yaw === null ? [0, 0, 1] : sourceAim(yaw, 0, transform.yawDegrees);
        actor.body.rotation.y = Math.atan2(dx, dz);
        const pace = alive && !reducedMotion ? Math.min(1, (motion.get(playerIndex) ?? 0) / 170) : 0;
        const swing = pace * .57 * Math.sin(seconds * 12);
        actor.chest.material = paint;
        actor.arms.forEach((limb, i) => { limb.material = paint; limb.rotation.x = i === 0 ? swing : -swing; });
        actor.legs.forEach((limb, i) => { limb.material = paint; limb.rotation.x = i === 0 ? -swing : swing; });
        const icon = activeReplayEquipmentIcon(loadouts.get(playerIndex) ?? null);
        const kind = icon && icon in weaponByIcon ? weaponByIcon[icon as keyof typeof weaponByIcon] : undefined;
        actor.weapon.visible = alive && !!kind;
        if (actor.weapon.visible && kind) {
          actor.weapon.geometry = weapons[kind];
          actor.arms[1]!.rotation.x = -1.02 - swing * .12;
        }
      }
    },
    playerId(object: Object3D | null): string | null {
      while (object?.parent && object.parent !== root) object = object.parent;
      return object?.parent === root ? object.name : null;
    },
    dispose() {
      [torso, arm, leg, ring, ...Object.values(weapons)].forEach(geometry => geometry.dispose());
      Object.values(materials).forEach(({ alive, dead }) => { alive.dispose(); dead.dispose(); });
      steel.dispose();
      selection.dispose();
    },
  };
}

export function replayMotion(round: ReplayRoundArtifact, tick: number): ReadonlyMap<number, number> {
  const index = countReplayEventsAtTick(round.frames, tick) - 1;
  const current = round.frames[index];
  const next = round.frames[index + 1];
  const speeds = new Map<number, number>();
  if (!current || !next) return speeds;
  const elapsed = (next.tick - current.tick) / round.tickRate;
  if (elapsed <= 0 || elapsed > 2.5 / round.sampleRateHz) return speeds;
  const later = new Map(next.states.map(state => [state[0], state]));
  for (const from of current.states) {
    const to = later.get(from[0]);
    if (!from[6] || !to?.[6] || from[1] === null || from[2] === null || to[1] === null || to[2] === null) continue;
    const speed = Math.hypot(to[1] - from[1], to[2] - from[2]) / elapsed;
    // Do not turn large discontinuities (e.g. teleport or respawn) into a running cycle.
    if (speed >= 8 && speed <= 450) speeds.set(from[0], speed);
  }
  return speeds;
}
