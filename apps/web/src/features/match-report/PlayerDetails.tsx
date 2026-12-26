import type { ReplayMetadata } from '@who-ruined/contracts';
import { Link, useLocation } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData } from '@who-ruined/contracts';
import { playerPath } from '../../entities/match/presentation.js';
import { playerProfilePath, steamProfileUrl } from '../../entities/match/player.js';
import { metricGroups } from '../../entities/match/metric-groups.js';
import type { MatchAnalytics, PlayerMetrics } from '../../entities/match/types.js';
import { demoBuild } from '../../shared/env.js';
import { Skeleton, DetailsSkeleton } from '../../shared/ui/Skeleton.js';
import { Sheet } from '../../shared/ui/Story.js';
import { PlayerBanStatus } from '../match-bans/index.js';
import { ScopePicker, scopedStats, useMatchScope, type MatchScope } from '../../entities/match/ScopePicker.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { displayMapName, mapCover } from '../../shared/map-art.js';
import { RoundTimeline } from './RoundTimeline.js';
import { reportTitle, useMatchFormat } from './ReportFields.js';

type Player = MatchData['players'][number];

export function PlayerCard({ match, player, metrics, base, context, rating, close, bans, showBans }: {
  match: MatchData; player: Player; metrics: PlayerMetrics | undefined; base: string; context: string; rating: string;
  close: () => void; bans: boolean; showBans: () => void;
}) {
  const { t } = useTranslation(['match', 'player']);
  const format = useMatchFormat();
  const steam = steamProfileUrl(player.steamId);
  const productionMatch = !demoBuild && base.startsWith('/matches/');
  const profile = productionMatch ? playerProfilePath(player.steamId) : null;
  const name = player.displayName || t('unnamed-player', 'Unnamed player');
  return <Sheet title={<bdi>{name}</bdi>} className="mr-dialog" onClose={close}>
    <p className="mr-note"><bdi>{context}</bdi> · <bdi>{match.teams.find(team => team.id === player.teamId)?.label ?? '—'}</bdi></p>
    {bans && productionMatch ? <PlayerBanStatus player={player} matchId={match.matchId}/> : <>
      <dl className="mr-values">
        <div><dt>K / D / A</dt><dd dir="ltr">{format.kda(metrics ?? player.scoreboard)}</dd></div>
        <div><dt>ADR</dt><dd>{format.value('adr', metrics?.adr)}</dd></div>
        <div><dt>KAST</dt><dd>{format.value('kast', metrics?.kast)}</dd></div>
        {match.quality === 'VALID' && <div><dt>{rating}</dt><dd className="mr-rating">{format.value('rating', metrics?.rating?.value)}</dd></div>}
      </dl>
      <div className="mr-actions">
        {steam && <a className="mr-link" href={steam} target="_blank" rel="noreferrer" aria-label={t('steam-profile', 'Steam profile: {{name}}', { name })}>Steam ↗</a>}
        {profile && <Link className="mr-link" to={profile}>{t('persistent-profile', { ns: 'player', defaultValue: 'Player profile' })}</Link>}
        {productionMatch && <button type="button" className="mr-link" onClick={showBans}>{t('ban-check', 'Ban check')}</button>}
      </div>
    </>}
    <div className="mr-actions">
      <Link to={playerPath(base, player.id)} className="button primary">{t('mr-open-player', 'Open player report')}</Link>
      <button type="button" className="button secondary" onClick={close}>{t('mr-back-table', 'Back to table')}</button>
    </div>
  </Sheet>;
}

