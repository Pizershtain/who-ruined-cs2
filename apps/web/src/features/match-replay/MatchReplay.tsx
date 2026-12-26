import { bombAt, bombClock, bombHistory, observedFuseTicks } from './bomb-history.js';
import { publicationOf } from '../../shared/api/transport.js';
import { Component, lazy, Suspense, useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData, ReplayEventKind, ReplayMetadata, ReplayRadarCalibration, ReplayRoundArtifact, ReplayRoundVisuals } from '@who-ruined/contracts';
import { playableRound, reportRounds, replayKeys, useReplayMetadata, useReplayRound } from './queries.js';
import { errorMessage } from '../../shared/messages.js';
import { demoBuild } from '../../shared/env.js';
import { ReplayCanvas } from './ReplayCanvas.js';
import { useRadarFloor } from './useRadarFloor.js';
import { ReplayKillFeed } from './ReplayKillFeed.js';
import { ReplayTacticalNotices, tacticalEventLabel } from './ReplayTacticalNotices.js';
import { Icon } from '../../shared/ui/Icon.js';
import { displayMapName } from '../../shared/map-art.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import { countReplayEventsAtTick, elapsedReplaySeconds, eventFitsRound, eventReplayTick, orderedReplayEvents, replayPath, visibleReplayRange } from './playback.js';
import { useReplayPlayback } from './useReplayPlayback.js';
import { activeTacticalEvents, boundReplayEvents, boundReplayRound, tacticalEventsFrom, tacticalAppearance } from './tactical-events.js';
import { replayLookahead, startReplayPrefetch } from './round-cache.js';

