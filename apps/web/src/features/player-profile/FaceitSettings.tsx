import { useEffect, useRef, useState } from 'react';
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import { faceitAccountSchema, faceitFinishSchema, faceitRedirectSchema, type FaceitAccount } from '@who-ruined/contracts';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import { z } from 'zod';
import { useAuth } from '../auth/index.js';
import { ApiClientError, request } from '../../shared/api/transport.js';

type Action = { name: 'start'; revision: string | null } | { name: 'finish'; state: string }
  | { name: 'unlink' | 'refresh'; revision: string };

export function FaceitSettings({ userId }: { userId: string }) {
  const { t } = useTranslation();
  const { session } = useAuth();
  const client = useQueryClient();
  const [params, setParams] = useSearchParams();
  const [notice, setNotice] = useState<string | null>(null);
  const completed = useRef(false);
  const queryKey = ['auth-faceit', userId] as const;
  const account = useQuery({
    queryKey, retry: false, gcTime: 0, refetchInterval: 60_000,
    queryFn: ({ signal }) => session.withAccess(token => request('/api/v1/auth/faceit', {
      headers: { Authorization: 'Bearer ' + token }, cache: 'no-store', signal,
    }, faceitAccountSchema)),
  });
  const { mutate, isPending, error, reset } = useMutation({
    gcTime: 0, retry: false,
    mutationFn: (action: Action) => session.withAccess(async token => {
      const { name, ...body } = action;
      const options = {
        method: 'POST', headers: { Authorization: 'Bearer ' + token, 'Content-Type': 'application/json' },
        body: JSON.stringify(body), signal: AbortSignal.timeout(12_000), cache: 'no-store',
      } as const;
      const path = '/api/v1/auth/faceit/' + name;
      if (name === 'start') return request(path, options, faceitRedirectSchema);
      await request(path, options, z.undefined());
      return null;
    }),
    onSuccess: async result => {
      if (result) window.location.assign(result.url);
      else {
        // The initial GET can still be in flight when the OAuth callback finishes.
        await client.cancelQueries({ queryKey, exact: true });
        await client.invalidateQueries({ queryKey, exact: true });
      }
    },
  });
  const link = account.data?.link;
  const outcome = params.get('faceit');
  useEffect(() => {
    if (!outcome || completed.current) return;
    completed.current = true;
    const parsed = faceitFinishSchema.safeParse({ state: params.get('state') });
    const clean = new URLSearchParams(params);
    clean.delete('state');
    clean.delete('faceit');
    setParams(clean, { replace: true, preventScrollReset: true });
    if (outcome === 'ready' && parsed.success) mutate({ name: 'finish', state: parsed.data.state });
    else setNotice(outcome);
  }, [outcome, params, setParams, mutate]);

  const lastRefresh = useRef<string | null>(null);
  useEffect(() => {
    if (!link || outcome || isPending || account.isFetching || error) return;
    const key = link.revision + link.refreshAt;
    if (lastRefresh.current === key || (link.refreshAt && Date.parse(link.refreshAt) > Date.now())) return;
    lastRefresh.current = key;
    mutate({ name: 'refresh', revision: link.revision });
  }, [account.isFetching, link, outcome, isPending, error, mutate]);

  const code = error instanceof ApiClientError ? error.code : null;
  const unavailable = t('faceit-unavailable', 'FACEIT is unavailable.');
  const message = code === 'FACEIT_LINK_CONFLICT' ? t('faceit-conflict', 'This FACEIT account is already linked or the link has changed.')
    : code === 'FACEIT_FLOW_INVALID' || notice === 'invalid' ? t('faceit-invalid', 'The FACEIT request expired or is invalid.')
    : notice === 'cancelled' ? t('faceit-cancelled', 'FACEIT linking cancelled.')
    : error || account.error || notice || account.data?.configured === false ? unavailable : null;
  return <section className="ac-panel ac-account" aria-busy={isPending || account.isFetching}>
    <div className="ac-actions">
      <h3>FACEIT</h3>
      {link && <span className="ac-tag" data-result="WIN">{t('faceit-verified', 'Verified via FACEIT')}</span>}
    </div>
    {message && <p role="status">{message}</p>}
    {link && <FaceitProfile link={link} />}
    {(account.isPending || isPending) && <p role="status">{t('refreshing', 'Updating…')}</p>}
    <div className="ac-actions">
      {account.data?.configured && <button className="button secondary" type="button" disabled={isPending}
        onClick={() => { setNotice(null); mutate({ name: 'start', revision: link?.revision ?? null }); }}>
        {link ? t('faceit-replace', 'Change FACEIT account') : t('faceit-link', 'Link FACEIT')}
      </button>}
      {(account.isError || error) && <button className="button secondary" type="button" disabled={isPending}
        onClick={() => { setNotice(null); reset(); lastRefresh.current = null; void account.refetch(); }}>{t('retry', 'Try again')}</button>}
    </div>
    {link && <details key={link.revision}>
      <summary>{t('faceit-unlink', 'Unlink FACEIT')}</summary>
      <button type="button" className="button secondary" disabled={isPending}
        onClick={() => { setNotice(null); mutate({ name: 'unlink', revision: link.revision }); }}>
        {t('faceit-unlink', 'Unlink FACEIT')} · <bdi>{link.data?.nickname ?? link.playerId}</bdi>
      </button>
    </details>}
  </section>;
}