function SideCards({ metrics, scope, rating }: { metrics: PlayerMetrics | undefined; scope: 'CT' | 'T'; rating: string | null }) {
  const { t } = useTranslation(['match', 'player']);
  const format = useMatchFormat();
  const stats = scopedStats(metrics, scope);
  const multi = stats.multiKills;
  const groups = [
    { title: t('family-combat', { ns: 'player', defaultValue: 'Combat' }), rows: [
      ['K / D / A', format.kda(stats)], [t('mr-hs', 'Headshots'), format.number(stats.headshots)], ['KAST', format.value('kast', stats.kast)], ...(rating ? [[rating, '—']] : []),
    ] },
    { title: t('source-damage', 'Damage'), rows: [
      [t('metrics-rounds', 'Counted rounds'), format.number(stats.rounds)],
      ['ADR', format.value('adr', stats.adr)], [t('mr-opponent-damage', 'Damage to opponents'), format.value('damage', stats.damage)],
      [t('he-damage', 'HE damage'), format.value('heDamage', stats.heDamage)],
    ] },
    { title: t('radar-multikill', { ns: 'player', defaultValue: 'Multi-kills' }), rows: [
      [t('important-double-kill', { ns: 'player', defaultValue: 'Double kill' }), format.number(multi?.two)],
      [t('important-triple-kill', { ns: 'player', defaultValue: 'Triple kill' }), format.number(multi?.three)],
      [t('important-four-kill', { ns: 'player', defaultValue: 'Four kills' }), format.number(multi?.four)],
      [t('important-ace', { ns: 'player', defaultValue: 'Ace' }), format.number(multi?.five)],
    ] },
  ];
  return <>
    <div className="mr-grid">{groups.map(group => <article key={group.title} className="mr-card mr-panel">
      <h3>{group.title}</h3>
      <dl className="mr-values">{group.rows.map(([label, value]) => <div key={label}>
        <dt>{label}</dt><dd><bdi dir="ltr">{value}</bdi></dd>
      </div>)}</dl>
    </article>)}</div>
    <p className="mr-note" role="status">{stats.partial && <>{t('partial', 'Partial data')} · </>}
      {stats.rounds == null && <>{t('source-unavailable', 'Unavailable')} · </>}
      {t('mr-side-extra', 'Other metrics are available for the whole match.')}
    </p>
  </>;
}

export function MetricCards({ metrics, scope = 'MATCH', rating }: {
  metrics: PlayerMetrics | undefined; scope?: MatchScope; rating?: string | null | undefined;
}) {
  const { t } = useTranslation('match');
  const format = useMatchFormat();
  if (scope !== 'MATCH') return <SideCards metrics={metrics} scope={scope} rating={rating === undefined ? t('rating', 'Rating') : rating}/>;
  return <div className="mr-grid">{metricGroups(t).map(group => {
        const pairs: Record<string, string[]> = { '1v1': ['1v1', '1v2', '1v3'], '1v4': ['1v4', '1v5'], '4k': ['4k', '5k'],
          openingKills: ['openingKills', 'openingDeaths'], heTeamDamage: ['heTeamDamage', 'fireTeamDamage'], advantage: ['advantage', 'disadvantage'] };
        const merged = new Set(Object.values(pairs).flatMap(ids => ids.slice(1)));
        return <article key={group.id} className="mr-card mr-panel">
          <h3>{group.label}</h3>
          <dl className="mr-values">{group.columns.filter(column => !merged.has(column.id) && column.id !== 'rounds' && (rating !== null || column.id !== 'rating')).map(column => {
            const ids = pairs[column.id];
            const parts = ids?.map(id => group.columns.find(item => item.id === id)!);
            const label = parts ? parts.map(item => item.label).join(' / ') : column.id === 'kast' ? 'KAST' : column.label;
            const result = parts ? parts.map(item => format.value(item.id, item.value(metrics))).join(' / ')
              : column.id === 'kastRounds' ? [format.number(column.value(metrics)), format.number(metrics?.analytics?.roundsPlayed)].join(' / ')
                : format.value(column.id, column.value(metrics));
            return <div key={column.id}><dt>{label}</dt><dd><bdi>{result}</bdi></dd></div>;
          })}</dl>
          {group.note && <p className="mr-note">{group.note}</p>}
          {group.id === 'objectives' && <p className="mr-note">{t('source-economy', 'Economy')} · {metrics?.analytics?.economy.availability === 'AVAILABLE' ? t('source-available', 'Available') : metrics?.analytics?.economy.availability === 'PARTIAL' ? t('source-partial', 'Partial') : t('source-unavailable', 'Unavailable')}</p>}
        </article>;
      })}</div>;
}

