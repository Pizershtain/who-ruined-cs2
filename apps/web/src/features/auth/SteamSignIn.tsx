import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, useNavigate, useSearchParams } from 'react-router-dom';
import { authSteamStateSchema, type AuthSteamStart } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { ApiClientError } from '../../shared/api/transport.js';
import { useAuth } from './AuthProvider.js';
import { authApi } from './api.js';
import './auth.css';

export function steamErrorMessage(error: unknown, t: TFunction): string {
  switch (error instanceof ApiClientError ? error.code : '') {
    case 'STEAM_LINK_CONFLICT':
      return t('auth-steam-conflict', 'This SteamID cannot be linked to this account. Check which accounts you signed in to.');
    case 'STEAM_FLOW_INVALID':
      return t('auth-steam-invalid', 'This Steam sign-in request could not be verified or has expired. Start again.');
    case 'RATE_LIMITED':
      return t('auth-rate-limited', 'Too many attempts. Try again shortly.');
    case 'AUTH_ORIGIN_NOT_ALLOWED':
      return t('auth-origin', 'Sign-in is unavailable at this site address.');
    case 'INVALID_CREDENTIALS':
      return t('auth-invalid-credentials', 'Incorrect username or password.');
    case 'UNAUTHENTICATED':
    case 'SESSION_EXPIRED':
      return t('auth-expired', 'Your session has ended. Sign in again.');
    default:
      return t('auth-steam-unavailable', 'Steam sign-in is temporarily unavailable.');
  }
}

function useSteamStart() {
  const { t } = useTranslation();
  const { session } = useAuth();
  const pending = useRef(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<unknown>(null);

  async function start(input: AuthSteamStart) {
    if (pending.current) return;
    pending.current = true;
    setBusy(true);
    setError(null);
    try {
      const { url } = input.mode === 'LOGIN'
        ? await authApi.steamStart(input)
        : await session.withAccess(token => authApi.steamStart(input, token));
      window.location.assign(url);
    } catch (reason) {
      setError(reason);
      setBusy(false);
      pending.current = false;
    }
  }
  return { busy, start, message: error == null ? null : steamErrorMessage(error, t) };
}

export function SteamStartButton({ mode, disabled }: { mode: 'LOGIN' | 'LINK'; disabled?: boolean }) {
  const { t } = useTranslation();
  const { busy, start, message } = useSteamStart();
  return <>
    <button className="button secondary" type="button" disabled={disabled || busy} aria-busy={busy} onClick={() => void start({ mode })}>
      {busy ? <span className="spinner" aria-hidden="true"/> : <img src="/who-ruined/ui/steam.svg" alt="" width="21" height="21"/>}
      {mode === 'LINK' ? t('auth-steam-link', 'Link Steam') : t('auth-steam-sign-in', 'Sign in with Steam')}
    </button>
    {message && <p className="inline-alert danger" role="alert">{message}</p>}
  </>;
}

export function SteamReplacement() {
  const { t } = useTranslation();
  const { busy, start, message } = useSteamStart();
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const form = event.currentTarget;
    const password = new FormData(form).get('password');
    form.reset();
    if (typeof password === 'string' && password) void start({ mode: 'REPLACE', password });
  }
  return <details>
    <summary>{t('auth-steam-replace', 'Change linked Steam account')}</summary>
    <p>{t('auth-steam-replace-help', 'Confirm your Who Ruined password and sign in to the new Steam account. The old Steam account will no longer sign in to this profile.')}</p>
    <form onSubmit={submit} aria-busy={busy}>
      <label htmlFor="steam-replacement-password">{t('auth-password', 'Password')}</label>
      <input id="steam-replacement-password" name="password" type="password" autoComplete="current-password" maxLength={1024} required/>
      {message && <p className="inline-alert danger" role="alert">{message}</p>}
      <button className="button secondary" type="submit" disabled={busy}>{t('auth-steam-replace', 'Change linked Steam account')}</button>
    </form>
  </details>;
}

