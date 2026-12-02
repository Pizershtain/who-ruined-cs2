import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData, ReplayEventKind, ReplayMetadata, ReplayRadarCalibration, ReplayRadarLayer, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { useReplayMetadata, useReplayRound } from './queries.js';
import { errorMessage } from '../../shared/messages.js';
import { demoBuild } from '../../shared/env.js';
import { ReplayCanvas } from './ReplayCanvas.js';
import { ReplayKillFeed } from './ReplayKillFeed.js';
import { ReplayTacticalNotices, tacticalEventLabel } from './ReplayTacticalNotices.js';
import { Icon } from '../../shared/ui/Icon.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import { countReplayEventsAtTick, elapsedReplaySeconds, eventFitsRound, eventReplayTick, orderedReplayEvents, replayPath, visibleReplayRange } from './playback.js';
import { useReplayPlayback } from './useReplayPlayback.js';
import { activeTacticalEvents, roundTacticalEvents, tacticalAppearance, tacticalMarks } from './tactical-events.js';
import { replayLookahead, startReplayPrefetch } from './round-cache.js';

const speeds = [0.5, 1, 2, 4] as const;
type Speed = typeof speeds[number];
type ReplayMode = '2D' | '3D';
const ReplayScene3D = lazy(() => import('./scene-3d/ReplayScene3D.js'));

class SceneBoundary extends Component<{ children: ReactNode; fallback: ReactNode }, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() { return { failed: true }; }

  render() { return this.state.failed ? this.props.fallback : this.props.children; }
}

function eventTitle(kind: ReplayEventKind, t: ReturnType<typeof useTranslation>['t']): string {
  if (kind === 'BOMB_PLANTED') return t('recorded-plant', { ns: 'translation', defaultValue: 'Bomb planted' });
  if (kind === 'BOMB_DEFUSED') return t('recorded-defuse', { ns: 'translation', defaultValue: 'Bomb defused' });
  return t('recorded-kill', { ns: 'translation', defaultValue: 'Recorded elimination' });
}

type ReplayProps = {
  matchId: string;
  initialRoundId?: string | null;
  focusTick?: number | null;
  highlightedPlayerId?: string | null;
  compact?: boolean;
  tacticalMatch?: MatchData | undefined;
};

function UnsupportedRadar() {
  const { t } = useTranslation('match');
  return <div className="panel empty-state replay-empty"><Icon name="info"/>
    <h3>{t('replay-map-unsupported', 'This map is not supported yet')}</h3>
    <p>{t('replay-map-unsupported-note', 'Stored coordinates are not shown without a verified map calibration.')}</p>
  </div>;
}

export function MatchReplay({ matchId, initialRoundId = null, focusTick = null, highlightedPlayerId = null, compact = false, tacticalMatch }: ReplayProps) {
  const { t } = useTranslation('match');
  const query = useReplayMetadata(matchId);
  const metadata = query.data;
  if (!metadata && query.error) return <div className="inline-alert" role="status"><Icon name="warning"/><p>{errorMessage(query.error, t)}</p><button type="button" className="button secondary" onClick={() => void query.refetch()}>{t('retry', 'Try again')}</button></div>;
  if (!metadata) return <div className="panel replay-shell replay-loading" role="status"><Skeleton className="replay-skeleton"/><span>{t('replay-loading', 'Loading 2D reconstruction…')}</span></div>;
  if (metadata.availability === 'REPLAY_UNAVAILABLE') return <div className="panel empty-state replay-empty"><Icon name="info"/><h3>{t('replay-unavailable', '2D reconstruction is unavailable')}</h3><p>{t('replay-unavailable-note', 'This match was processed before coordinate snapshots were stored. Movement is not inferred from statistics.')}</p></div>;
  const radar = metadata.calibration && 'layers' in metadata.calibration ? metadata.calibration : null;
  if (!radar && (compact || !metadata.map)) return <UnsupportedRadar/>;
  const rounds = metadata.rounds.filter(round => round.sampleCount > 0 && round.endTick >= round.startTick);
  const initialRound = rounds.find(round => round.id === initialRoundId) ?? rounds[0];
  if (!initialRound) return <div className="panel empty-state replay-empty"><Icon name="info"/><h3>{t('replay-title', '2D reconstruction')}</h3><p>{t('no-rounds', 'No rounds available.')}</p></div>;
  const startAt = initialRound.id === initialRoundId && focusTick !== null && eventFitsRound(focusTick, initialRound) ? focusTick : null;
  const playerId = metadata.players.some(player => player.id === highlightedPlayerId) ? highlightedPlayerId : null;
  return <AvailableReplay key={JSON.stringify([matchId, initialRoundId, focusTick, highlightedPlayerId])} metadata={metadata}
    calibration={radar} rounds={rounds} initialRoundId={initialRound.id} initialTick={startAt}
    initialPlayerId={playerId} compact={compact} tacticalMatch={tacticalMatch}/>;
}