export function PlayerDetails({ match, player, metrics, loading, select, open, rating, replayRounds }: {
  match: MatchData; player: Player; metrics: PlayerMetrics | undefined; loading: boolean;
  select: (id: string) => void; open: (id: string) => void; rating?: string | undefined; replayRounds?: ReplayMetadata['rounds'] | undefined;
}) {
  const { t, i18n } = useTranslation('match');
  const [scope, setScope] = useMatchScope('metricsScope');
  const { pathname } = useLocation();
  const team = match.teams.find(item => item.id === player.teamId);
  const name = player.displayName || t('unnamed-player', 'Unnamed player');
  const title = t('mr-stats', 'Player stats');
  const { context } = reportTitle(match, i18n.resolvedLanguage, t('unknown-map', 'Unknown map'));
  const search = new URLSearchParams({ metricsScope: scope, focusPlayer: player.id });
  return <>
    <RoundTimeline match={match} player={player} metrics={metrics} pending={loading} select={select} replayRounds={replayRounds}/>
    <section className="mr-section" id="metrics" aria-labelledby="metrics-title">
      <div className="mr-heading"><div><h2 id="metrics-title">{title}</h2><p><bdi>{name}</bdi> · <bdi>{team?.label ?? '—'}</bdi> · {displayMapName(match.map)}</p></div>
        <div className="mr-actions" data-share-exclude="">
          <button type="button" className="button secondary" aria-haspopup="dialog" onClick={() => open(player.id)}>{t('mr-card', 'Open {{name}}’s card', { name })}</button>
          {!demoBuild && metrics && <ShareButton context={name + ' · ' + context} title={title} image={mapCover(match.map)}
            url={pathname + '?' + search.toString() + '#metrics'}/>}
        </div>
      </div>
      <ScopePicker scope={scope} change={setScope} label={title}/>
      {loading && !metrics ? <DetailsSkeleton/> : <MetricCards metrics={metrics} scope={scope} rating={match.quality === 'VALID' ? rating : null}/>}
    </section>
  </>;
}

export function Discipline({ match, analytics, loading, open }: {
  match: MatchData; analytics: MatchAnalytics | undefined; loading: boolean; open: (id: string) => void;
}) {
  const { t } = useTranslation('match');
  const format = useMatchFormat();
  const rows = match.players.map(player => {
    const metrics = analytics?.players[player.id]?.analytics;
    return { player, damage: metrics?.teamDamage, kills: metrics ? metrics.teamKills : player.scoreboard?.teamKills };
  });
  const incidents = rows.filter(({ damage, kills }) => (damage != null && damage > 0) || (kills != null && kills > 0));
  const incomplete = !rows.length || rows.some(({ damage, kills }) => damage == null || kills == null) || analytics?.availability?.damage !== 'AVAILABLE';
  return <section className="mr-section" id="discipline">
    <div className="mr-heading"><div><h2>{t('mr-discipline', 'Discipline')}</h2><p>{t('mr-discipline-hint', 'Recorded team damage and team kills. These events do not establish intent.')}</p></div></div>
    <div className="mr-card mr-panel">
      {incidents.length ? <table className="mr-table"><thead><tr>
        <th scope="col">{t('player', 'Player')}</th><th scope="col">{t('metrics-team-damage', 'Team damage')}</th><th scope="col">{t('metrics-team-kills', 'Team kills')}</th>
      </tr></thead><tbody>{incidents.map(({ player, damage, kills }) => <tr key={player.id}>
        <th scope="row"><button type="button" className="mr-nick" aria-haspopup="dialog" onClick={() => open(player.id)}><bdi>{player.displayName || t('unnamed-player', 'Unnamed player')}</bdi></button>
          <small className="mr-exposure">{match.teams.find(team => team.id === player.teamId)?.label}</small></th>
        <td>{format.value('teamDamage', damage)}</td><td>{format.number(kills)}</td>
      </tr>)}</tbody></table> : loading ? <Skeleton className="skeleton-line"/> : <p className="mr-note">{incomplete ? t('source-unavailable', 'Unavailable') : t('mr-discipline-empty', 'No team damage or team kills recorded.')}</p>}
      {incidents.length > 0 && incomplete && <p className="mr-note">{t('partial', 'Partial data')}</p>}
    </div>
  </section>;
}
