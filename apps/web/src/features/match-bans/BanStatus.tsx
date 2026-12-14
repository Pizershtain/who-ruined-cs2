import { useId, useState } from 'react';
import { useTranslation } from 'react-i18next';
import type { FaceitSanction, MatchData, SteamBanStatus, FaceitBanStatus } from '@who-ruined/contracts';
import { bansForPlayer, useMatchBanStatus } from './queries.js';
import './ban-status.css';

type BanStatusQuery = ReturnType<typeof useMatchBanStatus>;

export function SanctionsBadge() {
  const { t } = useTranslation('match');
  return <span className="pill warning ban-status-tag">{t('ban-marker', 'Sanctions')}</span>;
}

export function BanStatusFeedback({ query, labelled = false }: { query: BanStatusQuery; labelled?: boolean }) {
  const { t } = useTranslation('match');
  if (!query.isPending && !query.isError) return null;
  return <div className="ban-status-feedback" role="status">
    {labelled && <strong>{t('ban-check', 'Ban check')}</strong>}
    {query.isPending ? <span className="muted">{t('loading', { ns: 'translation', defaultValue: 'Loading…' })}</span> : <>
      <span>{t('ban-error', 'Could not load ban information.')}</span>
      <button className="button secondary" type="button" disabled={query.isFetching} onClick={() => void query.refetch()}>
        {t('retry', { ns: 'translation', defaultValue: 'Try again' })}
      </button>
    </>}
  </div>;
}

function SourceStatus({ source }: { source: SteamBanStatus | FaceitBanStatus }) {
  const { t } = useTranslation('match');
  switch (source.status) {
    case 'NO_BANS': return <p>{t('ban-none', 'No sanctions found.')}</p>;
    case 'ACCOUNT_NOT_FOUND': return <p>{t('ban-no-account', 'No FACEIT account found for CS2.')}</p>;
    case 'NOT_CONFIGURED': return <p>{t('source-unavailable', 'Unavailable')}</p>;
    case 'UNAVAILABLE':
    case 'ERROR': return <p>{t('ban-error', 'Could not load ban information.')}</p>;
    case 'PARTIAL': return <><p>{t('partial', 'Partial data')}</p><p>{t('ban-error', 'Could not load ban information.')}</p></>;
    case 'BANS_FOUND': return null;
  }
}

function BanDate({ value }: { value: string }) {
  const { i18n } = useTranslation();
  const format = new Intl.DateTimeFormat(i18n.resolvedLanguage, { dateStyle: 'medium', timeStyle: 'short' });
  return <time dateTime={value}><bdi>{format.format(new Date(value))}</bdi></time>;
}

function CheckedAt({ source }: { source: SteamBanStatus | FaceitBanStatus }) {
  const { t } = useTranslation('match');
  return source.checkedAt && <p className="ban-checked muted">
    {t('ban-checked', 'Checked')} <BanDate value={source.checkedAt}/>
  </p>;
}

function SteamDetails({ steam }: { steam: SteamBanStatus }) {
  const { t, i18n } = useTranslation('match');
  const number = new Intl.NumberFormat(i18n.resolvedLanguage);
  return <div className="ban-provider">
    <h3>Steam</h3>
    <SourceStatus source={steam}/>
    {steam.data && <>
      <dl className="ban-fields">
        <div><dt>VAC</dt><dd>{steam.data.vacBanned && steam.data.vacBanCount === 0
          ? <SanctionsBadge/> : number.format(steam.data.vacBanCount)}</dd></div>
        <div><dt>{t('ban-game-count', 'Game bans')}</dt><dd>{number.format(steam.data.gameBanCount)}</dd></div>
        {steam.status === 'BANS_FOUND' && <div><dt>{t('ban-days', 'Days since latest ban')}</dt><dd>{number.format(steam.data.daysSinceLastBan)}</dd></div>}
      </dl>
      {steam.data.gameBanCount > 0 && <p className="muted">{t('ban-game-unknown', 'Steam did not identify the game.')}</p>}
    </>}
    <CheckedAt source={steam}/>
  </div>;
}

function Sanction({ item }: { item: FaceitSanction }) {
  const { t } = useTranslation('match');
  const status = item.active === true ? t('ban-active', 'Active') : item.active === false
    ? t('ban-inactive', 'Inactive') : t('unknown', 'Unknown');
  return <li className="ban-faceit-item">
    <div className="ban-faceit-heading">
      {item.game && <bdi>{item.game}</bdi>}
      <span className="pill">{status}</span>
    </div>
    <dl className="ban-fields">
      {item.type && <div><dt>{t('ban-type', 'Type')}</dt><dd><bdi>{item.type}</bdi></dd></div>}
      {item.reason && <div><dt>{t('ban-reason', 'Reason')}</dt><dd><bdi>{item.reason}</bdi></dd></div>}
      {item.startsAt && <div><dt>{t('ban-start', 'Starts')}</dt><dd><BanDate value={item.startsAt}/></dd></div>}
      <div><dt>{t('ban-end', 'Ends')}</dt><dd>{item.endsAt ? <BanDate value={item.endsAt}/> : t('unknown', 'Unknown')}</dd></div>
    </dl>
  </li>;
}

