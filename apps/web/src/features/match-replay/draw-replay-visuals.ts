import type { TacticalMark } from './tactical-events.js';
import { flightTrailAt, type projectGrenadeVisuals } from './visual-evidence.js';
import { drawReplayEquipmentIcon, replayEquipmentItems } from './equipment-icons.js';

const fullCircle = 2 * Math.PI;
type Point = { x: number; y: number };
type Projection = ReturnType<typeof projectGrenadeVisuals>;
type Equipment = { inventory: string[] | null; active: string | null };

const grenadeColors = {
  SMOKE: '#c4d8de', FIRE: '#ffae56', DECOY: '#ceabed', FLASH: '#f5f4ff', HE: '#ffd080',
};

function pointOnMap(point: Point, size: number): Point {
  return { x: point.x * size, y: point.y * size };
}

function disk(ctx: CanvasRenderingContext2D, { x, y }: Point, radius: number): void {
  ctx.beginPath();
  ctx.arc(x, y, radius, 0, fullCircle);
}

function glow(ctx: CanvasRenderingContext2D, center: Point, radius: number, inner: string, outer: string): void {
  const gradient = ctx.createRadialGradient(center.x, center.y, 0, center.x, center.y, radius);
  gradient.addColorStop(0, inner);
  gradient.addColorStop(1, outer);
  ctx.fillStyle = gradient;
  disk(ctx, center, radius);
  ctx.fill();
}

function smokeCloud(ctx: CanvasRenderingContext2D, center: Point, radius: number, opacity: number): void {
  ctx.globalAlpha = opacity;
  glow(ctx, center, radius, '#a8b4bcea', '#9aacb300');
  ctx.globalAlpha = opacity * .48;
  glow(ctx, { x: center.x + radius * .19, y: center.y - radius * .16 }, radius * .71, '#d5dfe2', '#82959a00');
}

export function drawGrenadeVisuals(
  ctx: CanvasRenderingContext2D, projection: Projection, marks: readonly TacticalMark[],
  tick: number, tickRate: number, size: number, reduceMotion: boolean,
) {
  const overlays: { center: Point; radius: number; color: string; amount: number }[] = [];
  ctx.save();
  for (const effect of projection.effects) {
    if (tick < effect.tick || tick >= effect.endTick) continue;
    const center = pointOnMap(effect.position, size);
    const age = (tick - effect.tick) / tickRate;
    const remaining = (effect.endTick - tick) / tickRate;
    if (effect.kind === 'SMOKE') {
      const opacity = Math.min(1, .42 + age / .55, remaining / 1.5);
      const radius = Math.max(10, size * .036) * Math.min(1, .75 + age * .45);
      smokeCloud(ctx, center, radius, opacity);
      overlays.push({ center, radius: radius * .77, color: '#adb8bd', amount: opacity * .8 });
    } else if (effect.kind === 'FIRE') {
      const opacity = Math.min(1, remaining / .4);
      const radius = Math.max(7, size * .018);
      ctx.globalAlpha = opacity;
      glow(ctx, center, radius * 1.15, '#ff7b33d8', '#d9571700');
      ctx.fillStyle = '#ffb249';
      for (let i = -1; i <= 1; i++) {
        const x = center.x + i * radius * .4;
        const y = center.y + radius * .32;
        const flicker = reduceMotion ? 0 : Math.sin(age * 13 + i * 2) * .13;
        const height = radius * (.87 - Math.abs(i) * .25 + flicker);
        ctx.beginPath();
        ctx.moveTo(x - radius * .21, y);
        ctx.quadraticCurveTo(x - radius * .26, y - height * .65, x + radius * .12, y - height);
        ctx.quadraticCurveTo(x + radius * .05, y - height * .53, x + radius * .22, y - height * .28);
        ctx.quadraticCurveTo(x + radius * .25, y + radius * .13, x - radius * .21, y);
        ctx.fill();
      }
      overlays.push({ center, radius: radius * .67, color: '#ff963f', amount: opacity * .78 });
    } else {
      ctx.globalAlpha = Math.min(1, remaining * 4);
      ctx.fillStyle = grenadeColors.DECOY;
      disk(ctx, center, 2.4);
      ctx.fill();
      for (let i = 0; !reduceMotion && i < 5; i++) {
        const progress = (age * 2.3 + i * .16) % 1;
        const angle = i * 2.4 + Math.floor(age * 2.3 + i * .16) * .72;
        const distance = 3 + progress * 9;
        ctx.globalAlpha = (1 - progress) * Math.min(1, remaining * 4);
        disk(ctx, { x: center.x + Math.cos(angle) * distance, y: center.y + Math.sin(angle) * distance }, 1);
        ctx.fill();
      }
    }
  }
  ctx.lineCap = 'round';
  ctx.lineWidth = 1.75;
  for (const flight of projection.flights) {
    ctx.strokeStyle = grenadeColors[flight.kind];
    for (const segment of flightTrailAt(flight, tick, tickRate)) {
      ctx.globalAlpha = segment.alpha * .86;
      ctx.beginPath();
      ctx.moveTo(segment.start.x * size, segment.start.y * size);
      ctx.lineTo(segment.end.x * size, segment.end.y * size);
      ctx.stroke();
    }
  }
  for (const mark of marks) {
    const seconds = (tick - mark.tick) / tickRate;
    const center = pointOnMap(mark.point, size);
    if (mark.kind === 'FLASH_DETONATE') {
      const progress = seconds / .7;
      if (progress >= 1) continue;
      ctx.globalAlpha = (1 - progress) * (reduceMotion ? .58 : .9);
      const radius = Math.max(13, size * .038) * (reduceMotion ? .75 : .66 + progress * .53);
      glow(ctx, center, radius, '#ffffff', '#ffffff00');
      ctx.strokeStyle = '#f7f8ff';
      ctx.lineWidth = 1;
      disk(ctx, center, radius * .55);
      ctx.stroke();
    } else {
      const effectKind = mark.kind === 'SMOKE_DETONATE' ? 'SMOKE' : mark.kind === 'INFERNO_START' ? 'FIRE' : null;
      if (mark.kind === 'INFERNO_EXPIRE' || (effectKind && projection.effects.some(effect => effect.kind === effectKind && effect.tick === mark.tick
        && effect.position.x === mark.point.x && effect.position.y === mark.point.y))) continue;
      if (mark.kind === 'SMOKE_DETONATE') {
        // Historical rounds can confirm deployment without recording how long the cloud lasted.
        smokeCloud(ctx, center, Math.max(9, size * .029), (1 - seconds / 1.25) * .7);
        continue;
      }
      ctx.globalAlpha = Math.max(0, 1 - seconds / .75);
      ctx.strokeStyle = effectKind ? grenadeColors[effectKind] : grenadeColors.HE;
      ctx.lineWidth = 1.35;
      disk(ctx, center, 5 + (reduceMotion ? 0 : seconds * 7));
      ctx.stroke();
    }
  }
  ctx.restore();
  return overlays;
}

