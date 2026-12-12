import { useState, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { useLocation } from 'react-router-dom';
import type { MatchBanStatus, MatchData } from '@who-ruined/contracts';
import type { MatchAnalytics, PlayerMetrics } from '../../entities/match/types.js';
import { finalScore, teamOutcome } from '../../entities/match/presentation.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import { compareMetricValues, metricGroups } from '../../entities/match/metric-groups.js';
import { ScopePicker, useMatchScope, type MatchScope } from '../../entities/match/ScopePicker.js';
import { bansForPlayer, hasSanctions, SanctionsBadge } from '../match-bans/index.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { mapCover } from '../../shared/map-art.js';
import { useMatchFormat } from './ReportFields.js';

export type ScoreboardAwards = { mvpPlayerId: string | null; evpPlayerIds: readonly string[] };
type Sort = { id: string; direction: 'asc' | 'desc' };
type Column = { id: string; label: string };

function initialSort(scope: MatchScope, ranked: boolean): Sort {
  return { id: scope === 'MATCH' && ranked ? 'rating' : 'adr', direction: 'desc' };
}

function scoreboardSearch(search: string) {
  const params = new URLSearchParams(search);
  const single = (key: string) => {
    const values = params.getAll(key);
    return values.length === 1 ? values[0] : undefined;
  };
  const scope = single('scoreScope');
  if (scope !== 'MATCH' && scope !== 'CT' && scope !== 'T') return null;
  return { scope, metric: single('scoreSort'), direction: single('scoreDir') } as const;
}

export function Scoreboard({ match, analytics, awards, base, banStatus, notice, loading = false, context, rating, selectedPlayerId,
  openPlayer, openFields, selectPlayer }: {
  match: MatchData; analytics?: MatchAnalytics | undefined; base: string; awards?: ScoreboardAwards | undefined;
  banStatus?: MatchBanStatus | undefined; notice?: ReactNode; loading?: boolean;
  selectedPlayerId?: string | undefined;
  selectPlayer?: (id: string) => void;
  context?: string; rating?: string; openPlayer?: (id: string, sanctions?: boolean) => void; openFields?: () => void;
}) {
  const { t, i18n } = useTranslation('match');
  const location = useLocation();
  const [shared] = useState(() => scoreboardSearch(location.search));
  const [scope, setScope] = useMatchScope('scoreScope');
  const ranked = match.quality === 'VALID';
  const whole = scope === 'MATCH';
  const format = useMatchFormat();
  const collator = new Intl.Collator(i18n.resolvedLanguage, { numeric: true, sensitivity: 'base' });
  const roster = new Map(match.players.map(player => [player.id, player]));
  const selected = selectedPlayerId && roster.get(selectedPlayerId);
  const title = t('scoreboard', 'Player scoreboard');
  const ratingName = rating ?? t('rating', 'Rating');
  const columns: Column[] = [
    { id: 'name', label: t('player', 'Player') }, { id: 'kills', label: 'K / D / A' }, { id: 'adr', label: 'ADR' },
    ...(whole ? [{ id: 'kast', label: 'KAST' }] : [{ id: 'headshots', label: 'HS' }]),
    ...(whole && ranked ? [{ id: 'rating', label: ratingName }] : []),
  ];
  const extra = whole ? metricGroups(t).flatMap(group => group.columns).filter(column => !columns.some(item => item.id === column.id)) : [];
  const sortLabels = [...columns.slice(0, 3), { id: 'deaths', label: 'D' }, { id: 'assists', label: 'A' },
    ...columns.slice(3), ...extra];
  const [sort, setSort] = useState<Sort>(() => {
    const column = sortLabels.find(item => item.id === shared?.metric);
    const direction = shared?.direction;
    return column && (direction === 'asc' || direction === 'desc')
      ? { id: column.id, direction } : initialSort(scope, ranked);
  });
  const selectedMetric = extra.find(metric => metric.id === sort.id);
  const sortedBy = sortLabels.find(column => column.id === sort.id)?.label ?? ratingName;
  const changeSort = (id: string) => {
    if (!sortLabels.some(column => column.id === id)) return;
    setSort(current => ({ id, direction: current.id === id
      ? current.direction === 'desc' ? 'asc' : 'desc' : id === 'name' ? 'asc' : 'desc' }));
  };
  const setSide = (next: MatchScope) => {
    if (scope === next) return;
    setScope(next);
    setSort(initialSort(next, ranked));
  };
  // Share only the table state, never unrelated parameters from the current URL.
  const tableSearch = new URLSearchParams({ scoreScope: scope, scoreSort: sort.id, scoreDir: sort.direction });
  if (selectedPlayerId && roster.has(selectedPlayerId)) tableSearch.set('focusPlayer', selectedPlayerId);
  const ratingStatus = (metrics: PlayerMetrics | undefined) => {
    switch (metrics?.ratingAvailability) {
      case 'PARTICIPATION_ABSENT_GT_2_ROUNDS': return t('rating-absent', 'Player was absent for too many verified rounds');
      case 'PARTICIPATION_EVIDENCE_UNKNOWN': return t('rating-evidence-unknown', 'Participation evidence is unknown');
      case 'PARTIAL_COVERAGE_INSUFFICIENT': return t('rating-partial-insufficient', 'Partial coverage is insufficient');
      case 'WITHHELD_INSUFFICIENT_VERIFIED_EXPOSURE': return t('rating-exposure-insufficient', 'Not enough verified exposure');
      case 'UNKNOWN_APPLICABILITY': return t('rating-applicability-unknown', 'Rating applicability is unknown');
      default: return t('ratings-unavailable', 'Rating not available yet');
    }
  };

  function values(id: string) {
    const metrics = analytics?.players[id];
    const split = !whole ? metrics?.analytics?.splits?.[scope] : undefined;
    const combat = whole ? metrics ?? roster.get(id)?.scoreboard : split;
    const numbers: Record<string, number | null | undefined> = {
      kills: combat?.kills, deaths: combat?.deaths, assists: combat?.assists, headshots: split?.headshots,
      adr: whole ? metrics?.adr : split?.adr, kast: whole ? metrics?.kast : null, rating: whole && ranked ? metrics?.rating?.value : null,
    };
    if (selectedMetric) numbers[selectedMetric.id] = selectedMetric.value(metrics);
    return { numbers, combat, split, metrics };
  }
  const direction = sort.direction === 'asc' ? '↑' : '↓';
  const playerCount = t('player-count', '{{count}} players', { count: match.players.length, defaultValue_one: '{{count}} player', defaultValue_other: '{{count}} players' });
  const hint = t('mr-sort-hint', 'Sorted by {{metric}} within each roster.', { metric: sortedBy });
  const hasScope = whole || match.players.some(player => values(player.id).split?.roundsPlayed);
  return <section className="mr-section" id="scoreboard">
    <div className="mr-heading"><div><h2>{title}</h2><p aria-live="polite">{playerCount} · {hint}</p></div>
      {context && <ShareButton context={context} title={title} label={t('mr-share-table', 'Share table')} image={mapCover(match.map)}
        url={base + '?' + tableSearch.toString() + '#scoreboard'}/>}
    </div>
    {selectPlayer && selected && <p className="mr-selection" aria-live="polite" data-share-exclude="">
      {t('replay-selected', 'Selected')} <bdi>{selected.displayName || t('unnamed-player', 'Unnamed player')}</bdi>
    </p>}
    <div className="mr-actions mr-filters" data-share-exclude="">
      <ScopePicker scope={scope} change={setSide} label={title}/>
      <label className="mr-chip mr-sort">{sortedBy}
        <select value={sort.id} aria-label={t('metrics-sort', 'Sort by')} onChange={event => changeSort(event.target.value)}>
          {sortLabels.map(item => <option key={item.id} value={item.id}>{item.label}</option>)}
        </select>
      </label>
      <button type="button" className="mr-chip mr-direction" onClick={() => changeSort(sort.id)}
        aria-label={sort.direction === 'asc' ? t('metrics-descending', 'Descending') : t('metrics-ascending', 'Ascending')}>{direction}</button>
      {openFields && <button type="button" className="mr-help" aria-haspopup="dialog" onClick={openFields} aria-label={t('metric-guide', 'What do these metrics mean?')}>?</button>}
    </div>
    {notice}
    {!loading && !hasScope && <p className="mr-note" role="status">{t('source-unavailable', 'Unavailable')}</p>}
    {!match.teams.length && <div className="mr-panel mr-card">{t('no-teams', 'No confirmed rosters are available.')}</div>}
    {match.teams.map((team, teamIndex) => {
      const offset = match.teams.slice(0, teamIndex).reduce((sum, item) => sum + item.playerIds.length, 0);
      const outcome = teamOutcome(match, team.id);
      const result = outcome === 'win' ? t('mr-win', 'Victory') : outcome === 'loss' ? t('mr-loss', 'Defeat')
        : outcome === 'draw' ? t('outcome-draw', 'Draw') : null;
      const score = finalScore(match, team.id);
      const teamRounds = score === null ? null : t('round-count', '{{count}} rounds', { count: score, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' });
      const entries = team.playerIds.map(id => {
        const player = roster.get(id);
        const row = values(id);
        const sortValue = sort.id === 'name' ? player?.displayName : row.numbers[sort.id];
        return { id, player, sortValue, ...row };
      }).sort((a, b) => compareMetricValues(a.sortValue, b.sortValue, sort.direction, collator));
      return <article className={`mr-panel mr-team mr-team-${teamIndex}`} key={team.id}>
        <header><h3><bdi>{team.label}</bdi></h3><span>{whole ? [result, teamRounds].filter(Boolean).join(' · ') || '—' : t('mr-side', 'As {{side}}', { side: scope })}</span></header>
        <table className="mr-table mr-scoreboard" aria-label={t('team-scoreboard', '{{team}} scoreboard', { team: team.label })}>
          <thead><tr>{columns.map(column => {
            const active = sort.id === column.id || column.id === 'kills' && ['assists', 'deaths'].includes(sort.id);
            return <th scope="col" key={column.id} data-metric={column.id} aria-sort={active ? sort.direction === 'asc' ? 'ascending' : 'descending' : 'none'}>
              <button type="button" onClick={() => changeSort(active ? sort.id : column.id)}>{column.label}{active && <span aria-hidden="true"> {direction}</span>}</button>
            </th>;
          })}</tr></thead>
          <tbody>{entries.map(({ id, player, numbers, metrics, combat, split }, index) => {
            const award = !whole || !ranked ? null : awards?.mvpPlayerId === id ? 'MVP' : awards?.evpPlayerIds.includes(id) ? 'EVP' : null;
            const name = player ? player.displayName || t('unnamed-player', 'Unnamed player') : t('unknown-player', 'Unknown player');
            return <tr key={id} data-selected={selectedPlayerId === id} onClick={player ? () => (selectPlayer ?? openPlayer)?.(id) : undefined}>
              <th scope="row">
                <div className="mr-identity">
                  {selectPlayer && <button className="mr-number" type="button" disabled={!player} aria-pressed={selectedPlayerId === id}
                    aria-label={t('select-player', 'Select player') + ' · ' + name}>{format.number(offset + index + 1)}</button>}
                  <div>
                    <button type="button" className="mr-nick" disabled={!player} aria-haspopup="dialog" aria-label={t('mr-card', 'Open {{name}}’s card', { name })}
                      onClick={event => { event.stopPropagation(); openPlayer?.(id); }}><bdi>{name}</bdi></button>
                    {selectedMetric && <small className="mr-exposure">{selectedMetric.label} · <bdi>{format.value(selectedMetric.id, numbers[selectedMetric.id])}</bdi></small>}
                    {award && <small className="mr-award" data-award={award}>
                      <img src={award === 'MVP' ? '/who-ruined/ui/mvp.svg' : '/who-ruined/ui/evp.svg'} alt="" width="15" height="15"/>{award}
                    </small>}
                    {player && hasSanctions(bansForPlayer(banStatus, player)) && <button type="button" className="mr-ban" aria-haspopup="dialog"
                      onClick={event => { event.stopPropagation(); openPlayer?.(id, true); }}><SanctionsBadge/></button>}
                    {split && <small className="mr-exposure">{t('round-count', '{{count}} rounds', { count: split.roundsPlayed, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' })}{split.partial && <> · {t('partial', 'Partial data')}</>}</small>}
                  </div>
                </div>
              </th>
              {columns.slice(1).map(column => <td key={column.id} className={column.id === 'rating' ? 'mr-rating' : undefined}>
                {loading && (!analytics || !whole && !split || column.id === 'rating' && !metrics?.rating)
                  ? <Skeleton className="skeleton-metric"/>
                  : column.id === 'rating' && !metrics?.rating ? <span title={ratingStatus(metrics)} aria-label={ratingStatus(metrics)}>—</span>
                    : <bdi dir="ltr">{column.id === 'kills' ? format.kda(combat) : format.value(column.id, numbers[column.id])}</bdi>}
              </td>)}
            </tr>;
          })}</tbody>
        </table>
      </article>;
    })}
  </section>;
}

