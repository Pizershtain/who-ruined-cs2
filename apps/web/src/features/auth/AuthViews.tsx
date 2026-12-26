import { useEffect, useRef, useState, type FormEvent } from 'react';
import { Link, Navigate, useLocation, useNavigate, useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { TFunction } from 'i18next';
import { authLoginSchema, authRegistrationSchema, authSteamStateSchema } from '@who-ruined/contracts';
import { ApiClientError } from '../../shared/api/transport.js';
import { demoBuild } from '../../shared/env.js';
import { mapBackground } from '../../shared/map-art.js';
import { useAuth } from './AuthProvider.js';
import { NewPasswordHint } from './PasswordForm.js';
import { SteamStartButton, steamErrorMessage } from './SteamSignIn.js';

function authMessage(error: unknown, t: TFunction, registering = false): string {
  switch (error instanceof ApiClientError ? error.code : '') {
    case 'INVALID_CREDENTIALS': return t('auth-invalid-credentials', 'Incorrect username or password.');
    case 'INVALID_REQUEST': return t('auth-invalid-input', 'Enter a valid username and password.');
    case 'SESSION_EXPIRED':
    case 'UNAUTHENTICATED': return t('auth-expired', 'Your session has ended. Sign in again.');
    case 'RATE_LIMITED': return registering
      ? t('auth-register-rate', 'Too many account creation attempts. Try again shortly.')
      : t('auth-rate-limited', 'Too many attempts. Try again shortly.');
    case 'USERNAME_TAKEN': return t('auth-username-taken', 'This username is already taken.');
    case 'STEAM_LINK_CONFLICT': return steamErrorMessage(error, t);
    case 'AUTH_ORIGIN_NOT_ALLOWED': return t('auth-origin', 'Sign-in is unavailable at this site address.');
    case 'AUTH_SESSION_UNCERTAIN': return t('auth-restore-uncertain', 'The session could not be restored safely. Sign in again.');
    default: return registering
      ? t('auth-register-unavailable', 'Could not create an account. Try again later.')
      : t('auth-unavailable', 'Sign-in is temporarily unavailable.');
  }
}

export function AuthNavigation() {
  const { t, i18n } = useTranslation();
  const { t: playerText } = useTranslation('player');
  const { session, snapshot } = useAuth();
  const navigate = useNavigate();
  async function signOut() {
    await session.logout();
    if (session.getSnapshot().state === 'GUEST') void navigate('/', { replace: true });
  }
  if (demoBuild) return null;
  if (snapshot.state === 'AUTHENTICATED' && snapshot.user) {
    const name = snapshot.user.displayName.trim();
    const initials = Array.from(name).slice(0, 2).join('').toLocaleUpperCase(i18n.resolvedLanguage);
    return <div className="account-controls">
      <Link className="account-name" to="/profile" aria-label={t('auth-signed-in', 'Signed in as {{name}}', { name: snapshot.user.displayName })}>
        <span className="account-avatar" aria-hidden="true">{initials}</span>
        <bdi>{snapshot.user.displayName}</bdi>
      </Link>
      <Link className="mobile-only" to="/profile">{playerText('profile-personal', 'My profile')}</Link>
      <Link className="mobile-only" to="/profile/analytics">{playerText('profile-my-analytics', 'My analytics')}</Link>
      <button type="button" className="button secondary nav-logout" disabled={snapshot.busy} onClick={() => void signOut()}>{t('auth-logout', 'Sign out')}</button>
    </div>;
  }
  if (snapshot.state === 'CHECKING') return <span className="account-status" role="status">{t('auth-checking', 'Checking session…')}</span>;
  return <div className="account-controls">
    {snapshot.state === 'UNAVAILABLE' && <span className="account-status" role="status">{snapshot.logoutUnconfirmed
      ? t('auth-logout-unconfirmed', 'Sign-out could not be confirmed.')
      : authMessage(snapshot.error, t)}</span>}
    {snapshot.logoutUnconfirmed
      ? <button type="button" className="button secondary" disabled={snapshot.busy} onClick={() => void signOut()}>{t('retry', 'Try again')}</button>
      : <><Link className="button secondary" to="/login">{t('auth-login', 'Sign in')}</Link>
        <Link className="button primary mobile-only" to="/register">{t('auth-register', 'Create account')}</Link></>}
  </div>;
}

export function LoginPage() {
  return <AuthForm registering={false}/>;
}

export function RegisterPage() {
  return <AuthForm registering/>;
}

function AuthForm({ registering }: { registering: boolean }) {
  const { t } = useTranslation();
  const { session, snapshot } = useAuth();
  const { busy } = snapshot;
  const checking = snapshot.state === 'CHECKING';
  const passwordInput = useRef<HTMLInputElement>(null);
  const [showPassword, setShowPassword] = useState(false);
  const [validation, setValidation] = useState<string[]>([]);
  const location = useLocation();
  const action = registering ? 'register' : 'login';
  const [retryUntil, setRetryUntil] = useState(() => session.retryDeadline(action));
  const [submissionError, setSubmissionError] = useState<unknown>(null);
  const [params] = useSearchParams();
  const steam = authSteamStateSchema.safeParse(params.get('steam'));
  const claim = !registering && steam.success && params.getAll('steam').length === 1;
  const destination = claim ? '/auth/steam?steam=claim&state=' + steam.data : '/profile';
  useEffect(() => {
    if (!retryUntil) return;
    const timer = window.setTimeout(() => setRetryUntil(0), Math.min(Math.max(0, retryUntil - Date.now()), 2_147_483_647));
    return () => window.clearTimeout(timer);
  }, [retryUntil]);

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy || retryUntil || checking) return;
    setSubmissionError(null);
    const data = new FormData(event.currentTarget);
    const credentials = { username: data.get('username'), password: data.get('password') };
    let authenticated: boolean;
    if (registering) {
      const steamId = String(data.get('steamId') ?? '').trim();
      const input = authRegistrationSchema.safeParse({ ...credentials, steamId: steamId || undefined });
      if (!input.success) {
        setValidation(input.error.issues.map(issue => String(issue.path[0])));
        return;
      }
      setValidation([]);
      authenticated = await session.register(input.data);
    } else {
      const input = authLoginSchema.safeParse(credentials);
      if (!input.success || new TextEncoder().encode(input.data.password).length > 1024) {
        setValidation(input.success ? ['password'] : input.error.issues.map(issue => String(issue.path[0])));
        return;
      }
      setValidation([]);
      authenticated = await session.login(input.data.username, input.data.password);
    }
    if (!authenticated) {
      setSubmissionError(session.getSnapshot().error);
      setRetryUntil(session.retryDeadline(action));
    }
  }
  if (snapshot.state === 'AUTHENTICATED' && !busy) return <Navigate to={destination} replace/>;
  const title = registering ? t('auth-register', 'Create account') : t('auth-login', 'Sign in');
  const taken = registering && submissionError instanceof ApiClientError && submissionError.code === 'USERNAME_TAKEN';
  const nameInvalid = taken || validation.includes('username');
  const passwordInvalid = validation.includes('password');
  const steamInvalid = validation.includes('steamId');
  const error = !registering && validation.length ? t('auth-invalid-input', 'Enter a valid username and password.')
    : retryUntil ? authMessage(new ApiClientError('RATE_LIMITED'), t, registering)
    : !taken && submissionError && !(submissionError instanceof ApiClientError && submissionError.code === 'RATE_LIMITED')
      ? authMessage(submissionError, t, registering)
    : !registering && snapshot.error instanceof ApiClientError && snapshot.error.code === 'SESSION_EXPIRED'
      ? authMessage(snapshot.error, t) : null;
  const errorId = registering ? 'register-error' : 'login-error';
  const visibilityLabel = showPassword ? t('auth-hide-password', 'Hide password') : t('auth-show-password', 'Show password');
  return <div className="account-layout">
    <aside className="account-preview">
      <img src={mapBackground('de_cache')} alt=""/>
      <span>{t('auth-example', 'Sample report')}</span>
      <strong>Cache</strong>
      <div><p>{t('auth-result', 'Match result')}<small>{t('auth-rounds', '19 rounds')}</small></p><b dir="ltr">13 : 6</b></div>
    </aside>
    <section className="account-form">
    <p className="kit-eyebrow">{t('account-heading', 'Who Ruined account')}</p>
    <h1>{claim ? t('auth-steam-link', 'Link Steam') : title}</h1>
    {!registering && location.state?.passwordChanged === true && <p role="status">
      {t('password-saved', 'Password updated. Sign in again.')}
    </p>}
    {claim && params.get('manual') === '1' && <p className="account-claim-note">{t('auth-steam-claim-help', 'This SteamID is already on an account. Sign in to the account you want to keep, then confirm the link.')}</p>}
    <form onSubmit={event => void submit(event)} noValidate aria-busy={busy || checking}>
      <label htmlFor="auth-username">{t('auth-username', 'Username')}</label>
      <input id="auth-username" name="username" dir="ltr" autoComplete="username" autoCapitalize="none" spellCheck={false} required
        aria-invalid={nameInvalid} aria-describedby={registering ? taken ? 'auth-name-note auth-taken' : 'auth-name-note' : error ? errorId : undefined}
        onChange={() => { if (taken) setSubmissionError(null); if (nameInvalid) setValidation(fields => fields.filter(field => field !== 'username')); }}/>
      {registering && <p id="auth-name-note" role={nameInvalid && !taken ? 'alert' : undefined}>{t('account-name-note', 'Use 3–32 Latin letters, digits, hyphens or underscores. Start with a letter or digit.')}</p>}
      {taken && <p id="auth-taken" role="alert">{t('auth-username-taken', 'This username is already taken.')}</p>}
      <label htmlFor="auth-password">{t('auth-password', 'Password')}</label>
      <div className="password-control">
        <input ref={passwordInput} id="auth-password" name="password" type={showPassword ? 'text' : 'password'} autoComplete={registering ? 'new-password' : 'current-password'}
          spellCheck={false} autoCapitalize="none" required aria-invalid={passwordInvalid} aria-describedby={registering ? 'auth-password-note' : error ? errorId : undefined}
          onChange={() => { if (passwordInvalid) setValidation(fields => fields.filter(field => field !== 'password')); }}
          onPaste={(event) => {
            if (registering && /[\r\n\0]/u.test(event.clipboardData.getData('text'))) {
              event.preventDefault();
              setValidation(fields => fields.includes('password') ? fields : [...fields, 'password']);
            }
          }}/>
        <button type="button" className="button ghost" aria-controls="auth-password" aria-label={visibilityLabel} title={visibilityLabel}
          onMouseDown={(event) => { if (document.activeElement === passwordInput.current) event.preventDefault(); }}
          aria-pressed={showPassword} onClick={() => setShowPassword(value => !value)}>
          <img src={showPassword ? '/who-ruined/ui/hide.svg' : '/who-ruined/ui/reveal.svg'} alt="" width="22" height="22"/>
        </button>
      </div>
      {registering && <>
        <p id="auth-password-note" role={passwordInvalid ? 'alert' : undefined}><NewPasswordHint/></p>
        <label htmlFor="auth-steam-id">{t('auth-register-steam-id', 'SteamID64 (optional)')}</label>
        <input id="auth-steam-id" name="steamId" dir="ltr" inputMode="numeric" autoComplete="off" aria-invalid={steamInvalid}
          onChange={() => { if (steamInvalid) setValidation(fields => fields.filter(field => field !== 'steamId')); }}
          aria-describedby={steamInvalid ? 'auth-steam-note auth-steam-error' : 'auth-steam-note'}/>
        <p className="muted" id="auth-steam-note">{t('auth-register-steam-note', 'Without a SteamID, we cannot find you in analyzed matches or show your personal statistics. You can add it later in About me. Entering a SteamID manually does not verify ownership of the Steam account.')}</p>
        {steamInvalid && <p id="auth-steam-error" role="alert">{t('auth-register-invalid-steam-id', 'Enter a valid SteamID64 or leave the field blank.')}</p>}
      </>}
      {error && <p className="inline-alert danger" id={errorId} role="alert">{error}</p>}
      <button className="button primary" type="submit" disabled={checking || busy || retryUntil > 0}>
        {checking ? t('auth-checking', 'Checking session…') : busy ? registering ? t('auth-registering', 'Creating account…') : t('auth-signing-in', 'Signing in…') : title}
      </button>
      {!claim && <SteamStartButton mode="LOGIN" disabled={busy || checking}/>}
      {!claim && !registering && <details className="forgot-password">
        <summary>{t('password-forgot', 'Forgot password?')}</summary>
        <SteamStartButton mode="RECOVERY" disabled={busy || checking}/>
      </details>}
      {!claim && (registering
        ? <Link to="/login">{t('auth-register-to-login', 'Already have an account? Sign in')}</Link>
        : <Link to="/register">{t('auth-login-to-register', 'No account? Create one')}</Link>)}
    </form>
    </section>
  </div>;
}
