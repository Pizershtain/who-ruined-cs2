import { useContext, useState } from 'react';
import { useTranslation } from 'react-i18next';
import { Link, useLocation, useSearchParams } from 'react-router-dom';
import { MapCover, ProfileAvatar, ProfileSection, ProfilePublicLink } from '../ProfileSection.js';
import { ProfileScope } from '../metrics.js';
import { SideTabs, useSharedSide, type ProfileSide } from '../ProfileTabs.js';
import { SideStatistics } from '../SideStatistics.js';
import { PerformanceRadar, PerformanceTrends } from './Charts.js';
import {
  byMap,
  compare,
  initialFilters,
  metric,
  metrics,
  periods,
  sample,
  verifiedRounds,
  type Filters,
  type MetricId,
  type Outcome,
  type Period,
  type Row,
} from './model.js';
import { useAnalyticsText } from './locale.js';
import material from '../../../shared/ui/share-material.js';
import './analytics.css';

function Coverage({ stat, id }: { stat: ReturnType<typeof metric>; id: MetricId }) {
  const { label, number } = useAnalyticsText();
  if (!stat.partial || stat.value === null) return null;
  return (
    <small className="ac-note">
      {label('partial')} ·{' '}
      <bdi>
        {number(stat.observed)} / {number(stat.total)}
      </bdi>
      {id !== 'rating' && stat.denominator !== null && (
        <>
          {' '}
          ·{' '}
          <bdi>
            {number(stat.numerator)} / {number(stat.denominator)}
          </bdi>
        </>
      )}
    </small>
  );
}

function Selection({ rows, nickname }: { rows: readonly Row[]; nickname: string }) {
  const { label, number, value } = useAnalyticsText();
  const { t } = useTranslation('player');
  const [side, setSide] = useState<ProfileSide>(useSharedSide());
  const rounds = verifiedRounds(rows);
  const outcomes = (['WIN', 'LOSS', 'DRAW', 'UNKNOWN'] as const)
    .map((outcome) => ({
      outcome,
      count: rows.filter((row) => row.player.outcome === outcome).length,
    }))
    .filter((item) => item.count > 0);
  return (
    <ProfileSection id="analysis-selection" shareParams={{ side }}
      title={label('overview')}
      nickname={nickname}
      subtitle={
        <>
          <ProfileScope matches={rows.length} rounds={rounds.value} />
          {rounds.partial && <> · {label('partial')}</>}
        </>
      }
    >
      <SideTabs side={side} onChange={setSide} />
      {side === 'all' ? (
        <dl className="ac-stats pa-stats">
          {(['winRate', 'rating', 'adr', 'kd', 'kast'] as const).map((id) => {
            const stat = metric(rows, id);
            return (
              <div key={id}>
                <dt>
                  {id === 'rating'
                    ? t('profile-average-h3', 'Average H3')
                    : id === 'winRate'
                      ? t('profile-win-rate', 'Win rate')
                      : id === 'kast'
                        ? 'KAST'
                        : label(id)}
                </dt>
                <dd>
                  <bdi>{stat.applicable ? value(id, stat.value) : label('inapplicable')}</bdi>
                </dd>
                {id === 'winRate' && (
                  <dd className="ac-note">
                    {outcomes.map((o) => label(o.outcome) + ' ' + number(o.count)).join(' · ')}
                  </dd>
                )}
                {stat.partial && (
                  <dd>
                    <Coverage stat={stat} id={id} />
                  </dd>
                )}
              </div>
            );
          })}
        </dl>
      ) : (
        <SideStatistics side={side} matches={rows} total={rows.length} />
      )}
      {rows.length === 1 && <p>{label('one')}</p>}
    </ProfileSection>
  );
}