import { projectPlayerEvidence } from './visual-evidence.js';
import { replayStatesAtTick } from './geometry.js';
import { ReplaySpectatorHud } from './scene-3d/ReplaySpectatorHud.js';
import { BombIndicator, firstDuel, ReplayRoundStrip } from './ReplayDetails.js';
import './scene-3d/scene.css';
import './replay-page.css';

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
  const query = useReplayMetadata(matchId, publicationOf(tacticalMatch));
  const metadata = query.data;
  const revision = metadata?.schemaVersion === 'm4.7-replay-metadata@2' ? metadata.replayRevision : undefined;
  const reportRevision = tacticalMatch?.unifiedRecovery?.replayRevision;
  const hasReport = tacticalMatch?.matchId === matchId;
  const { refetch } = query;
  useEffect(() => {
    if (hasReport && revision !== undefined && (reportRevision ?? null) !== revision) void refetch();
  }, [hasReport, refetch, reportRevision, revision]);
  if (!metadata && query.error) return <div className="inline-alert" role="status"><Icon name="warning"/><p>{errorMessage(query.error, t)}</p><button type="button" className="button secondary" onClick={() => void query.refetch()}>{t('retry', 'Try again')}</button></div>;
  if (!metadata) return <div className="panel replay-shell replay-loading" role="status"><Skeleton className="replay-skeleton"/><span>{t('replay-loading', 'Loading 2D reconstruction…')}</span></div>;
  if (metadata.availability === 'REPLAY_UNAVAILABLE') return <div className="panel empty-state replay-empty"><Icon name="info"/><h3>{t('replay-unavailable', '2D reconstruction is unavailable')}</h3><p>{t('replay-unavailable-note', 'This match was processed before coordinate snapshots were stored. Movement is not inferred from statistics.')}</p></div>;
  const radar = metadata.calibration && 'layers' in metadata.calibration ? metadata.calibration : null;
  const rounds = tacticalMatch ? reportRounds(tacticalMatch, metadata) : metadata.rounds.filter(playableRound);
  const initialRound = rounds.find(round => round.id === initialRoundId) ?? rounds[0];
  if (!initialRound) return <div className="panel empty-state replay-empty"><Icon name="info"/><h3>{t('replay-title', '2D reconstruction')}</h3><p>{t('no-rounds', 'No rounds available.')}</p></div>;
  const startAt = initialRound.id === initialRoundId && focusTick !== null && eventFitsRound(focusTick, initialRound) ? focusTick : null;
  const playerId = metadata.players.some(player => player.id === highlightedPlayerId) ? highlightedPlayerId : null;
  return <AvailableReplay key={JSON.stringify([matchId, publicationOf(tacticalMatch), revision, initialRoundId, focusTick, highlightedPlayerId])} metadata={metadata}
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
  const revision = metadata.schemaVersion === 'm4.7-replay-metadata@2' ? metadata.replayRevision : undefined;
  const publication = publicationOf(tacticalMatch);
  const roundQuery = useReplayRound(metadata.matchId, roundInfo.id, revision, publication);
  const roundData = roundQuery.data;
  const [lastRound, setLastRound] = useState(roundData);
  if (roundData && roundData !== lastRound) setLastRound(roundData);
  const displayed = roundData ?? lastRound;
  const round = displayed?.replay;
  const client = useQueryClient();
  async function retryRound() {
    const key = replayKeys.metadata(metadata.matchId, publication);
    await client.invalidateQueries({ queryKey: key });
    const latest = client.getQueryData<ReplayMetadata>(key);
    const latestRevision = latest?.schemaVersion === 'm4.7-replay-metadata@2' ? latest.replayRevision : undefined;
    if (revision === latestRevision) await roundQuery.refetch();
  }
  const ready = !!roundData;
  useEffect(() => {
    if (!ready || compact) return;
    const prefetch = startReplayPrefetch(client, metadata.matchId, rounds, roundIndex, replayLookahead(navigator), revision, publication);
    return prefetch.cancel;
  }, [client, compact, metadata.matchId, roundIndex, rounds, ready, revision, publication]);
  const [selectedPlayerId, setSelectedPlayerId] = useState(initialPlayerId);
  const [speed, setSpeed] = useState<Speed>(1);
  const [showTime, setShowTime] = useState(!compact);
  const [showTactical, setShowTactical] = useState(true);
  const [mode, setMode] = useState<ReplayMode>('2D');
  const numbers = useMemo(() => new Intl.NumberFormat(i18n.resolvedLanguage), [i18n.resolvedLanguage]);
  const selectRound = (id: string) => setSelection({ id, tick: null });
  const togglePlayer = (id: string) => setSelectedPlayerId(current => current === id ? null : id);
  const focusTick = round?.round.id === initialRoundId && (selection.id !== initialRoundId || selection.tick !== null)
    ? initialTick : null;

  const picker = <div className="replay-round-picker">
        {!compact && <button type="button" className="button secondary replay-round-step" aria-label={t('replay-prev-round', 'Previous round')} disabled={roundIndex === 0} onClick={() => selectRound(rounds[roundIndex - 1]!.id)}><Icon name="back" size={18}/></button>}
        <label className="select-label"><span>{compact ? t('replay-round', 'Round')
          : t('replay-round-position', 'Round {{round}} of {{total}}', { round: numbers.format(roundInfo.ordinal), total: numbers.format(metadata.rounds.length) })}</span>
          <select value={roundInfo.id} onChange={event => selectRound(event.target.value)}>{metadata.rounds.map(item => <option key={item.id} value={item.id} disabled={!playableRound(item)}>{t('round-label', 'Round {{round}}', { round: numbers.format(item.ordinal) })}</option>)}</select>
        </label>
        {!compact && <button type="button" className="button secondary replay-round-step" aria-label={t('replay-next-round', 'Next round')} disabled={roundIndex === rounds.length - 1} onClick={() => selectRound(rounds[roundIndex + 1]!.id)}><Icon name="arrow" size={18}/></button>}
      </div>;
  const playerSelect = <label className="select-label"><span>{t('replay-player', 'Highlight player')}</span><select value={selectedPlayerId ?? ''} onChange={event => setSelectedPlayerId(event.target.value || null)}><option value="">{t('replay-all-players', 'All players')}</option>{metadata.players.map(player => <option key={player.id} value={player.id}>{player.displayName}</option>)}</select></label>;
  const options = <><label className="replay-event-time"><input type="checkbox" checked={showTime} onChange={event => setShowTime(event.target.checked)}/>{t('replay-event-times', 'Event times')}</label>
      <label className="replay-event-time replay-tactics-toggle"><input type="checkbox" checked={showTactical} onChange={event => setShowTactical(event.target.checked)}/>{t('replay-tactical-events', 'Tactical events')}</label></>;
  return <section className={`panel replay-shell ${compact ? 'compact' : 'replay-full'}`} aria-live="off">
    {compact && <div className="replay-heading"><div><p className="eyebrow">{t('replay-eyebrow', 'Recorded coordinates')}</p><h2>{t('replay-title', '2D reconstruction')}</h2></div></div>}
    {(compact || !ready) && <div className="replay-toolbar">
      {picker}
      {playerSelect}
      <details className="wr-options">
        <summary>{t('replay-view-mode', 'Replay view')}</summary>
        <div>
      {options}
          <p className="data-note">{t('replay-accuracy-note', 'Positions are sampled from the demo and smoothly connected only between adjacent verified snapshots. This is not frame-accurate video.')}</p>
          {calibration && <p className="data-note">{t('replay-map-version-note', 'The radar comes from a versioned map catalogue. Older demos may use a different map layout.')}</p>}
        </div>
      </details>
    </div>}

    {!ready && (roundQuery.error ? <div className="inline-alert" role="status"><Icon name="warning"/><p>{errorMessage(roundQuery.error, t)}</p><button type="button" className="button secondary" onClick={() => void retryRound()}>{t('retry', 'Try again')}</button></div>
      : <div className="replay-stage replay-loading" role="status"><Skeleton className="replay-skeleton"/><span>{t('replay-round-loading', 'Loading round coordinates…')}</span></div>)}
    {round && <div hidden={!ready}><ReplayRoundView metadata={metadata} calibration={calibration}
          round={round} focusTick={focusTick} selectedPlayerId={selectedPlayerId} togglePlayer={togglePlayer}
          speed={speed} setSpeed={setSpeed} showTime={showTime} compact={compact} tacticalMatch={tacticalMatch}
          visuals={displayed.visuals} showTactical={showTactical}
          mode={mode} setMode={setMode} roundReady={ready} selectPlayer={setSelectedPlayerId}
          picker={picker} options={options} playerSelect={playerSelect}
          strip={!compact && <ReplayRoundStrip metadata={metadata} match={tacticalMatch} selected={roundInfo.id} select={selectRound}/>}/></div>}
    {!ready && !compact && <ReplayRoundStrip metadata={metadata} match={tacticalMatch} selected={roundInfo.id} select={selectRound}/>}
  </section>;
}