export function drawPlayerAvatar(
  ctx: CanvasRenderingContext2D, center: Point, color: string, radius: number, mark: string,
  alive: boolean, selected: boolean,
  hp: number | null, blindRatio: number, overlays: ReturnType<typeof drawGrenadeVisuals>,
): void {
  const { x, y } = center;
  if (!alive) {
    ctx.save();
    ctx.beginPath(); ctx.roundRect(x - radius, y - radius, radius * 2, radius * 2, 3);
    ctx.fillStyle = '#595654'; ctx.fill();
    ctx.strokeStyle = selected ? '#fff1da' : '#292523'; ctx.lineWidth = selected ? 2 : 1; ctx.stroke();
    ctx.font = `700 ${Math.round(radius * 1.3)}px Inter, sans-serif`;
    ctx.fillStyle = '#ece4db'; ctx.textAlign = 'center'; ctx.textBaseline = 'middle';
    ctx.fillText(mark, x, y, radius * 1.6); ctx.restore();
    return;
  }
  disk(ctx, center, radius);
  ctx.fillStyle = '#211c18';
  ctx.fill();
  if (alive) {
    ctx.save();
    ctx.clip();
    ctx.fillStyle = color;
    ctx.globalAlpha = hp === null ? .29 : 1;
    const height = radius * 2 * (hp === null ? 1 : hp / 100);
    ctx.fillRect(x - radius, y + radius - height, radius * 2, height);
    for (const overlay of overlays) {
      if (Math.hypot(x - overlay.center.x, y - overlay.center.y) > overlay.radius) continue;
      ctx.fillStyle = overlay.color;
      ctx.globalAlpha = overlay.amount * .19;
      ctx.fillRect(x - radius, y - radius, radius * 2, radius * 2);
      ctx.globalAlpha = overlay.amount;
      ctx.fillRect(x - radius, y + radius - height, radius * 2, height);
    }
    // Keep the health fill visible around a high-contrast monogram.
    ctx.globalAlpha = 1;
    disk(ctx, center, radius - (radius > 13 ? 3.5 : 2));
    ctx.fillStyle = '#16161b';
    ctx.fill();
    ctx.font = `700 ${Math.max(10, Math.round(radius * .84))}px Inter, sans-serif`;
    ctx.textAlign = 'center';
    ctx.textBaseline = 'middle';
    ctx.fillStyle = color;
    ctx.fillText(mark, x, y + .5, radius * 1.3);
    ctx.restore();
    disk(ctx, center, radius - .75);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = color;
    ctx.stroke();
  }
  disk(ctx, center, radius);
  ctx.lineWidth = 1.7;
  ctx.strokeStyle = '#120d0a';
  ctx.stroke();
  if (selected) {
    disk(ctx, center, radius + 4);
    ctx.lineWidth = 1.5;
    ctx.strokeStyle = '#fff1da';
    ctx.stroke();
  }
  if (alive && blindRatio > 0) {
    const ring = radius + (selected ? 7 : 4);
    disk(ctx, center, ring);
    ctx.lineWidth = 3.5;
    ctx.strokeStyle = '#181b22';
    ctx.stroke();
    ctx.beginPath();
    ctx.arc(x, y, ring, -Math.PI / 2, -Math.PI / 2 + fullCircle * blindRatio);
    ctx.lineWidth = 2.2;
    ctx.strokeStyle = '#fbfaff';
    ctx.lineCap = 'round';
    ctx.stroke();
    ctx.lineCap = 'butt';
  }
}