export function SteamReturnPage() {
  const { t } = useTranslation();
  const { t: playerText } = useTranslation('player');
  const { session, snapshot } = useAuth();
  const navigate = useNavigate();
  const [params] = useSearchParams();
  const result = params.get('steam');
  const parsed = authSteamStateSchema.safeParse(params.get('state'));
  const state = parsed.success && params.getAll('state').length === 1 && params.getAll('steam').length === 1 ? parsed.data : null;
  const automatic = useRef<string | null>(null);
  const [error, setError] = useState<unknown>(null);

  useEffect(() => {
    if (!state || result !== 'ready' || snapshot.state === 'CHECKING' || snapshot.busy || automatic.current === state) return;
    automatic.current = state;
    void session.finishSteam(state, false).then(success => {
      if (success) void navigate('/profile', { replace: true });
      else {
        const reason = session.getSnapshot().error;
        if (reason instanceof ApiClientError && reason.code === 'STEAM_LINK_REQUIRED') {
          void navigate('/auth/steam?steam=claim&state=' + state, { replace: true });
          void session.restore();
        } else setError(reason ?? new ApiClientError('STEAM_FLOW_INVALID'));
      }
    });
  }, [navigate, result, session, snapshot.busy, snapshot.state, state]);

  async function claim() {
    if (!state || !snapshot.user || snapshot.busy || result !== 'claim') return;
    setError(null);
    if (await session.finishSteam(state, true)) void navigate('/profile', { replace: true });
    else setError(session.getSnapshot().error ?? new ApiClientError('STEAM_FLOW_INVALID'));
  }

  const needsClaim = result === 'claim' && state !== null && error == null;
  const checking = snapshot.state === 'CHECKING' || snapshot.busy;
  const confirmed = needsClaim && !checking ? snapshot.user : null;
  const pending = result === 'ready' && state && error == null;
  const message = error != null ? steamErrorMessage(error, t)
    : result === 'cancelled' ? t('auth-steam-cancelled', 'Steam sign-in was cancelled.')
    : result === 'unavailable' ? steamErrorMessage(null, t)
    : confirmed ? t('auth-steam-claim-account', 'Allow Steam sign-in for the Who Ruined account {{name}}?', { name: '\u2068' + confirmed.displayName + '\u2069' })
    : needsClaim && checking ? t('auth-checking', 'Checking session…')
    : needsClaim ? t('auth-steam-claim-help', 'This SteamID is already on an account. Sign in to the account you want to keep, then confirm the link.')
    : state && result === 'ready' ? t('auth-checking', 'Checking session…')
    : steamErrorMessage(new ApiClientError('STEAM_FLOW_INVALID'), t);
  return <section className="steam-return">
    <div className="steam-services" aria-hidden="true"><b>Who Ruined</b><i/><b>Steam</b></div>
    <p className="kit-eyebrow">Who Ruined / Steam</p>
    <h1>{needsClaim ? t('auth-steam-link', 'Link Steam') : t('auth-steam-sign-in', 'Sign in with Steam')}</h1>
    <p role={error != null ? 'alert' : 'status'}>{message}</p>
    <div className="steam-return-actions">
      {pending || checking ? <span className="spinner" aria-hidden="true"/>
        : confirmed ? <>
          <button className="button primary" type="button" onClick={() => void claim()}>
            {t('auth-steam-confirm-link', 'Confirm Steam link')}
          </button>
          <Link className="button secondary" replace to="/profile?tab=about">
            {t('auth-steam-decline', 'Do not link Steam')}
          </Link>
        </> : needsClaim ? <Link className="button primary" replace to={'/login?steam=' + state}>
          {t('auth-login', 'Sign in')}
        </Link> : <Link className="button secondary" replace to={snapshot.user ? '/profile?tab=about' : '/login'}>
          {snapshot.user ? playerText('profile-tab-about', 'About me') : t('auth-login', 'Sign in')}
        </Link>}
    </div>
  </section>;
}
