import { useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import type { MatchRound, ReplayMetadata, ReplayRadarCalibration, ReplayRadarLayer, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { type PresentedReplayState, isOnRadarLayer, worldToRadar } from './geometry.js';
import type { TacticalMark } from './tactical-events.js';
import { projectGrenadeVisuals, type projectPlayerEvidence } from './visual-evidence.js';
import { drawEquipmentChip, drawGrenadeVisuals, drawPlayerAvatar, type ChipBounds } from './draw-replay-visuals.js';
import { bombCarrier, type bombAt } from './bomb-history.js';
import { inventoryBombCarrier, preloadEquipmentImages } from './equipment-icons.js';
import { positionPortraits, useReplayAvatars } from './replay-avatars.js';

function pointerOnCanvas(canvas: HTMLCanvasElement, clientX: number, clientY: number) {
  const bounds = canvas.getBoundingClientRect();
  return { x: (clientX - bounds.left) / bounds.width, y: (clientY - bounds.top) / bounds.height };
}

export function ReplayCanvas({ metadata, calibration, layer, round, tick, selectedPlayerId, onSelect, states, label, marks, evidence, snapshots, binding, bomb, visuals, showTactical }: {
  metadata: ReplayMetadata;
  calibration: ReplayRadarCalibration;
  layer: ReplayRadarLayer;
  round: ReplayRoundArtifact;
  tick: number;
  selectedPlayerId: string | null;
  onSelect: (playerId: string) => void;
  states: PresentedReplayState[];
  label: string;
  marks?: readonly TacticalMark[];
  evidence: ReturnType<typeof projectPlayerEvidence>;
  snapshots: ReadonlyMap<number, ReturnType<ReturnType<typeof projectPlayerEvidence>['playerAt']>>;
  binding: MatchRound | undefined;
  bomb?: ReturnType<typeof bombAt>;
  visuals?: ReplayRoundVisuals | null;
  showTactical?: boolean;
}) {
  const { t } = useTranslation('match');
  const avatars = useReplayAvatars(metadata.players, binding);
  const [attempt, setAttempt] = useState(0);
  const [asset, setAsset] = useState<{ url: string; image: HTMLImageElement | null; failed: boolean } | null>(null);
  const image = asset?.url === layer.imageUrl ? asset.image : null;
  const failed = asset?.url === layer.imageUrl && asset.failed;
  useEffect(() => {
    let cancelled = false;
    preloadEquipmentImages();
    const bitmap = new Image();
    setAsset(null);
    bitmap.onload = () => {
      if (cancelled) return;
      const valid = bitmap.naturalWidth === bitmap.naturalHeight && [1024, 2048].includes(bitmap.naturalWidth);
      setAsset({ url: layer.imageUrl, image: valid ? bitmap : null, failed: !valid });
    };
    bitmap.onerror = () => { if (!cancelled) setAsset({ url: layer.imageUrl, image: null, failed: true }); };
    bitmap.src = layer.imageUrl;
    return () => { cancelled = true; bitmap.onload = null; bitmap.onerror = null; };
  }, [attempt, layer.imageUrl]);
  const canvasRef = useRef<HTMLCanvasElement>(null);
  const [canvasSize, setCanvasSize] = useState(0);
  const [pointer, setPointer] = useState<{ x: number; y: number } | null>(null);
  const projection = useMemo(() => projectGrenadeVisuals(visuals?.flights ?? [], evidence.effects, calibration, layer), [visuals, evidence, calibration, layer]);
  const size = canvasSize || 280;
  const avatarRadius = size < 480 ? 8.5 : 11.5;
  const points = useMemo(() => positionPortraits(states.flatMap(state => {
    if (state.x === null || state.y === null || !isOnRadarLayer(state.z, layer, calibration.layers.length > 1)) return [];
    const player = metadata.players[state.playerIndex];
    const avatar = avatars[state.playerIndex];
    if (!player || !avatar) return [];
    const point = worldToRadar(calibration, state.x, state.y);
    if (point.x < 0 || point.x > 1 || point.y < 0 || point.y > 1) return [];
    const selected = player.id === selectedPlayerId;
    const radius = state.alive ? avatarRadius + (selected ? 2 : 0) : size < 480 ? 6.5 : 8.5;
    return [{ state, player, avatar, point, selected, radius }];
  }), size), [avatarRadius, avatars, calibration, layer, metadata.players, selectedPlayerId, size, states]);
  function nearestPlayer(at: { x: number; y: number }) {
    let nearest: (typeof points)[number] | null = null;
    let radius = 16;
    for (const candidate of points) {
      const distance = Math.hypot(candidate.center.x - at.x * size, candidate.center.y - at.y * size);
      if (distance >= radius) continue;
      nearest = candidate;
      radius = distance;
    }
    return nearest;
  }
  const hovered = pointer && image ? nearestPlayer(pointer) : null;
  useEffect(() => { setPointer(null); }, [round, layer.id]);
  useEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas) return;
    const update = () => setCanvasSize(Math.max(1, Math.floor(canvas.getBoundingClientRect().width)));
    update();
    const observer = new ResizeObserver(update);
    observer.observe(canvas);
    return () => observer.disconnect();
  }, []);
  // Paint fractional playback positions before the browser presents this frame.
  useLayoutEffect(() => {
    const canvas = canvasRef.current;
    if (!canvas || !image) return;
    const context = canvas.getContext('2d');
    if (!context) return;
    const draw = () => {
      const cssSize = canvasSize || 280;
      const ratio = Math.min(window.devicePixelRatio || 1, 2);
      const pixels = Math.floor(cssSize * ratio);
      if (canvas.width !== pixels || canvas.height !== pixels) { canvas.width = pixels; canvas.height = pixels; }
      context.setTransform(ratio, 0, 0, ratio, 0, 0);
      context.fillStyle = '#100d0b';
      context.fillRect(0, 0, cssSize, cssSize);
      context.drawImage(image, 0, 0, cssSize, cssSize);
      const theme = getComputedStyle(canvas);
      const overlays = showTactical ? drawGrenadeVisuals(context, projection, marks ?? [], tick, round.tickRate, cssSize,
        window.matchMedia('(prefers-reduced-motion: reduce)').matches) : [];
      const colors = ['--team-a', '--team-b'].map(key => theme.getPropertyValue(key).trim());
      const displayed = points.map(candidate => ({ ...candidate,
        color: colors[metadata.teams.findIndex(team => team.id === candidate.player.teamId)] ?? theme.getPropertyValue('--text-2').trim(),
        equipment: snapshots.get(candidate.state.playerIndex)!,
      })).sort((a, b) => Number(a.selected) - Number(b.selected) || Number(a.state.alive) - Number(b.state.alive));
      const boxes: ChipBounds[] = displayed.map(({ center, radius, selected }) => {
        const space = radius + (selected ? 5 : 1);
        return { x: center.x - space, y: center.y - space, w: space * 2, h: space * 2 };
      });
      for (const { center, point, color } of displayed) {
        const x = point.x * cssSize, y = point.y * cssSize;
        if (Math.hypot(x - center.x, y - center.y) < 1) continue;
        context.beginPath(); context.moveTo(x, y); context.lineTo(center.x, center.y);
        context.strokeStyle = '#16161b'; context.lineWidth = 3; context.stroke();
        context.strokeStyle = color; context.lineWidth = 1.5; context.stroke();
      }
      for (const { state, avatar, center, equipment, selected, radius, color } of displayed) {
        if (state.yaw !== null && state.alive) {
          context.save(); context.translate(center.x, center.y); context.rotate(-state.yaw * Math.PI / 180);
          const edge = radius + (selected ? 6 : 2);
          context.beginPath(); context.moveTo(edge, -5); context.lineTo(edge + 7, 0); context.lineTo(edge, 5);
          context.closePath(); context.fillStyle = color; context.fill();
          context.strokeStyle = '#16161b'; context.lineWidth = 1.25; context.stroke(); context.restore();
        }
        drawPlayerAvatar(context, center, color, radius, avatar.mark, state.alive, selected, equipment.hp,
          showTactical ? equipment.blindRatio : 0, overlays);
      }
      for (const { center, point, color } of displayed) {
        const x = point.x * cssSize, y = point.y * cssSize;
        if (Math.hypot(x - center.x, y - center.y) < 1) continue;
        context.beginPath(); context.arc(x, y, 2.5, 0, Math.PI * 2);
        context.fillStyle = color; context.fill(); context.strokeStyle = '#16161b'; context.lineWidth = 1; context.stroke();
      }
      const selected = displayed.find(item => item.selected);
      if (selected) {
        const { x, y } = selected.center;
        const { player, avatar, radius } = selected;
        const caption = avatar.side ? `\u2068${player.displayName}\u2069 · ${avatar.side}` : player.displayName;
        context.font = '600 12px Inter, sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
        const width = Math.min(cssSize - 8, context.measureText(caption).width + 16);
        const labelX = Math.max(width / 2 + 4, Math.min(cssSize - width / 2 - 4, x));
        const top = y - radius - 34;
        const labelY = top < 4 ? y + radius + 10 : top;
        context.beginPath(); context.roundRect(labelX - width / 2, labelY, width, 24, 5);
        context.fillStyle = 'rgba(10, 8, 7, .92)'; context.fill();
        context.fillStyle = '#fff4e6'; context.fillText(caption, labelX, labelY + 12, width - 16);
        boxes.push({ x: labelX - width / 2, y: labelY, w: width, h: 24 });
      }
      // Paint after portraits so a player standing over the objective cannot hide it.
      const carrierId = bombCarrier(bomb ?? null);
      const inventoryCarrier = bomb ? null : inventoryBombCarrier(snapshots);
      const carrier = displayed.find(item => item.state.alive
        && (item.player.id === carrierId || item.state.playerIndex === inventoryCarrier));
      const site = bomb?.position;
      const point = site && isOnRadarLayer(site.z, layer, calibration.layers.length > 1)
        ? worldToRadar(calibration, site.x, site.y) : null;
      const marker = carrier ? { x: carrier.center.x + carrier.radius + 9, y: carrier.center.y + carrier.radius }
        : point && point.x >= 0 && point.x <= 1 && point.y >= 0 && point.y <= 1
          ? { x: point.x * cssSize, y: point.y * cssSize } : null;
      if (marker) {
        const x = Math.max(13, Math.min(cssSize - 13, marker.x));
        const y = Math.max(10, Math.min(cssSize - 10, marker.y));
        context.beginPath(); context.roundRect(x - 12, y - 9, 24, 18, 3);
        context.fillStyle = theme.getPropertyValue('--accent').trim(); context.fill();
        context.strokeStyle = '#16161b'; context.lineWidth = 1.5; context.stroke();
        context.font = '800 11px Inter, sans-serif'; context.textAlign = 'center'; context.textBaseline = 'middle';
        context.fillStyle = '#16161b'; context.fillText('C4', x, y);
        boxes.push({ x: x - 12, y: y - 9, w: 24, h: 18 });
      }
      if (selected?.state.alive) drawEquipmentChip(context, selected.center, selected.equipment, boxes, cssSize, true, selected.radius);
      for (const item of displayed) {
        if (item.state.alive && item !== selected) drawEquipmentChip(context, item.center, item.equipment, boxes, cssSize, false, item.radius);
      }
    };
    draw();
  }, [bomb, calibration, layer, metadata.teams, canvasSize, snapshots, image, marks, points, projection, round.tickRate, selectedPlayerId, showTactical, tick]);
  return <div className="replay-map-surface" aria-busy={!image && !failed}>
    <canvas ref={canvasRef} className={hovered ? 'replay-canvas has-hovered-player' : 'replay-canvas'} role="img" aria-label={label}
      style={{ visibility: image ? 'visible' : 'hidden' }}
      onPointerMove={event => setPointer(pointerOnCanvas(event.currentTarget, event.clientX, event.clientY))}
      onPointerLeave={() => setPointer(null)} onPointerCancel={() => setPointer(null)}
      onClick={event => {
        if (!image) return;
        const player = nearestPlayer(pointerOnCanvas(event.currentTarget, event.clientX, event.clientY));
        if (player) onSelect(player.player.id);
      }}/>
    {hovered && hovered.player.id !== selectedPlayerId && <div className="replay-player-tooltip" role="tooltip" style={{
      left: `${Math.max(25, Math.min(75, hovered.center.x / size * 100))}%`,
      ...(hovered.center.y / size < .5 ? { top: `calc(${hovered.center.y / size * 100}% + ${avatarRadius + 6}px)` }
        : { bottom: `calc(${(1 - hovered.center.y / size) * 100}% + ${avatarRadius + 6}px)` }),
    }}><bdi>{hovered.player.displayName}</bdi>{hovered.avatar.side && <> · <bdi>{hovered.avatar.side}</bdi></>}</div>}
    {image && points.length === 0 && <p className="wr-no-points">{t('replay-no-positions', 'No coordinates for this frame on this level.')}</p>}
    {!image && <div className="replay-map-placeholder" role="status">{failed ? <><p>{t('replay-map-load-error', 'Could not load the map image.')}</p><button type="button" className="button secondary" onClick={() => setAttempt(value => value + 1)}>{t('retry', 'Try again')}</button></> : <><Skeleton className="replay-skeleton"/><span>{t('replay-loading', 'Loading 2D reconstruction…')}</span></>}</div>}
  </div>;
}
