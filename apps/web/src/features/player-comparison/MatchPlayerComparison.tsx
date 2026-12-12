import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { MatchData, StoredParticipationRating } from '@who-ruined/contracts';
import { presentParticipationRating } from '../participation-rating/index.js';
import { metricGroups } from '../../entities/match/metric-groups.js';
import { ScopePicker, scopedStats, useMatchScope } from '../../entities/match/ScopePicker.js';
import type { MatchAnalytics, PlayerMetrics } from '../../entities/match/types.js';
import { LoadingState } from '../../shared/ui/index.js';
import { errorMessage } from '../../shared/messages.js';
import { ComparisonTable } from './ComparisonTable.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { mapCover } from '../../shared/map-art.js';
import { reportTitle, useMatchFormat } from '../match-report/index.js';
import { readMatchComparisonSearch, resolveComparisonPair, writeMatchComparisonSearch, type ComparisonPair, type ComparisonPlayer, type ComparisonRow } from './model.js';

export function MatchPlayerComparison({ match, analytics, rating, pair, initialPlayerId, playerReport, onPairChange, loading, error }: {
  match: MatchData;
  analytics?: MatchAnalytics | undefined;
  rating?: StoredParticipationRating | undefined;
  pair?: ComparisonPair | null;
  initialPlayerId?: string | undefined;
  playerReport?: boolean;
  onPairChange?: (pair: ComparisonPair) => void;
  loading?: boolean;
  error?: unknown;
}) {
  const { t, i18n } = useTranslation(['match', 'player']);
  const format = useMatchFormat();
  const { t: common } = useTranslation('translation');
  const id = useId();
  const [scope, setScope] = useMatchScope('compareScope');
  const { pathname, search: query } = useLocation();
  const [selection, setSelection] = useState(() => {
    const params = new URLSearchParams(query);
    const explicit = params.has('compareA') && params.has('compareB');
    return { player: initialPlayerId, pair: explicit ? readMatchComparisonSearch(match.players.map(p => p.id), params) : null };
  });
  const selected = selection.player === initialPlayerId ? selection.pair : null;
  const roster: ComparisonPlayer[] = match.players.map(player => ({
    id: player.id, name: player.displayName || t('unnamed-player', 'Unnamed player'),
    steamId: player.steamId, team: match.teams.find(team => team.id === player.teamId)?.label ?? t('no-teams', 'No confirmed rosters are available.'),
  }));
  const activePair = resolveComparisonPair(roster.map(player => player.id),
    selected?.[0] ?? initialPlayerId ?? pair?.[0], selected?.[1] ?? pair?.[1]);
  const a = roster.find(player => player.id === activePair?.[0]);
  const b = roster.find(player => player.id === activePair?.[1]);
  let displayed = analytics;
  let bindingError: unknown;
  const complete = match.quality === 'VALID';
  if (rating && complete) {
    try { displayed = presentParticipationRating(match, analytics, rating); }
    catch (error) { bindingError = error; }
  }
  function choose(next: ComparisonPair) {
    setSelection({ player: initialPlayerId, pair: next });
    onPairChange?.(next);
  }
  function field(player: ComparisonPlayer, other: ComparisonPlayer, side: 0 | 1) {
    const marker = side === 0 ? 'A' : 'B';
    return <label className="mr-compare-choice">
      <span className="sr-only">{t('select-player', 'Select player')} <bdi>{marker}</bdi></span>
      <bdi>{player.name}</bdi>
      <select value={player.id} onChange={event => {
        const choice = event.target.value;
        if (choice !== other.id && roster.some(candidate => candidate.id === choice)) {
          choose(side === 0 ? [choice, other.id] : [other.id, choice]);
        }
      }}>
        {roster.filter(candidate => candidate.id !== other.id).map(candidate => <option key={candidate.id} value={candidate.id}>
          {candidate.name} · {candidate.team}{candidate.steamId ? ` · ${candidate.steamId}` : ''}
        </option>)}
      </select>
    </label>;
  }
  const left = a ? displayed?.players[a.id] : undefined;
  const right = b ? displayed?.players[b.id] : undefined;
  const whole = scope === 'MATCH';
  const metrics = metricGroups(t).flatMap(group => group.columns);
  const rate = (player: PlayerMetrics | undefined) => {
    const k = player?.kills, d = player?.deaths;
    return k != null && d != null && d > 0 ? k / d : null;
  };
  const first = scopedStats(left, scope), second = scopedStats(right, scope);
  const rows: ComparisonRow[] = ([
    ['rounds', t('metrics-rounds', 'Counted rounds')],
    ['rating', rating && !bindingError ? (rating.schemaVersion === 'm4.3-participation-rating@2' ? 'H3' : 'H2') : t('rating', 'Rating')],
    ['kills', t('mr-kills', 'Kills')], ['deaths', t('mr-deaths', 'Deaths')],
    ['assists', t('radar-assists-caption', { ns: 'player', defaultValue: 'Assists' })],
    ['adr', 'ADR'], ['kast', 'KAST'], ['damage', t('mr-opponent-damage', 'Damage to opponents')],
    ['heDamage', t('he-damage', 'HE damage')], ['headshots', t('mr-hs', 'Headshots')],
  ] as const).filter(([id]) => complete || id !== 'rating').map(([id, label]) => ({
    id, label, a: { value: first[id] ?? null }, b: { value: second[id] ?? null },
  }));
  const extras: ComparisonRow[] = [
    { id: 'kd', label: 'K/D', a: { value: rate(left) }, b: { value: rate(right) }, higherIsFavorable: complete },
    ...metrics.filter(metric => ['openingKills', 'trades', 'fireDamage', 'enemiesFlashed',
      '1v1', '1v2', '1v3', '1v4', '1v5'].includes(metric.id)).map(metric => {
      const partial = metric.id === 'fireDamage'
        ? displayed?.availability?.damage === 'PARTIAL'
        : metric.id === 'enemiesFlashed' && displayed?.availability?.flashes === 'PARTIAL';
      return { id: metric.id, label: metric.label, a: { value: metric.value(left) ?? null, partial },
        b: { value: metric.value(right) ?? null, partial } };
    }),
  ];
  const more = whole ? extras.filter(row => row.a.value !== null || row.b.value !== null) : [];
  const title = t('comparison', 'Player comparison');
  const { context, name: map } = reportTitle(match, i18n.resolvedLanguage, t('unknown-map', 'Unknown map'));
  const owner = roster.find(player => player.id === initialPlayerId);
  const search = activePair && writeMatchComparisonSearch(new URLSearchParams(), activePair);
  search?.set('compareScope', scope);
  const teamIndex = (id: string) => match.teams.findIndex(team => team.playerIds.includes(id));
  return <div className="mr-comparison" data-share-block="" role="region" aria-labelledby={id}>
    <div className="mr-heading">
      <div>
        <h2 id={id}>{title}</h2>
        {a && b && <p><bdi>{a.name}</bdi> · <bdi>{b.name}</bdi> · {teamIndex(a.id) === teamIndex(b.id) && <><bdi>{a.team}</bdi> · </>}{map}
        </p>}
      </div>
      {displayed && search && <ShareButton context={playerReport && owner ? owner.name : context} title={title} label={t('mr-share-comparison', 'Share comparison')}
        url={pathname + '?' + search.toString() + (playerReport ? '#player-comparison' : '#statistics')} image={mapCover(match.map)}/>}
    </div>
    {a && b ? <>
      {loading && <LoadingState/>}
      {(bindingError || error) && <p className="inline-alert" role="status">{errorMessage(bindingError || error, common)}</p>}
      {!loading && !rows.some(row => row.a.value !== null || row.b.value !== null) && <p role="status">{common('unavailable', 'Not available yet')}</p>}
      <ScopePicker scope={scope} change={setScope} label={title}/>
      <div className="mr-panel mr-comparison-panel">
        <table className="mr-table" aria-labelledby={id}>
          <thead><tr>
            <th scope="col">{t('compare-metric', 'Comparison metric')}
              <button type="button" className="mr-swap" data-share-exclude="" aria-labelledby={`${id} ${id}-swap`} onClick={() => choose([b.id, a.id])}><bdi id={`${id}-swap`}>A ⇄ B</bdi></button>
            </th>
            <th scope="col" data-team={teamIndex(a.id)}>{field(a, b, 0)}{first.partial && <small className="mr-exposure">{t('partial', 'Partial data')}</small>}</th>
            <th scope="col" data-team={teamIndex(b.id)}>{field(b, a, 1)}{second.partial && <small className="mr-exposure">{t('partial', 'Partial data')}</small>}</th>
          </tr></thead>
          <tbody>{rows.map(row => <tr key={row.id}>
            <th scope="row">{row.label}</th>
            {([row.a, row.b] as const).map((cell, index) => <td key={index}><bdi>{format.value(row.id, cell.value)}</bdi>
              {cell.partial && <small className="mr-exposure">{t('partial', 'Partial data')}</small>}
            </td>)}
          </tr>)}</tbody>
        </table>
      </div>
      {!whole && <p className="mr-note">{t('mr-side-rating', 'The rating and KAST are available for the whole match.')}</p>}
      {!!more.length && <details className="mr-charts">
        <summary>{t('mr-more', 'More metrics')}</summary>
        <p className="data-note">{t('comparison-note', 'Compare the same metric across players. Missing values are excluded.')}</p>
        <ComparisonTable a={a} b={b} rows={more} label={match.map ?? t('unknown-map', 'Unknown map')}/>
      </details>}
    </> : <p role="status">{t('no-rosters', 'Rosters unavailable')}</p>}
  </div>;
}