function AvailableReplay({ metadata, calibration, rounds, initialRoundId, initialTick, initialPlayerId, compact, tacticalMatch }: {
  metadata: ReplayMetadata;
  calibration: ReplayRadarCalibration | null;
  rounds: ReplayMetadata['rounds'];
  initialRoundId: string;
  initialTick: number | null;
  initialPlayerId: string | null;
  compact: boolean;
  tacticalMatch: MatchData | undefined;
}) {
  const { t, i18n } = useTranslation('match');
  const [selection, setSelection] = useState({ id: initialRoundId, tick: initialTick });
  const roundInfo = rounds.find(item => item.id === selection.id) ?? rounds[0]!;
  const roundIndex = rounds.indexOf(roundInfo);
  const roundQuery = useReplayRound(metadata.matchId, roundInfo.id);
  const roundData = roundQuery.data;
  const [lastRound, setLastRound] = useState(roundData);
  if (roundData && roundData !== lastRound) setLastRound(roundData);
  const displayed = roundData ?? lastRound;
  const round = displayed?.replay;
  const client = useQueryClient();
  const ready = !!roundData;
  useEffect(() => {
    if (!ready || compact) return;
    const prefetch = startReplayPrefetch(client, metadata.matchId, rounds, roundIndex, replayLookahead(navigator));
    return prefetch.cancel;
  }, [client, compact, metadata.matchId, roundIndex, rounds, ready]);
  const [selectedPlayerId, setSelectedPlayerId] = useState(initialPlayerId);
  const [speed, setSpeed] = useState<Speed>(1);
  const [layerId, setLayerId] = useState('default');
  const [showTime, setShowTime] = useState(false);
  const [showTactical, setShowTactical] = useState(true);
  const [mode, setMode] = useState<ReplayMode>('2D');
  const numbers = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const layers = useMemo(() => [...(calibration?.layers ?? [])].sort((a, b) => (b.minZ ?? 0) - (a.minZ ?? 0)), [calibration]);
  const layer = layers.find(item => item.id === layerId) ?? layers[0] ?? null;
  const selectRound = (id: string) => setSelection({ id, tick: null });
  const togglePlayer = (id: string) => setSelectedPlayerId(current => current === id ? null : id);
  const focusTick = round?.round.id === initialRoundId && (selection.id !== initialRoundId || selection.tick !== null)
    ? initialTick : null;

  return <section className={`panel replay-shell ${compact ? 'compact' : 'replay-full'}`} aria-live="off">
    {compact && <div className="replay-heading"><div><p className="eyebrow">{t('replay-eyebrow', 'Recorded coordinates')}</p><h2>{t('replay-title', '2D reconstruction')}</h2></div></div>}
    {!compact && metadata.map && <p className="eyebrow"><bdi>{metadata.map}</bdi></p>}
    <p className="data-note">{t('replay-accuracy-note', 'Positions are sampled from the demo and smoothly connected only between adjacent verified snapshots. This is not frame-accurate video.')}</p>
    <div className="replay-toolbar">
      <div className="replay-round-picker">
        {!compact && <button type="button" className="button secondary replay-round-step" aria-label={t('replay-prev-round', 'Previous round')} disabled={roundIndex === 0} onClick={() => selectRound(rounds[roundIndex - 1]!.id)}><Icon name="back" size={18}/></button>}
        <label className="select-label"><span>{compact ? t('replay-round', 'Round')
          : t('replay-round-position', 'Round {{round}} of {{total}}', { round: numbers.format(roundInfo.ordinal), total: numbers.format(metadata.rounds.length) })}</span>
          <select value={roundInfo.id} onChange={event => selectRound(event.target.value)}>{metadata.rounds.map(item => <option key={item.id} value={item.id} disabled={item.sampleCount === 0 || item.endTick < item.startTick}>{t('round-label', 'Round {{round}}', { round: numbers.format(item.ordinal) })}</option>)}</select>
        </label>
        {!compact && <button type="button" className="button secondary replay-round-step" aria-label={t('replay-next-round', 'Next round')} disabled={roundIndex === rounds.length - 1} onClick={() => selectRound(rounds[roundIndex + 1]!.id)}><Icon name="arrow" size={18}/></button>}
      </div>
      <label className="select-label"><span>{t('replay-player', 'Highlight player')}</span><select value={selectedPlayerId ?? ''} onChange={event => setSelectedPlayerId(event.target.value || null)}><option value="">{t('replay-all-players', 'All players')}</option>{metadata.players.map(player => <option key={player.id} value={player.id}>{player.displayName}</option>)}</select></label>
      <label className="replay-event-time"><input type="checkbox" checked={showTime} onChange={event => setShowTime(event.target.checked)}/>{t('replay-show-event-time', 'Show event times from playback start')}</label>
      <label className="replay-event-time replay-tactics-toggle"><input type="checkbox" checked={showTactical} onChange={event => setShowTactical(event.target.checked)}/>{t('replay-tactical-events', 'Tactical events')}</label>
    </div>
    {mode === '2D' && layer && layers.length > 1 && <div className="replay-map-levels">{layers.map((item, index) => <button type="button" className="button secondary" key={item.id} aria-pressed={item.id === layer.id} onClick={() => setLayerId(item.id)}>{t('replay-map-level', 'Map level {{level}}', { level: numbers.format(layers.length - index) })}</button>)}<p className="data-note">{t('replay-map-level-note', 'Only players with a known height on this level are shown.')}</p></div>}
    {!ready && (roundQuery.error ? <div className="inline-alert" role="status"><Icon name="warning"/><p>{errorMessage(roundQuery.error, t)}</p><button type="button" className="button secondary" onClick={() => void roundQuery.refetch()}>{t('retry', 'Try again')}</button></div>
      : <div className="replay-stage replay-loading" role="status"><Skeleton className="replay-skeleton"/><span>{t('replay-round-loading', 'Loading round coordinates…')}</span></div>)}
    {round && <div hidden={!ready}><ReplayRoundView metadata={metadata} calibration={calibration} layer={layer}
          round={round} focusTick={focusTick} selectedPlayerId={selectedPlayerId} togglePlayer={togglePlayer}
          speed={speed} setSpeed={setSpeed} showTime={showTime} compact={compact} tacticalMatch={tacticalMatch}
          visuals={displayed.visuals} showTactical={showTactical}
          mode={mode} setMode={setMode} roundReady={ready} selectPlayer={setSelectedPlayerId}/></div>}
  </section>;
}

