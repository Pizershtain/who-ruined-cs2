import { bombHistory } from '../bomb-history.js';
import {
  AdditiveBlending, BufferAttribute, BufferGeometry, Color, DynamicDrawUsage, Group, LineBasicMaterial, LineSegments,
  Mesh, MeshBasicMaterial, SphereGeometry, Vector3, type MeshBasicMaterialParameters,
} from 'three';
import { isDeathState } from '@who-ruined/contracts';
import type { MatchEvent, ReplayMetadata, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { countReplayEventsAtTick } from '../playback.js';
import { sourcePosition, type MapCalibration, type ScenePoint } from './asset.js';

const palette = {
  FLASH: 0xffffe0, HE: 0xffb05e, SMOKE: 0xa2abb2, FIRE: 0xff712a, DECOY: 0xffd98f,
  ELIMINATION: 0xff937d, HIT: 0xfadc9d, BOMB: 0xffb848, DEFUSE: 0x7fdfcc, EXPLOSION: 0xff9967,
} as const;
type Kind = keyof typeof palette;
type Marker = { at: number; until: number; kind: Kind; position: ScenePoint };
type Flight = ReplayRoundVisuals['flights'][number];

export function recordedEventPosition(event: MatchEvent, round: ReplayRoundArtifact, players: ReplayMetadata['players']): ScenePoint | null {
  const { x, y, z } = event.attrs;
  if (typeof x === 'number' && typeof y === 'number' && typeof z === 'number' && [x, y, z].every(Number.isFinite)) return [x, y, z];
  if (!isDeathState(event.kind) && !['PLAYER_DEATH_NONLIVE', 'PLAYER_HURT', 'BOMB_PLANTED', 'BOMB_DEFUSED'].includes(event.kind)) return null;
  const playerId = event.kind.startsWith('BOMB_') ? event.actorId ?? event.localParticipants?.actorId
    : event.targetId ?? event.localParticipants?.targetId;
  const index = players.findIndex(player => player.id === playerId);
  if (index < 0) return null;
  const frameIndex = countReplayEventsAtTick(round.frames, event.tick) - 1;
  const before = round.frames[frameIndex];
  if (!before) return null;
  function sample(frame: ReplayRoundArtifact['frames'][number]) {
    const matches = frame.states.filter(state => state[0] === index);
    const [state] = matches;
    return matches.length === 1 && state && state[1] !== null && state[2] !== null && state[3] !== null
      ? { position: [state[1], state[2], state[3]] as ScenePoint, alive: state[6] } : null;
  }
  const earlier = sample(before);
  if (before.tick === event.tick) return earlier?.position ?? null;
  const after = round.frames[frameIndex + 1];
  if (!earlier?.alive || !after || after.tick - before.tick > Math.ceil(round.tickRate / round.sampleRateHz)) return null;
  const later = sample(after);
  if (!later) return null;
  // Place the elimination on the first observed dead state without interpolating across death.
  if (isDeathState(event.kind) || event.kind === 'PLAYER_DEATH_NONLIVE') return later.alive ? null : later.position;
  const distance = Math.hypot(...earlier.position.map((value, i) => value - later.position[i]!));
  // For a plant, defuse or hit the snapshot locates the participant, not the bomb or point of impact.
  return later.alive && distance <= 24 ? earlier.position : null;
}

export type SceneEvidence = {
  markers: Marker[];
  flights: { kind: Flight['kind']; points: { tick: number; position: ScenePoint }[] }[];
  eventLocations: Map<string, ScenePoint>;
};

export function sceneEvidence(round: ReplayRoundArtifact, players: ReplayMetadata['players'], events: MatchEvent[],
  visuals: ReplayRoundVisuals | null, effects: ReplayRoundVisuals['effects'], transform: MapCalibration): SceneEvidence {
  const markers: Marker[] = effects.flatMap(({ kind, start, endTick }) => endTick > start[0]
    ? [{ at: start[0], until: endTick, kind, position: sourcePosition(start[1], start[2], start[3], transform) }] : []);
  const eventLocations = new Map<string, ScenePoint>();
  const history = bombHistory(events, round.events);
  for (const [index, item] of history.entries()) {
    const { phase, action } = item;
    if (phase === 'conflict' || phase === 'carried' || phase === 'planting') continue;
    const point = item.position ?? (item.ended && item.plant ? history[index - 1]?.position : null);
    if (!point || point.z === null) continue;
    const position = sourcePosition(point.x, point.y, point.z, transform);
    const kind = phase === 'defused' ? 'DEFUSE' : phase === 'exploded' ? 'EXPLOSION' : 'BOMB';
    const until = item.ended ? action.tick + 1.15 * round.tickRate
      : history[index + 1]?.action.tick ?? round.round.endTick + 1;
    eventLocations.set(action.id, position);
    if (until > action.tick) markers.push({ at: action.tick, until, position, kind });
  }
  for (const event of events) {
    if (event.kind.startsWith('BOMB_')) continue;
    const kind = ({
      PLAYER_DEATH: 'ELIMINATION', PLAYER_DEATH_NONLIVE: 'ELIMINATION', PLAYER_DEATH_CONFIRMED_STATE: 'ELIMINATION', PLAYER_HURT: 'HIT',
      FLASH_DETONATE: 'FLASH', HE_DETONATE: 'HE',
    } as Record<string, Kind | undefined>)[event.kind];
    const position = recordedEventPosition(event, round, players);
    const world = position ? sourcePosition(...position, transform) : undefined;
    if (!world) continue;
    if (kind !== 'HIT') eventLocations.set(event.id, world);
    if (!kind) continue;
    const pulse = (kind === 'HIT' ? .35 : kind === 'FLASH' ? .55 : 1.15) * round.tickRate;
    const marker: Marker = { at: event.tick, until: event.tick + pulse, kind, position: world };
    markers.push(marker);
  }

  return {
    markers: markers.sort((a, b) => a.at - b.at),
    flights: (visuals?.flights ?? []).flatMap(({ kind, points }) =>
      points.some((point, index) => index > 0 && point[0] < points[index - 1]![0]) ? [] :
        [{ kind, points: points.map(([tick, x, y, z]) => ({ tick, position: sourcePosition(x, y, z, transform) })) }]),
    eventLocations,
  };
}

const maxSegments = 768;
const maxMarkers = 24;
const maxGrenades = 12;
const materialOptions: MeshBasicMaterialParameters = { transparent: true, depthWrite: false };
const radii: Record<Kind, number> = {
  SMOKE: 2, FIRE: 1.35, DECOY: .145, FLASH: 1.55, HE: .8, ELIMINATION: .35, HIT: .14, BOMB: .14, DEFUSE: .47, EXPLOSION: 2.4,
};

export function createReplayEffects(height: number) {
  const root = new Group();
  const geometry = new SphereGeometry(1, 10, 7);
  const pool = Array.from({ length: maxMarkers + maxGrenades }, () => {
    const material = new MeshBasicMaterial(materialOptions);
    const mode = { value: 0 }, phase = { value: 0 };
    material.onBeforeCompile = shader => {
      Object.assign(shader.uniforms, { effectMode: mode, effectPhase: phase });
      shader.vertexShader = 'varying vec3 effectPoint;\n' + shader.vertexShader.replace('#include <begin_vertex>',
        '#include <begin_vertex>\neffectPoint = position;');
      shader.fragmentShader = 'varying vec3 effectPoint; uniform float effectPhase, effectMode;\n' +
        shader.fragmentShader.replace('#include <color_fragment>', `#include <color_fragment>
if (effectMode > 0.0) {
  vec3 p = effectPoint;
  float field = 0.5 + 0.5*sin(6.0*p.x+effectPhase)*sin(5.0*p.y-0.8*effectPhase)*cos(7.0*p.z);
  if (effectMode < 1.5) {
    diffuseColor.rgb *= mix(0.65,1.08,field);
    diffuseColor.a *= mix(0.55,1.0,field);
  } else {
    float heat = clamp(0.76-p.y*0.55+0.32*field,0.0,1.0);
    diffuseColor.rgb = mix(diffuseColor.rgb,vec3(1.0,0.69,0.12),heat*heat);
    diffuseColor.a *= smoothstep(0.0,0.6,heat);
  }
}`);
    };
    const mesh = new Mesh(geometry, material);
    mesh.userData.effectMode = mode;
    mesh.userData.effectPhase = phase;
    mesh.visible = false;
    root.add(mesh);
    return mesh;
  });
  const point = new Vector3();
  const toward = new Vector3();
  const shade = new Color();
  const trailGeometry = new BufferGeometry();
  const vertices = new BufferAttribute(new Float32Array(maxSegments * 6), 3).setUsage(DynamicDrawUsage);
  const colors = new BufferAttribute(new Float32Array(maxSegments * 6), 3).setUsage(DynamicDrawUsage);
  trailGeometry.setAttribute('position', vertices);
  trailGeometry.setAttribute('color', colors);
  const material = new LineBasicMaterial({ vertexColors: true, transparent: true, opacity: .8, depthWrite: false, blending: AdditiveBlending });
  const trails = new LineSegments(trailGeometry, material);
  trails.frustumCulled = false;
  root.add(trails);
  function paint(index: number, kind: Kind, x: number, y: number, z: number, radius: number, opacity: number, time = 0) {
    const mesh = pool[index]!;
    mesh.visible = true;
    mesh.userData.effectPhase.value = time;
    mesh.userData.effectMode.value = index >= maxMarkers ? 0 : kind === 'SMOKE' ? 1 : kind === 'FIRE' ? 2 : 0;
    mesh.position.set(x, y, z);
    mesh.scale.set(radius, radius * (kind === 'FIRE' ? .32 : kind === 'SMOKE' ? .7 : 1), radius);
    mesh.material.color.setHex(palette[kind]);
    mesh.material.opacity = opacity;
  }
  return {
    root,
    update(evidence: SceneEvidence, tick: number, tickRate: number, show: boolean, reducedMotion = false) {
      root.visible = show;
      if (!show) return;
      pool.forEach(mesh => { mesh.visible = false; });
      const tail = tickRate * 3;
      let segments = 0;
      let grenades = 0;
      for (const { kind, points } of evidence.flights) {
        if (tick < points[0]!.tick || tick >= points.at(-1)!.tick + tail) continue;
        const end = countReplayEventsAtTick(points, tick);
        const before = points[end - 1];
        const after = points[end];
        if (grenades < maxGrenades && before && after && after.tick > before.tick && after.tick - before.tick <= tickRate / 2) {
          point.set(...before.position).lerp(toward.set(...after.position), (tick - before.tick) / (after.tick - before.tick));
          paint(maxMarkers + grenades++, kind, point.x, point.y, point.z, height * .062, .94);
        }
        for (let i = Math.max(1, countReplayEventsAtTick(points, tick - tail)); i < end && segments < maxSegments; i++) {
          const start = points[i - 1]!;
          const finish = points[i]!;
          if (finish.tick - start.tick > tickRate / 2) continue;
          vertices.setXYZ(2 * segments, ...start.position);
          vertices.setXYZ(2 * segments + 1, ...finish.position);
          shade.setHex(palette[kind]).multiplyScalar(Math.max(0, 1 - (tick - finish.tick) / tail));
          colors.setXYZ(2 * segments, shade.r, shade.g, shade.b);
          colors.setXYZ(2 * segments + 1, shade.r, shade.g, shade.b);
          segments++;
        }
      }
      vertices.needsUpdate = colors.needsUpdate = true;
      trailGeometry.setDrawRange(0, segments * 2);
      let active = 0;
      for (let i = evidence.markers.length - 1; i >= 0 && active < maxMarkers; i--) {
        const { at, until, position: [x, y, z], kind } = evidence.markers[i]!;
        if (tick < at || tick >= until) continue;
        const elapsed = (tick - at) / (until - at);
        const persisted = kind === 'SMOKE' || kind === 'FIRE' || kind === 'DECOY' || kind === 'BOMB';
        const opacity = persisted ? Math.min(1, (1 - elapsed) * (kind === 'FIRE' ? 12 : 4)) : 1 - elapsed;
        paint(active++, kind, x, y + height * (kind === 'SMOKE' ? .6 : .12), z,
          height * radii[kind] * (persisted || reducedMotion ? 1 : .45 + elapsed * .55), opacity * (kind === 'BOMB' ? .95 : .49),
          reducedMotion ? 0 : (tick - at) / tickRate);
      }
    },
    dispose() {
      pool.forEach(mesh => mesh.material.dispose());
      geometry.dispose();
      material.dispose();
      trailGeometry.dispose();
    },
  };
}