function FaceitDetails({ faceit }: { faceit: FaceitBanStatus }) {
  return <div className="ban-provider">
    <h3>FACEIT</h3>
    <SourceStatus source={faceit}/>
    {!!faceit.data?.sanctions.length && <ul className="ban-faceit-list">
      {faceit.data.sanctions.map((item, index) => <Sanction key={index} item={item}/>)}
    </ul>}
    <CheckedAt source={faceit}/>
  </div>;
}

type ProviderStatus = SteamBanStatus | FaceitBanStatus;
type Result = NonNullable<ReturnType<typeof bansForPlayer>>;

function isUnavailable(source: ProviderStatus) {
  return source.status === 'ERROR' || source.status === 'UNAVAILABLE' || source.status === 'NOT_CONFIGURED';
}

function InlineSources({ result, query }: { result: Result; query: BanStatusQuery }) {
  const { t } = useTranslation('match');
  // The endpoint returns both providers on each retry. A failed refresh of the
  // other provider must not erase a verified result, or make it look current.
  const [previous, setPrevious] = useState<Result>();
  const steam = previous && isUnavailable(result.steam) && !isUnavailable(previous.steam) ? previous.steam : result.steam;
  const faceit = previous && isUnavailable(result.faceit) && !isUnavailable(previous.faceit) ? previous.faceit : result.faceit;
  const refresh = () => {
    setPrevious({ ...result, steam, faceit });
    void query.refetch({ cancelRefetch: false });
  };
  return <div className="ban-inline-sources" aria-busy={query.isFetching}>
    {([steam, faceit] as const).map(source => {
      const isSteam = source.source === 'STEAM';
      const name = isSteam ? 'Steam' : 'FACEIT';
      const current = isSteam ? result.steam : result.faceit;
      const stale = current !== source || query.isError;
      const failed = stale || isUnavailable(current) || current.status === 'PARTIAL';
      const retryLabel = t('ban-refresh', 'Check {{provider}} again', { provider: name });
      return <div className="ban-inline-source" key={source.source}>
        <div className="ban-inline-provider" data-provider={source.source}>
        <details>
          <summary>
            <img src={isSteam ? '/who-ruined/ui/steam-small.svg' : '/who-ruined/ui/faceit.svg'} width="24" height="24" alt=""/>
            <strong>{name}</strong>
            <span className="ban-outcome" data-status={source.status}>
              {source.status === 'BANS_FOUND' ? <SanctionsBadge/>
                : source.status === 'PARTIAL' ? <>{t('partial', 'Partial data')}{source.data.sanctions.length > 0 && <SanctionsBadge/>}</>
                : source.status === 'NO_BANS' ? t('ban-none', 'No sanctions found.')
                : source.status === 'ACCOUNT_NOT_FOUND' ? t('ban-no-account', 'No FACEIT account found for CS2.')
                : t('source-unavailable', 'Unavailable')}
              {stale && <small>{t('ban-previous', 'Last confirmed result')}</small>}
            </span>
          </summary>
          {stale && <p role="status">{t('ban-error', 'Could not load ban information.')}</p>}
          {source.source === 'STEAM' ? <SteamDetails steam={source}/> : <FaceitDetails faceit={source}/>}
        </details>
        {failed && <button className="ban-inline-retry" type="button" disabled={query.isFetching}
          aria-label={retryLabel} title={retryLabel} onClick={refresh}>
          <img alt="" src="/who-ruined/ui/retry.svg" width="18" height="18"/>
        </button>}
        </div>
        <CheckedAt source={source}/>
      </div>;
    })}
  </div>;
}

export function PlayerBanStatus({ matchId, player, inline = false }: {
  matchId: string; player: Pick<MatchData['players'][number], 'id' | 'steamId'>;
  inline?: boolean;
}) {
  const { t } = useTranslation('match');
  const titleId = useId();
  const query = useMatchBanStatus(player.steamId ? matchId : undefined);
  const result = query.data?.matchId === matchId ? bansForPlayer(query.data, player) : undefined;
  const unverified = !player.steamId || query.data?.unverifiedPlayerIds.includes(player.id);
  return <section className={inline ? 'ban-inline' : 'panel ban-details'} aria-labelledby={titleId}>
    <h2 id={titleId}>{t('ban-check', 'Ban check')}</h2>
    {unverified ? <p>{t('ban-unverified', 'SteamID64 is unavailable.')}</p> : <>
      {(!inline || !result) && <BanStatusFeedback query={query}/>}
      {result ? inline ? <InlineSources key={JSON.stringify([matchId, player.id, player.steamId])} result={result} query={query}/> : <div className="ban-provider-grid">
        <SteamDetails steam={result.steam}/>
        <FaceitDetails faceit={result.faceit}/>
      </div> : query.data && !query.isError && <p>{t('source-unavailable', 'Unavailable')}</p>}
    </>}
  </section>;
}