function ReplayRoundView({ metadata, calibration, round, focusTick, selectedPlayerId, togglePlayer, speed, setSpeed, showTime, compact, tacticalMatch, visuals, showTactical, mode, setMode, roundReady, selectPlayer, strip, picker, options, playerSelect }: {
  metadata: ReplayMetadata;
  calibration: ReplayRadarCalibration | null;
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
  strip: ReactNode;
  picker: ReactNode;
  options: ReactNode;
  playerSelect: ReactNode;
}) {
  const { t, i18n } = useTranslation('match');
  const { startTick, endTick } = visibleReplayRange(round.round);
  const [sceneReady, setSceneReady] = useState(false);
  const [eventFocus, setEventFocus] = useState<{ roundId: string; id: string } | null>(null);
  const canPlay = roundReady && (mode === '2D' ? endTick > startTick && round.tickRate > 0 : sceneReady);
  const { tick, playing, seek, toggle } = useReplayPlayback({ startTick, endTick, tickRate: round.tickRate }, focusTick, speed, !compact, canPlay, round.round.id);
  function chooseMode(next: ReplayMode) {
    if (mode === next) return;
    seek(tick);
    setSceneReady(false);
    setEventFocus(null);
    setMode(next);
  }
  const events = useMemo(() => orderedReplayEvents(round).filter(event => event.tick >= startTick), [round, startTick]);
  const binding = useMemo(() => boundReplayRound(tacticalMatch, round), [tacticalMatch, round]);
  const facts = useMemo(() => boundReplayEvents(tacticalMatch, round), [tacticalMatch, round]);
  const history = useMemo(() => bombHistory(facts, round.events), [facts, round]);
  const bomb = bombAt(history, tick);
  const fuseTicks = useMemo(() => binding && tacticalMatch ? observedFuseTicks(tacticalMatch) : null, [binding, tacticalMatch]);
  const clock = bombClock(bomb, tick, round.tickRate, fuseTicks);
  const tacticalEvents = useMemo(() => tacticalEventsFrom(facts, startTick), [facts, startTick]);
  const evidence = useMemo(() => projectPlayerEvidence(facts, round, metadata.players, visuals), [facts, round, metadata.players, visuals]);
  const duel = useMemo(() => firstDuel(events, metadata.players), [metadata.players, events]);
  const [duelRound, setDuelRound] = useState<string | null>(null);
  const showingDuel = !compact && mode === '2D' && !playing && duel && duelRound === round.round.id && duel.tick === tick;
  const states = useMemo(() => replayStatesAtTick(round, tick, !showingDuel, false, evidence.observedLifeAt), [round, tick, evidence, showingDuel]);
  const displayedStates = showingDuel && duel ? states.filter(state => state.playerIndex === duel.actor || state.playerIndex === duel.target) : states;
  const layers = useMemo(() => [...(calibration?.layers ?? [])].sort((a,b) => (b.minZ ?? 0) - (a.minZ ?? 0)), [calibration]);
  const [floor, setFloor] = useState<string | null>(null);
  const height = states.find(s => showingDuel && duel ? s.playerIndex === duel.actor : metadata.players[s.playerIndex]?.id === selectedPlayerId)?.z;
  const observedFloor = height != null ? layers.find(l => l.minZ != null && l.maxZ != null && height >= l.minZ && height < l.maxZ) : undefined;
  const layer = layers.find(l => l.id === floor) ?? observedFloor ?? layers.find(l => l.id === 'default') ?? layers[0] ?? null;
  const background = useRadarFloor(mode === '2D' ? layer : null, layers);
  const snapshots = useMemo(() => new Map(metadata.players.map((_, index) => [index, evidence.playerAt(index, tick)])), [metadata.players, evidence, tick]);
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

  const full2d = !compact && mode === '2D' && !!layer && !!calibration;
  const teamLabel = (index: number) => {
    const team = metadata.teams[index];
    if (!team) return null;
    return <bdi className={`team-text-${index}`}>{team.label}</bdi>;
  };
  const scores = metadata.teams.map(team => binding?.isValid ? binding.scoreBefore[team.id] : undefined);
  const bombActor = metadata.players.findIndex(player => player.id === bomb?.action.actorId);
  const timer = clock && <div className="rb-c4-clock" role="timer" dir="ltr"
    aria-label={clock.kind === 'elapsed' ? t('recorded-plant', { ns: 'translation', defaultValue: 'Bomb planted' })
      : t('replay-until-explosion', 'Time to explosion')}
    data-urgent={clock.kind !== 'elapsed' && clock.seconds <= 10}>
    <span>C4</span>
    <strong>{clock.kind === 'elapsed' ? '+' : clock.kind === 'estimated' ? '≈' : ''}
      {speedsFormat.format(Math.floor(clock.seconds / 60))}:{numbers.format(clock.seconds % 60)}</strong>
  </div>;
  const indicator = <BombIndicator key={round.round.id} tick={tick} rate={round.tickRate} bomb={bomb}
    binding={binding} time={time} hp={snapshots.get(bombActor)?.hp ?? null} metadata={metadata} playing={playing} speed={speed}/>;
  const rosters = <ReplaySpectatorHud metadata={metadata} binding={binding} states={states} snapshots={snapshots}
    selectedIndex={metadata.players.findIndex(player => player.id === selectedPlayerId)} onSelect={togglePlayer}/>;
  const transport = <div className="replay-transport">
    <div className="replay-controls">
      <div className="rb-time">
        <button type="button" className="button primary replay-play" onClick={toggle} disabled={!canPlay}
          aria-label={playing ? t('replay-pause', 'Pause') : t('replay-play', 'Play')}>
          <span aria-hidden="true">{playing ? 'Ⅱ' : '▶'}</span>
        </button>
        <output aria-live="off" dir="ltr">{time(tick) ?? '—'}{full2d && <small> / {time(endTick) ?? '—'}</small>}</output>
      </div>
      <div className="replay-speeds" role="group" aria-label={t('replay-speed', 'Playback speed')}>{speeds.map(value => <button type="button" key={value}
        className={speed === value ? 'selected' : ''} aria-pressed={speed === value} onClick={() => setSpeed(value)}>{speedsFormat.format(value)}×</button>)}</div>
      {full2d && <div className="rb-options">{options}</div>}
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
      <div className="replay-event-marks">{events.map(event => <button type="button" key={event.id} className={`replay-mark ${event.kind.toLowerCase()}`}
        style={{ insetInlineStart: `${100 * (event.tick - startTick) / Math.max(1, endTick - startTick)}%` }}
        aria-label={eventTitle(event.kind, t)} onClick={() => seekEvent(event.tick, event.id)}/>)}
        {mode === '3D' && showTactical && tacticalEvents.map(event => <button type="button" key={event.id} className="replay-mark tactical"
          style={{ insetInlineStart: `${100 * (event.tick - startTick) / Math.max(1, endTick - startTick)}%`, background: `var(${tacticalAppearance[event.kind].color})` }}
          aria-label={tacticalEventLabel(event.kind, t)} onClick={() => seekEvent(event.tick, event.id)}/>)}
      </div>
    </div>
    {full2d && <div className="rb-desk">
      <strong title={t('replay-3d-score', 'Score at round start')}>
        {teamLabel(0)}<bdi dir="ltr">{scores.slice(0, 2).map(score => score === undefined ? '—' : speedsFormat.format(score)).join(' : ')}</bdi>{teamLabel(1)}
      </strong>
      {indicator}
    </div>}
    {!full2d && indicator}
    <ReplayTacticalNotices events={activeTactics}/>
  </div>;

  const map = <div className="replay-stage">{mode === '3D' ? <SceneBoundary
    fallback={<p className="inline-alert" role="alert">{t('replay-3d-load-error', 'The 3D viewer could not load. Switch to 2D to continue.')}</p>}>
    <Suspense fallback={<p className="data-note" role="status">{t('replay-3d-loading', 'Loading the 3D scene…')}</p>}>
      <ReplayScene3D metadata={metadata} round={round} tick={tick} playing={playing} selectedPlayerId={selectedPlayerId}
        binding={binding} facts={facts} playerEvidence={evidence} hudStates={states} snapshots={snapshots} onReady={setSceneReady} onSelect={selectPlayer} visuals={visuals} showTactical={showTactical}
        eventFocus={eventFocus?.roundId === round.round.id ? eventFocus : null} transport={transport} timer={timer}/>
    </Suspense>
  </SceneBoundary> : calibration && layer ? <ReplayCanvas metadata={metadata} calibration={calibration} layer={layer} background={background}
    round={round} tick={tick} selectedPlayerId={selectedPlayerId} onSelect={togglePlayer} states={displayedStates} tactics={activeTactics}
    evidence={evidence} binding={binding} snapshots={snapshots} bomb={bomb} visuals={visuals} showTactical={showTactical}
    label={t('replay-canvas-label', 'Top-down reconstruction of player positions for the selected round')}/> : <UnsupportedRadar/>}
    {mode === '2D' && timer}
    {full2d && <ReplayKillFeed overlay metadata={metadata} binding={binding} events={events} reachedCount={countReplayEventsAtTick(events, tick)}
      time={time} showTime={showTime} seekEvent={seekEvent}/>}
  </div>;

  const levelLabel = (index: number) => layers.length === 2
    ? index === 0 ? t('replay-upper', 'Upper level') : t('replay-lower', 'Lower level')
    : t('replay-map-level', 'Map level {{level}}', { level: numbers.format(layers.length - index) });
  const switchLevel = (id: string) => {
    setFloor(id);
    document.querySelector('.replay-page .replay-map-surface')?.scrollIntoView({ block: 'center' });
  };
  return <>
    {round.coverage === 'PARTIAL' && <div className="inline-alert" role="status"><Icon name="warning"/><p>{t('replay-partial', 'Some coordinate snapshots are missing. Gaps are not interpolated.')}</p></div>}
    <div className={full2d ? 'rb-board' : undefined}>
      {!compact && <div className="replay-toolbar rb-toolbar">
        <div className="rb-heading"><bdi>{metadata.map ? displayMapName(metadata.map) : t('unknown-map', 'Unknown map')}</bdi>
          <small>{playing ? t('replay-playing', 'Playing') : t('replay-paused', 'Paused')}</small>
        </div>
        {picker}
      <div className="replay-speeds" role="group" aria-label={t('replay-view-mode', 'Replay view')}>
        <button type="button" className={mode === '2D' ? 'selected' : ''} aria-pressed={mode === '2D'} onClick={() => chooseMode('2D')}>2D</button>
        <button type="button" className={mode === '3D' ? 'selected' : ''} aria-pressed={mode === '3D'} onClick={() => chooseMode('3D')} disabled={!metadata.map}>3D</button>
      </div>
      </div>}
      {mode === '2D' && layer && layers.length > 1 && <div className="replay-map-levels">
        {selectedPlayerId && <button type="button" className="button secondary" aria-pressed={floor === null}
          onClick={() => setFloor(null)}>{t('replay-3d-follow', 'Follow player')}</button>}
        {layers.map((item, index) => <button type="button" className="button secondary" key={item.id}
          aria-pressed={item === background.displayed?.layer} onClick={() => setFloor(item.id)}>{levelLabel(index)}</button>)}
        {background.displayed && (background.loading || background.failed) && <>
          <span className="data-note" role="status">
            {levelLabel(layers.indexOf(layer))} · {background.failed
              ? t('replay-map-load-error', 'Could not load the map image.')
              : t('loading', { ns: 'translation', defaultValue: 'Loading…' })}
          </span>
          {background.failed && <button type="button" className="button secondary" onClick={background.retry}>
            {t('retry', 'Try again')}
          </button>}
        </>}
      </div>}
      <div className={full2d ? 'replay-viewer-layout rb-court' : mode === '2D' && !calibration ? 'rb-events-only' : 'replay-viewer-layout'}>
        {map}
        {mode === '2D' && transport}
        {full2d ? rosters : (compact || mode === '3D') && <aside className="replay-sidebar">
          {mode === '2D' && rosters}
          <ReplayKillFeed metadata={metadata} binding={binding} events={events} reachedCount={countReplayEventsAtTick(events, tick)}
            time={time} showTime={showTime} seekEvent={seekEvent}/>
        </aside>}
      </div>
      {full2d && <p className="rb-hint">{t('replay-pin-help', 'Select a player to highlight them on the map. The wedge shows where they are looking.')}</p>}
    </div>
    {!compact && <details className="wr-options">
      <summary>{t('replay-view-mode', 'Replay view')}</summary>
      <div>{playerSelect}{!full2d && options}
        {calibration && <><p className="data-note">{t('replay-accuracy-note', 'Positions are sampled from the demo and smoothly connected only between adjacent verified snapshots. This is not frame-accurate video.')}</p>
          <p className="data-note">{t('replay-map-version-note', 'The radar comes from a versioned map catalogue. Older demos may use a different map layout.')}</p></>}
      </div>
    </details>}
    {compact && !demoBuild && <Link className="button secondary replay-expand" to={replayPath(metadata.matchId, { roundId: round.round.id, tick, playerId: selectedPlayerId })}><Icon name="expand" size={16}/>{t('replay-open-full', 'Open in full replay')}</Link>}
    {strip}
      {!compact && mode === '2D' && calibration && duel && <div className="wr-duel">
        <h2>{t('replay-duel', 'Opening duel')} · {t('round-label', 'Round {{round}}', { round: round.round.ordinal })}</h2>
        <p>{t('replay-duel-note', 'Nearest recorded positions at the first elimination between opponents.')}</p>
        <button type="button" className="button secondary" aria-pressed={!!showingDuel} onClick={() => {
          if (showingDuel) setDuelRound(null);
          else {
            seek(duel.tick); setFloor(null); setDuelRound(round.round.id);
            document.querySelector('.replay-page .replay-map-surface')?.scrollIntoView({ block: 'center' });
          }
        }}>
          <bdi>{duel.first.displayName}</bdi> · <bdi>{duel.second.displayName}</bdi>
        </button>
      </div>}
    {full2d && layers.length > 1 && <section className="rb-layers">
      <h2>{t('replay-levels', 'Map levels')}</h2>
      <p>{t('replay-map-level-note', 'Players from all levels stay visible when you switch levels.')}</p>
      <div>{layers.map((item, index) => <button key={item.id} type="button" aria-pressed={item === background.displayed?.layer}
        onClick={() => switchLevel(item.id)}>{levelLabel(index)}
        <img loading="lazy" alt="" src={item.imageUrl} width="380" height="380" />
      </button>)}</div>
    </section>}
    {full2d && metadata.map && <section className="rb-3d">
      <h2>{t('replay-3d-mode', '3D replay')}</h2>
      <p>{t('replay-3d-position', 'Switch views without losing the current round or playback position.')}</p>
      <button type="button" className="button secondary" onClick={() => {
        chooseMode('3D');
        document.querySelector('.replay-page .replay-shell')?.scrollIntoView({ block: 'start' });
      }}>{t('replay-open-3d', 'Open 3D')}</button>
    </section>}
    {!compact && mode === '2D' && <ReplayKillFeed full key={round.round.id} metadata={metadata} binding={binding} events={events}
      reachedCount={countReplayEventsAtTick(events, tick)} time={time} showTime={showTime} seekEvent={seekEvent}/>}
    {!visuals?.loadouts.length && !evidence.hasStartingInventory && <p className="data-note">{t('replay-visuals-partial', 'This round has limited equipment and grenade details. Only recorded data is shown.')}</p>}
  </>;
}