export type ChipBounds = { x: number; y: number; w: number; h: number };

export function placeEquipmentChip(point: Point, bounds: readonly ChipBounds[], size: number, width: number, selected: boolean): ChipBounds | null {
  const height = 18;
  if (width + 4 > size || height + 4 > size) return null;
  const above = selected ? 38 : 24;
  for (const offset of [-above, -above - 16, -above - 32, 24]) {
    const y = Math.max(2, Math.min(size - height - 2, point.y + offset - height / 2));
    for (const shift of [0, -width * .75, width * .75, -width * 1.5, width * 1.5]) {
      const x = Math.max(2, Math.min(size - width - 2, point.x - width / 2 + shift));
      if (!bounds.some(box => box.x < x + width + 2 && box.x + box.w + 2 > x
        && box.y < y + height + 2 && box.y + box.h + 2 > y)) return { x, y, w: width, h: height };
    }
  }
  return null;
}

export function drawEquipmentChip(
  ctx: CanvasRenderingContext2D, point: Point, gear: Equipment, bounds: ChipBounds[], size: number, selected: boolean, radius: number,
): void {
  const available = replayEquipmentItems(gear).slice(0, size < 360 ? 3 : 5);
  const iconSize = 14;
  const gap = 2;
  for (let count = available.length; count > 0; count--) {
    const box = placeEquipmentChip(point, bounds, size, 6 + count * (iconSize + gap) - gap, selected);
    if (!box) continue;
    const { x, y, w, h } = box;
    bounds.push(box);
    ctx.save();
    const center = x + w / 2;
    if (Math.abs(center - point.x) > w / 3 || y > point.y) {
      const anchorY = y > point.y ? y : y + h;
      const endX = Math.max(x + 4, Math.min(x + w - 4, point.x));
      ctx.beginPath();
      const direction = Math.atan2(anchorY - point.y, endX - point.x);
      ctx.moveTo(point.x + Math.cos(direction) * radius, point.y + Math.sin(direction) * radius);
      ctx.lineTo(endX, anchorY);
      ctx.lineWidth = 1;
      ctx.strokeStyle = '#f1e3c370';
      ctx.stroke();
    }
    ctx.beginPath();
    ctx.roundRect(x, y, w, h, 4);
    ctx.fillStyle = '#100d0beb';
    ctx.fill();
    ctx.lineWidth = 1;
    ctx.strokeStyle = available[0]?.active ? '#f1e3c35c' : '#a69e9480';
    ctx.stroke();
    for (let index = 0; index < count; index++) {
      const item = available[index]!;
      ctx.fillStyle = item.active ? '#ffffff' : '#a59d92';
      drawReplayEquipmentIcon(ctx, item.icon, x + 3 + index * (iconSize + gap), y + 2, iconSize);
    }
    ctx.restore();
    return;
  }
}