function FaceitProfile({ link }: { link: NonNullable<FaceitAccount['link']> }) {
  const { t, i18n } = useTranslation();
  const { t: player } = useTranslation('player');
  const { t: match } = useTranslation('match');
  const { data, status, steamComparison } = link;
  const stats = data?.cs2;
  const number = new Intl.NumberFormat(i18n.language, { maximumFractionDigits: 2 });
  const date = new Intl.DateTimeFormat(i18n.language, { dateStyle: 'medium', timeStyle: 'short' });
  const fields = stats ? [
    ['ELO', stats.elo], [t('faceit-level', 'Skill level'), stats.level], [player('analytics-count', 'Matches'), stats.matches],
    [player('profile-wins', 'Wins'), stats.wins], [player('analytics-win-rate', 'Win rate (%)'), stats.winRate],
    ['Ø K/D', stats.averageKd], ['Ø HS %', stats.averageHeadshots],
  ] as const : [];
  return <>
    <div className="ac-actions">
      {data?.avatar && <img src={data.avatar} width="48" height="48" referrerPolicy="no-referrer" alt="" />}
      {data?.nickname && <a className="button secondary" target="_blank" rel="noreferrer"
        href={'https://www.faceit.com/en/players/' + encodeURIComponent(data.nickname)}><bdi>{data.nickname}</bdi> ↗</a>}
    </div>
    <dl className="ac-facts">
      <div><dt>FACEIT ID</dt><dd><bdi>{link.playerId}</bdi></dd></div>
      <div><dt>SteamID64</dt><dd><bdi>{data?.steamId ?? '—'}</bdi></dd></div>
      {fields.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value === null ? '—' : number.format(value)}</dd></div>)}
      {data && <div><dt>{match('ban-checked', 'Checked')}</dt><dd><time dateTime={data.checkedAt}>{date.format(new Date(data.checkedAt))}</time></dd></div>}
    </dl>
    {steamComparison === 'MISMATCH' ? <p role="alert">{t('faceit-mismatch', 'Steam IDs differ. Statistics are kept separate.')}</p>
      : steamComparison === 'MATCH' ? <p>{t('faceit-match', 'Steam IDs match.')}</p>
      : <p>{t('faceit-unknown', 'Steam ID match not confirmed.')}</p>}
    {status === 'NO_CS2' && <p>{t('faceit-no-cs2', 'No CS2 profile on FACEIT.')}</p>}
    {status === 'RATE_LIMITED' && <p>{t('auth-rate-limited', 'Too many attempts. Try again shortly.')}</p>}
    {status === 'PARTIAL' && <p>{t('faceit-partial', 'Some FACEIT statistics are unavailable.')}</p>}
    {(status === 'NOT_CONFIGURED' || status === 'UNAVAILABLE') &&
      <p>{data ? t('refresh-failed', 'Could not refresh. Your last loaded data is still shown.') : t('faceit-unavailable', 'FACEIT is unavailable.')}</p>}
  </>;
}