function MapResults({
  rows,
  nickname,
  selectMap,
}: {
  rows: readonly Row[];
  nickname: string;
  selectMap: (map: string) => void;
}) {
  const { label, number, value } = useAnalyticsText();
  const { t } = useTranslation('player');
  const [params] = useSearchParams();
  const [sort, setSort] = useState<'count' | 'winRate'>(params.get('sort') === 'winRate' ? 'winRate' : 'count');
  const maps = byMap(rows, sort);
  return (
    <ProfileSection id="analysis-maps" shareParams={{ sort }}
      title={label('maps')}
      nickname={nickname}
      subtitle={t('profile-map-scope', 'Data for each map in the selected history.')}
    >
      <div className="ac-actions ac-segments" role="group" aria-label={label('sort')}>
        {(['count', 'winRate'] as const).map((item) => (
          <button
            type="button"
            className="button secondary"
            key={item}
            aria-pressed={sort === item}
            onClick={() => setSort(item)}
          >
            {item === 'count' ? label(item) : t('profile-win-rate', 'Win rate')}
          </button>
        ))}
      </div>
      <div className="ac-panel pa-maps">
        {maps.map(({ map, matches, rate }) => (
          <div key={map === null ? 'null' : 'map:' + map} className="pa-map">
            <MapCover map={map} />
            <div>
              {map ? (
                <button type="button" onClick={() => selectMap(map)}>
                  <bdi>{map}</bdi>
                </button>
              ) : (
                <b>{label('UNKNOWN')}</b>
              )}
              <small>
                {label('count')} {number(matches.length)} · {value('winRate', rate.value)} ·{' '}
                {matches.length === 1
                  ? label(matches[0]!.player.outcome)
                  : [
                      label('wins') + ' ' + number(matches.filter((m) => m.player.outcome === 'WIN').length),
                      label('losses') + ' ' + number(matches.filter((m) => m.player.outcome === 'LOSS').length),
                    ].join(' · ')}
              </small>
              {matches.length > 1 && (
                <small>
                  {label('mapTrend')} ·{' '}
                  {matches
                    .slice(0, 5)
                    .map((m) => label(m.player.outcome))
                    .join(' · ')}
                </small>
              )}
              <Coverage stat={rate} id="winRate" />
            </div>
            {(['rating', 'adr'] as const).map((id) => {
              const stat = metric(matches, id);
              return (
                <div key={id}>
                  <small>{label(id)}</small>
                  <bdi>{value(id, stat.value)}</bdi>
                  <Coverage stat={stat} id={id} />
                </div>
              );
            })}
          </div>
        ))}
        {maps.some((group) => group.rate.observed < 5) && <small>{label('smallMap')}</small>}
      </div>
    </ProfileSection>
  );
}