function ReplayRoundView({ metadata, calibration, layer, round, focusTick, selectedPlayerId, togglePlayer, speed, setSpeed, showTime, compact, tacticalMatch, visuals, showTactical, mode, setMode, roundReady, selectPlayer }: {
  metadata: ReplayMetadata;
  calibration: ReplayRadarCalibration | null;
  layer: ReplayRadarLayer | null;
  round: ReplayRoundArtifact;
  focusTick: number | null;
  selectedPlayerId: string | null;
  togglePlayer: (id: string) => void;
  speed: Speed;
  setSpeed: (speed: Speed) => void;
  showTime: boolean;
  compact: boolean;
  tacticalMatch: MatchData | undefined;
  visuals: ReplayRoundVisuals | null;
  showTactical: boolean;
  mode: ReplayMode;
  setMode: (mode: ReplayMode) => void;
  roundReady: boolean;
  selectPlayer: (id: string) => void;
}) {
  const { t, i18n } = useTranslation('match');
  const { startTick, endTick } = visibleReplayRange(round.round);
  const [sceneReady, setSceneReady] = useState(false);
  const [eventFocus, setEventFocus] = useState<{ roundId: string; id: string } | null>(null);
  const canPlay = roundReady && (mode === '2D' ? layer !== null : sceneReady);
  const { tick, playing, seek, toggle } = useReplayPlayback({ startTick, endTick, tickRate: round.tickRate }, focusTick, speed, !compact, canPlay, round.round.id);
  function chooseMode(next: ReplayMode) {
    if (mode === next) return;
    setSceneReady(false);
    setEventFocus(null);
    setMode(next);
  }
  const events = useMemo(() => orderedReplayEvents(round).filter(event => event.tick >= startTick), [round, startTick]);
  const tacticalEvents = useMemo(() => roundTacticalEvents(tacticalMatch, round), [tacticalMatch, round]);
  const activeTactics = showTactical ? activeTacticalEvents(tacticalEvents, tick, round.tickRate) : [];
  const numbers = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage, { minimumIntegerDigits: 2, useGrouping: false }), [i18n.resolvedLanguage]);
  const speedsFormat = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const time = useCallback((value: number) => {
    const seconds = elapsedReplaySeconds(value, startTick, round.tickRate);
    return seconds === null ? null : `${numbers.format(Math.floor(seconds / 60))}:${numbers.format(seconds % 60)}`;
  }, [numbers, startTick, round.tickRate]);
  const seekEvent = useCallback((value: number, id: string) => {
    seek(mode === '3D' ? value : eventReplayTick(startTick, round.tickRate, value));
    if (mode === '3D') setEventFocus({ roundId: round.round.id, id });
  }, [mode, round.round.id, seek, startTick, round.tickRate]);

  const rosters = <div className="replay-rosters">{metadata.teams.map((team, index) => <div key={team.id}><strong><i className={`team-${index}`} aria-hidden="true"/><bdi>{team.label}</bdi></strong>
    {metadata.players.filter(player => player.teamId === team.id).map(player => <button type="button" aria-pressed={selectedPlayerId === player.id}
      className={selectedPlayerId === player.id ? 'selected' : ''} key={player.id} onClick={() => togglePlayer(player.id)} title={player.displayName}><bdi>{player.displayName}</bdi></button>)}</div>)}</div>;
  const transport = <div className="replay-transport">
    <div className="replay-controls">
      <button type="button" className="button primary replay-play" onClick={toggle} disabled={!canPlay}>{playing ? t('replay-pause', 'Pause') : t('replay-play', 'Play')}</button>
      <output aria-live="off" dir="ltr">{time(tick) ?? '—'}</output>
      <div className="replay-speeds" role="group" aria-label={t('replay-speed', 'Playback speed')}>{speeds.map(value => <button type="button" key={value}
        className={speed === value ? 'selected' : ''} aria-pressed={speed === value} onClick={() => setSpeed(value)}>{speedsFormat.format(value)}×</button>)}</div>
    </div>
    {mode === '3D' && <div className="replay-3d-seek-buttons">
      <button type="button" className="button secondary" onClick={() => seek(startTick)} disabled={tick <= startTick}>{t('replay-3d-round-start', 'Round start')}</button>
      <button type="button" className="button secondary" onClick={() => seek(tick - 5 * round.tickRate)} disabled={tick <= startTick}
        aria-label={t('replay-3d-rewind', 'Back 5 seconds')}>−5</button>
      <button type="button" className="button secondary" onClick={() => seek(tick + 5 * round.tickRate)} disabled={tick >= endTick}
        aria-label={t('replay-3d-forward', 'Forward 5 seconds')}>+5</button>
      <button type="button" className="button secondary" onClick={() => seek(endTick)} disabled={tick >= endTick}>{t('replay-3d-round-end', 'Round end')}</button>
    </div>}
    <div className="replay-timeline">
      <input type="range" dir={compact ? undefined : 'ltr'} min={startTick} max={endTick} step="1" value={Math.floor(tick)}
        aria-label={t('replay-seek', 'Replay timeline')} aria-valuetext={time(tick) ?? undefined} onChange={event => seek(Number(event.target.value))}/>
      {(compact || mode === '3D') && <div className="replay-event-marks">{events.map(event => <button type="button" key={event.id} className={`replay-mark ${event.kind.toLowerCase()}`}
        style={{ insetInlineStart: `${100 * (event.tick - startTick) / Math.max(1, endTick - startTick)}%` }}
        aria-label={eventTitle(event.kind, t)} onClick={() => seekEvent(event.tick, event.id)}/>)}
        {mode === '3D' && showTactical && tacticalEvents.map(event => <button type="button" key={event.id} className="replay-mark tactical"
          style={{ insetInlineStart: `${100 * (event.tick - startTick) / Math.max(1, endTick - startTick)}%`, background: `var(${tacticalAppearance[event.kind].color})` }}
          aria-label={tacticalEventLabel(event.kind, t)} onClick={() => seekEvent(event.tick, event.id)}/>)}
      </div>}
    </div>
    <ReplayTacticalNotices events={activeTactics}/>
  </div>;

  const map = <div className="replay-stage">{mode === '3D' ? <SceneBoundary
    fallback={<p className="inline-alert" role="alert">{t('replay-3d-load-error', 'The 3D viewer could not load. Switch to 2D to continue.')}</p>}>
    <Suspense fallback={<p className="data-note" role="status">{t('replay-3d-loading', 'Loading the 3D scene…')}</p>}>
      <ReplayScene3D metadata={metadata} round={round} tick={tick} selectedPlayerId={selectedPlayerId}
        match={tacticalMatch} onReady={setSceneReady} onSelect={selectPlayer} visuals={visuals} showTactical={showTactical}
        eventFocus={eventFocus?.roundId === round.round.id ? eventFocus : null} transport={transport}/>
    </Suspense>
  </SceneBoundary> : calibration && layer ? <ReplayCanvas metadata={metadata} calibration={calibration} layer={layer}
    round={round} tick={tick} selectedPlayerId={selectedPlayerId} onSelect={togglePlayer} interpolate marks={tacticalMarks(activeTactics, calibration, layer)}
    playerEvidence={tacticalMatch} visuals={visuals} showTactical={showTactical}
    label={t('replay-canvas-label', 'Top-down reconstruction of player positions for the selected round')}/> : <UnsupportedRadar/>}</div>;

  return <>
    {!compact && <div className="replay-toolbar">
      <div className="replay-speeds" role="group" aria-label={t('replay-view-mode', 'Replay view')}>
        <button type="button" className={mode === '2D' ? 'selected' : ''} aria-pressed={mode === '2D'} onClick={() => chooseMode('2D')}>2D</button>
        <button type="button" className={mode === '3D' ? 'selected' : ''} aria-pressed={mode === '3D'} onClick={() => chooseMode('3D')} disabled={!metadata.map}>3D</button>
      </div>
    </div>}
    {round.coverage === 'PARTIAL' && <div className="inline-alert" role="status"><Icon name="warning"/><p>{t('replay-partial', 'Some coordinate snapshots are missing. Gaps are not interpolated.')}</p></div>}
    {!visuals && <p className="data-note">{t('replay-visuals-partial', 'This round has limited equipment and grenade details. Only recorded data is shown.')}</p>}
    <div className="replay-viewer-layout">
      {map}
      {mode === '2D' && transport}
      <aside className="replay-sidebar">{mode === '2D' && rosters}<ReplayKillFeed metadata={metadata} events={events} reachedCount={countReplayEventsAtTick(events, tick)}
        time={time} showTime={showTime} seekEvent={seekEvent}/></aside>
    </div>
    {compact && !demoBuild && <Link className="button secondary replay-expand" to={replayPath(metadata.matchId, { roundId: round.round.id, tick, playerId: selectedPlayerId })}><Icon name="expand" size={16}/>{t('replay-open-full', 'Open in full replay')}</Link>}
    {mode === '2D' && layer && <p className="data-note">{t('replay-map-version-note', 'The radar comes from a versioned map catalogue. Older demos may use a different map layout.')}</p>}
  </>;
}

