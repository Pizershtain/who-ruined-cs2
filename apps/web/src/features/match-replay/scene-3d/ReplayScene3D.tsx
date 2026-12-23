import { applyMapLayers } from './map-layers.js';
import { readMapSky } from './map-sky.js';
import { useEffect, useLayoutEffect, useMemo, useRef, useState, type KeyboardEvent, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { LoadingManager } from 'three';
import { GLTFLoader } from 'three/addons/loaders/GLTFLoader.js';
import { MeshoptDecoder } from 'three/addons/libs/meshopt_decoder.module.js';
import type { MatchEvent, MatchRound, ReplayMetadata, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { replayStatesAtTick } from '../geometry.js';
import { ReplaySceneError, type MapManifest, type SceneFailure } from './asset.js';
import { readPreparedScene } from './catalog.js';
import { createReplayRenderer, disposeSceneAssets, validateSceneBudget } from './renderer.js';
import type { projectPlayerEvidence } from '../visual-evidence.js';
import { replayMotion, type ActorMotion } from './replay-actors.js';
import { sceneEvidence } from './replay-effects.js';
import type { CameraMode } from './spectator-camera.js';
import { ReplaySpectatorHud } from './ReplaySpectatorHud.js';
import './scene.css';

type Props = {
  metadata: ReplayMetadata;
  round: ReplayRoundArtifact;
  tick: number;
  playing: boolean;
  selectedPlayerId: string | null;
  binding: MatchRound | undefined;
  facts: MatchEvent[];
  playerEvidence: ReturnType<typeof projectPlayerEvidence>;
  hudStates: ReturnType<typeof replayStatesAtTick>;
  snapshots: ReadonlyMap<number, ReturnType<Props['playerEvidence']['playerAt']>>;
  onReady: (ready: boolean) => void;
  onSelect: (id: string) => void;
  visuals: ReplayRoundVisuals | null;
  showTactical: boolean;
  eventFocus: { roundId: string; id: string } | null;
  transport: ReactNode;
  timer: ReactNode;
};

async function loadAsset(map: string, demoSha: string,
  signal: AbortSignal, highQuality: boolean) {
  const { bytes, manifest } = await readPreparedScene(map, demoSha, signal, highQuality);
  signal.throwIfAborted();
  const manager = new LoadingManager().setURLModifier(url => {
    if (!url.startsWith('blob:')) throw new ReplaySceneError('bundle');
    return url;
  });
  const imported = manifest.schemaVersion === 'wrc-replay-3d-map@2';
  const gltf = await new GLTFLoader(manager).setMeshoptDecoder(MeshoptDecoder).parseAsync(bytes, '');
  const roots = [...new Set([gltf.scene, ...gltf.scenes])];
  try {
    validateSceneBudget(gltf.scene, imported);
    const releaseLayers = await applyMapLayers(gltf.scene, manifest, signal);
    try {
      const sky = await readMapSky(manifest, signal);
      return { roots, model: gltf.scene, manifest, sky, releaseLayers() { sky?.dispose(); releaseLayers(); } };
    } catch (error) { releaseLayers(); throw error; }
  }
  catch (error) {
    disposeSceneAssets(roots);
    throw error;
  }
}

type LoadState = { attempt: number; map: string | null; demoSha: string } & (
  { status: 'ready'; manifest: MapManifest } | { status: 'error'; reason: SceneFailure }
);

export default function ReplayScene3D({ metadata, round, tick, playing, selectedPlayerId, binding, facts: events, playerEvidence, hudStates, snapshots, onReady, onSelect, visuals, showTactical, eventFocus, transport, timer }: Props) {
  const { t } = useTranslation('match');
  const [highQuality, setHighQuality] = useState(false);
  const [attempt, setAttempt] = useState(0);
  const [state, setState] = useState<LoadState | null>(null);
  const [mode, setMode] = useState<CameraMode>('free');
  const [freeSpeed, setFreeSpeed] = useState(5);
  const [fov, setFov] = useState(50);
  const host = useRef<HTMLDivElement>(null);
  const renderer = useRef<ReturnType<typeof createReplayRenderer> | null>(null);
  const previous = useRef<{ id: string; tick: number } | null>(null);
  const handledFocus = useRef<Props['eventFocus']>(null);
  const demoSha = round.binding.fileSha256;
  const map = metadata.map;
  const current = state?.attempt === attempt && state.map === map && state.demoSha === demoSha ? state : null;

  useEffect(() => {
    const lifecycle = new AbortController();
    let assets: Awaited<ReturnType<typeof loadAsset>> | undefined;
    const release = () => {
      renderer.current?.dispose();
      renderer.current = null;
      if (assets) { assets.releaseLayers(); disposeSceneAssets(assets.roots); assets = undefined; }
    };
    const fail = (reason: SceneFailure) => {
      if (lifecycle.signal.aborted) return;
      release();
      onReady(false);
      setState({ status: 'error', map, demoSha, attempt, reason });
    };
    void loadAsset(map ?? '', demoSha, lifecycle.signal, highQuality).then(loaded => {
      if (lifecycle.signal.aborted || !host.current) {
        loaded.releaseLayers();
        disposeSceneAssets(loaded.roots);
        return;
      }
      assets = loaded;
      renderer.current = createReplayRenderer(host.current, loaded.model, loaded.manifest.calibration, metadata.players,
        () => fail('context'), onSelect, loaded.manifest.schemaVersion === 'wrc-replay-3d-map@2', highQuality, loaded.sky, metadata.calibration);
      setState({ status: 'ready', map, demoSha, attempt, manifest: loaded.manifest });
      onReady(true);
    }).catch((error: unknown) => fail(error instanceof ReplaySceneError ? error.reason : 'bundle'));
    return () => {
      lifecycle.abort();
      release();
    };
  }, [attempt, highQuality, demoSha, map, metadata.players, metadata.calibration, onReady, onSelect]);

  const manifest = current?.status === 'ready' ? current.manifest : null;
  const evidence = useMemo(() => manifest ? sceneEvidence(round, metadata.players, events, visuals, playerEvidence.effects, manifest.calibration) : null,
    [round, metadata.players, events, visuals, playerEvidence, manifest]);
  const states = useMemo(() => manifest ? replayStatesAtTick(round, tick, true, true, playerEvidence.observedLifeAt) : [], [manifest, round, tick, playerEvidence]);
  const moving = useMemo(() => manifest ? replayMotion(round, tick) : new Map<number, ActorMotion>(), [manifest, round, tick]);
  const playerIndex = metadata.players.findIndex(player => player.id === selectedPlayerId);
  const selected = states.find(player => player.playerIndex === playerIndex);
  const measuredAim = useMemo(() => mode === 'pov' && selected?.alive
    ? replayStatesAtTick(round, tick, false, true).find(player => player.playerIndex === playerIndex) : undefined,
    [mode, playerIndex, round, selected?.alive, tick]);
  useLayoutEffect(() => {
    const viewer = renderer.current;
    if (!viewer || !evidence) return;
    const cut = previous.current?.id !== round.round.id || Math.abs(previous.current.tick - tick) > round.tickRate / 2;
    previous.current = { id: round.round.id, tick };
    viewer.update({
      states, ...(measuredAim ? { measuredAim } : {}), selectedIndex: playerIndex, sideByTeam: binding?.sideByTeamId,
      mode, motion: moving, loadouts: new Map([...snapshots].map(([index, snapshot]) => [index, snapshot.active])),
      tick, playing, tickRate: round.tickRate, evidence, showTactical, freeSpeed, fov, cut,
    });
  }, [binding, evidence, fov, freeSpeed, measuredAim, mode, moving, playerIndex, playing, round, showTactical, snapshots, states, tick]);

  useLayoutEffect(() => {
    if (!evidence || !eventFocus || handledFocus.current === eventFocus) return;
    handledFocus.current = eventFocus;
    const point = evidence.eventLocations.get(eventFocus.id);
    if (!point) return;
    setMode('free');
    // Apply after the new camera mode has taken effect.
    const frame = requestAnimationFrame(() => renderer.current?.focus(point));
    return () => cancelAnimationFrame(frame);
  }, [evidence, eventFocus]);

  function cycle(step: number, otherTeam = false) {
    const currentPlayer = metadata.players[playerIndex];
    const candidates = otherTeam && currentPlayer
      ? metadata.players.filter(player => player.teamId !== currentPlayer.teamId) : metadata.players;
    if (!candidates.length) return;
    const currentIndex = candidates.findIndex(player => player.id === selectedPlayerId);
    const index = currentIndex < 0 ? (step < 0 ? candidates.length - 1 : 0) : (currentIndex + step + candidates.length) % candidates.length;
    onSelect(candidates[index]!.id);
  }

  function onKey(event: KeyboardEvent<HTMLElement>) {
    if (event.altKey || event.ctrlKey || event.metaKey || event.shiftKey || event.repeat || !(event.target instanceof HTMLCanvasElement)) return;
    if (event.code === 'KeyJ') cycle(-1);
    else if (event.code === 'KeyK') cycle(1);
    else if (event.code === 'KeyT') cycle(1, true);
    else return;
    event.preventDefault();
  }

  const loading = current === null;
  const ready = current?.status === 'ready';
  return <section className="replay-3d" onKeyDown={onKey}>
    <label className="replay-event-time"><input type="checkbox" checked={highQuality} onChange={event => {
      onReady(false);
      setHighQuality(event.currentTarget.checked);
      setAttempt(value => value + 1);
    }}/>{t('replay-high-quality', 'High graphics quality')}</label>
    {loading && <p className="data-note" role="status">{t('replay-3d-loading', 'Loading the 3D scene…')}</p>}
    {current?.status === 'error' && <div className="inline-alert" role="alert">
      <p>{current.reason === 'context'
        ? t('replay-3d-context', 'WebGL 2 is unavailable or the graphics context was lost.')
        : current.reason === 'secure-origin'
          ? t('replay-3d-secure-origin', 'Open this replay on localhost or HTTPS to verify the local map files.')
          : current.reason === 'missing'
            ? t('replay-3d-map-missing', 'No prepared 3D map for this demo.')
            : current.reason === 'source'
              ? t('replay-3d-load-error', 'The 3D viewer could not load. Switch to 2D to continue.')
              : t('replay-3d-invalid', 'The map files or calibration are invalid or exceed the scene limits.')}</p>
      <button type="button" className="button secondary" onClick={() => setAttempt(value => value + 1)}>{t('retry', 'Try again')}</button>
    </div>}
    {ready && <>
      <div className="replay-3d-camera" role="group" aria-label={t('replay-3d-camera', 'Camera')}>
        <button type="button" className="button secondary" aria-pressed={mode === 'free'}
          onClick={() => setMode('free')}>{t('replay-3d-free', 'Free camera')}</button>
        <button type="button" className="button secondary" aria-pressed={mode === 'follow'}
          disabled={!selectedPlayerId} onClick={() => setMode('follow')}>{t('replay-3d-follow', 'Follow player')}</button>
        <button type="button" className="button secondary" aria-pressed={mode === 'pov'}
          disabled={!selectedPlayerId} onClick={() => setMode('pov')}>{t('replay-3d-pov', 'Reconstructed POV')}</button>
        <button type="button" className="button secondary" onClick={() => {
          if (mode === 'free') renderer.current?.overview();
          else {
            setMode('free');
            requestAnimationFrame(() => renderer.current?.overview());
          }
        }}>{t('replay-3d-overview', 'Reset camera')}</button>
        {mode !== 'pov' && <label>{t('replay-3d-fov', 'Field of view')}<input type="range" min="35" max="90" value={fov}
          onChange={event => setFov(event.currentTarget.valueAsNumber)}/></label>}
        {mode === 'free' && <label>{t('replay-3d-fly-speed', 'Camera speed')}<input type="range" min="2" max="20" value={freeSpeed}
          onChange={event => setFreeSpeed(event.currentTarget.valueAsNumber)}/></label>}
      </div>
    </>}
    <div className="replay-3d-canvas" ref={host} hidden={!ready} role="group"
      aria-label={t('replay-3d-view', '3D reconstruction')} aria-busy={loading}>{timer}</div>
    {ready && <>
      {transport}
      {(mode === 'follow' && !selected || mode === 'pov' && (!measuredAim?.alive || measuredAim.yaw === null || measuredAim.pitch === null)) &&
        <p className="data-note" role="status">{t('replay-3d-target-missing', 'Camera held. The selected view has no confirmed snapshot here.')}</p>}
      <ReplaySpectatorHud metadata={metadata} binding={binding} states={hudStates} selectedIndex={playerIndex}
        snapshots={snapshots} onSelect={onSelect} onCycle={cycle}/>
      <details className="replay-3d-help">
        <summary>{t('replay-3d-controls', 'Camera controls and accuracy')}</summary>
        <p className="data-note">{t('replay-3d-camera-help', 'Drag to orbit, scroll to zoom, and right-drag to pan.')}</p>
        <p className="data-note">{t('replay-3d-keyboard', 'With the scene focused: WASD to move, Q/E to descend or rise, J/K to switch players, T to switch teams.')}</p>
        <p className="data-note">{t('replay-3d-approximation', 'Character movement and grenade effects are approximate. POV uses recorded aim at the demo sampling rate.')}</p>
      </details>
      {(current.manifest.schemaVersion === 'wrc-replay-3d-map@2' || !current.manifest.verifiedDemoSha256.includes(round.binding.fileSha256)) &&
        <p className="data-note">{t('replay-3d-revision', 'This map revision has not been verified for this demo.')}</p>}
    </>}
  </section>;
}