type Change = ReturnType<typeof compare>;
function PeriodComparison({
  recent,
  previous,
  mode,
  setMode,
  changes,
  nickname,
}: {
  recent: readonly Row[];
  previous: readonly Row[];
  mode: Period;
  setMode: (mode: Period) => void;
  changes: Change[];
  nickname: string;
}) {
  const { label, number, value } = useAnalyticsText();
  const { t } = useTranslation('player');
  const delta = (change: Change) => {
    const amount = value(change.id, change.delta, true);
    return change.delta !== null && (change.id === 'winRate' || change.id === 'kast')
      ? t('profile-percent-points', '{{amount}} pp', { amount })
      : amount;
  };
  return (
    <ProfileSection id="analysis-comparison"
      title={label('compare')}
      nickname={nickname}
      subtitle={
        <>
          A · {label('recent')} {number(recent.length)}{' '}
          {previous.length > 0 && (
            <>
              {' '}
              / B · {label('previous')} {number(previous.length)}
            </>
          )}
        </>
      }
    >
      <label>
        {t('profile-period-size', 'Period size')}
        <select value={mode} onChange={(event) => setMode(event.target.value as Period)}>
          <option value="half">{label('half')}</option>
          <option value="1">{t('profile-match-vs-match', 'Match vs match')}</option>
          <option value="10">{label('ten')}</option>
          <option value="20">{label('twenty')}</option>
          <option value="none">{label('none')}</option>
        </select>
      </label>
      {previous.length > 0 ? (
        <div className="ac-panel">
          <div className="ac-actions">
            <span className="ac-tag" data-period="A">
              A · {label('recent')}
            </span>
            <span className="ac-tag" data-period="B">
              B · {label('previous')}
            </span>
          </div>
          <div className="pa-scroll" tabIndex={0} role="region" aria-label={label('compare')}>
            <table>
              <thead>
                <tr>
                  <th scope="col">{label('metric')}</th>
                  <th scope="col">A · {number(recent.length)}</th>
                  <th scope="col">B · {number(previous.length)}</th>
                  <th scope="col">{label('delta')}</th>
                </tr>
              </thead>
              <tbody>
                {changes.map((change) => (
                  <tr key={change.id}>
                    <th scope="row">{label(change.id)}</th>
                    {[change.after, change.before].map((stat, i) => (
                      <td key={i}>
                        <bdi>{stat.applicable ? value(change.id, stat.value) : label('inapplicable')}</bdi>
                        <Coverage stat={stat} id={change.id} />
                      </td>
                    ))}
                    <td data-direction={change.direction}>
                      <bdi>{delta(change)}</bdi>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          <details>
            <summary>{label('relative')}</summary>
            <dl className="ac-facts">
              {changes.map((change) => (
                <div key={change.id}>
                  <dt>{label(change.id)}</dt>
                  <dd>{change.relative === null ? '—' : number(change.relative) + '%'}</dd>
                </div>
              ))}
            </dl>
          </details>
        </div>
      ) : (
        <p className="ac-panel">{mode === 'none' ? label('none') : label('insufficient')}</p>
      )}
    </ProfileSection>
  );
}

function Insights({ changes, nickname }: { changes: Change[]; nickname: string }) {
  const { label, number, value } = useAnalyticsText();
  const { t } = useTranslation('player');
  const options = changes.filter((c) => c.delta !== null && ['adr', 'rating', 'kd', 'kast'].includes(c.id));
  const lead = options.find((c) => c.id === 'adr') ?? options[0];
  const basis = (stat: Change['after'], id: MetricId) =>
    id === 'adr'
      ? t('profile-damage-rounds', '{{damage}} damage / {{rounds}} rounds', {
          damage: number(stat.numerator),
          rounds: number(stat.denominator),
        })
      : value(id, stat.value);
  return (
    <ProfileSection id="analysis-changes"
      title={label('insights')}
      nickname={nickname}
      subtitle={t('profile-change-scope', 'Comparison of the selected periods')}
    >
      <div className="ac-panel">
        {lead ? (
          <>
            <h3>
              {label(lead.id)} · {label(lead.direction)} <bdi>{value(lead.id, lead.delta, true)}</bdi>
            </h3>
            <dl className="ac-facts">
              {[lead.after, lead.before].map((stat, i) => (
                <div key={i}>
                  <dt>
                    {i === 0 ? label('recent') : label('previous')} · {number(stat.total)}
                  </dt>
                  <dd>
                    {basis(stat, lead.id)}
                    <Coverage stat={stat} id={lead.id} />
                  </dd>
                </div>
              ))}
            </dl>
            {options.some((c) => c.small) && <small>{label('small')}</small>}
          </>
        ) : (
          <p>{label('insufficient')}</p>
        )}
      </div>
    </ProfileSection>
  );
}

export function Dashboard({ history, publicName, incomplete = false }: {
  history: readonly Row[];
  publicName?: string | null | undefined;
  incomplete?: boolean;
}) {
  const { label, number } = useAnalyticsText();
  const { t } = useTranslation('player');
  const publicLink = useContext(ProfilePublicLink);
  const { pathname, search } = useLocation();
  const params = new URLSearchParams(search);
  const shared = material.target(pathname, params.get('share') ?? '', Object.fromEntries(params), 'en')?.values;
  const [filters, setFilters] = useState<Filters>(() => ({
    ...initialFilters, limit: Number(shared?.limit ?? 0), map: shared?.map ?? '',
    from: shared?.from ?? '', to: shared?.to ?? '', outcome: (shared?.outcome ?? '') as Filters['outcome'],
  }));
  const [mode, setMode] = useState<Period>((shared?.period ?? 'half') as Period);
  const query = new URLSearchParams({ ...filters, limit: String(filters.limit), period: mode });
  const profileLink = shared && publicLink ? publicLink : '/profile';
  const select = <K extends keyof Filters>(key: K, value: Filters[K]) =>
    setFilters((old) => ({ ...old, [key]: value }));
  const rows = sample(history, filters),
    { recent, previous } = periods(rows, mode);
  const name = publicName || history[0]?.player.displayName || t('unnamed', 'Unnamed player');
  const mapNames = [...new Set(history.flatMap((row) => (row.map ? [row.map] : [])))].sort();
  const changes = metrics.map((id) => compare(previous, recent, id));
  const invalid = !!(filters.from && filters.to && filters.from > filters.to);
  return (
    <article className="ac-page pa-page">
      <header className="ac-hero pa-hero">
        <div>
          <Link to={profileLink} className="ac-eyebrow">
            {label('profile')} / {label('title')}
          </Link>
          <h1>{label('title')}</h1>
          <p>{t('profile-analytics-help', 'Metric trends and period comparisons.')}</p>
        </div>
        <Link to={profileLink} className="ac-identity">
          <ProfileAvatar nickname={name} />
          <div>
            <small>{t('profile-player', 'Player')}</small>
            <bdi>{name}</bdi>
          </div>
        </Link>
      </header>
      <ProfileSection
        title={label('filters')}
        subtitle={t('profile-filter-help', 'Filters apply to all sections below.')}
        id="ac-sample"
      >
        <div className="ac-panel">
          <div className="pa-controls">
            <label>
              {label('limit')}
              <select value={filters.limit} onChange={(e) => select('limit', Number(e.target.value))}>
                {[0, 10, 20, 40].map((n) => (
                  <option key={n} value={n}>
                    {n ? number(n) : label('all')}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {label('map')}
              <select value={filters.map} onChange={(e) => select('map', e.target.value)}>
                <option value="">{label('all')}</option>
                {mapNames.map((map) => (
                  <option key={map}>{map}</option>
                ))}
              </select>
            </label>
            <label>
              {label('result')}
              <select value={filters.outcome} onChange={(e) => select('outcome', e.target.value as Outcome | '')}>
                <option value="">{label('all')}</option>
                {(['WIN', 'LOSS', 'DRAW', 'UNKNOWN'] as const).map((v) => (
                  <option key={v} value={v}>
                    {label(v)}
                  </option>
                ))}
              </select>
            </label>
            <label>
              {label('from')}
              <input
                type="date"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'ac-date-error' : undefined}
                value={filters.from}
                max={filters.to || undefined}
                onChange={(e) => select('from', e.target.value)}
              />
            </label>
            <label>
              {label('to')}
              <input
                type="date"
                aria-invalid={invalid}
                aria-describedby={invalid ? 'ac-date-error' : undefined}
                value={filters.to}
                min={filters.from || undefined}
                onChange={(e) => select('to', e.target.value)}
              />
            </label>
          </div>
          {invalid && (
            <p className="inline-alert danger" id="ac-date-error" role="alert">
              {label('invalid')}
            </p>
          )}
          <div className="ac-pagination">
            <button type="button" className="button secondary" onClick={() => setFilters(initialFilters)}>
              {label('reset')}
            </button>
            <small role="status">
              {t('profile-selected', 'Selected {{selected}} of {{loaded}} loaded matches', {
                selected: number(rows.length),
                loaded: number(history.length),
              })}
            </small>
          </div>
        </div>
      </ProfileSection>
      {!rows.length ? (
        !invalid && !incomplete && (
          <div role="status" className="ac-panel ac-empty">
            <p>{history.length ? label('noFilter') : label('empty')}</p>
            {!history.length && (
              <Link className="button primary" to="/analyze">
                {t('profile-add-match', 'Add a match')}
              </Link>
            )}
          </div>
        )
      ) : (
        <ProfilePublicLink.Provider value={publicLink && publicLink + '?' + query}>
          <Selection rows={rows} nickname={name} />
          <PerformanceTrends rows={rows} initialMetric="adr" />
          <PeriodComparison
            recent={recent}
            previous={previous}
            mode={mode}
            setMode={setMode}
            changes={changes}
            nickname={name}
          />
          <PerformanceRadar recent={recent} previous={previous} nickname={name} />
          <MapResults
            rows={rows}
            nickname={name}
            selectMap={(map) => {
              select('map', map);
              const section = document.getElementById('ac-sample');
              section?.focus({ preventScroll: true });
              section?.scrollIntoView();
            }}
          />
          {mode !== 'none' && <Insights changes={changes} nickname={name} />}
        </ProfilePublicLink.Provider>
      )}
    </article>
  );
}
