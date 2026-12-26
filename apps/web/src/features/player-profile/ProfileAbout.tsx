import { useState, type FormEvent } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { authAddPasswordSchema, authSteamUnlinkSchema, authPlayerLinkInputSchema, type AuthPlayerLink, type AuthPlayerLinkInput } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { steamProfileUrl } from '../../entities/match/player.js';
import { FaceitSettings } from './FaceitSettings.js';
import { ProfileSection } from './ProfileSection.js';
import { errorMessage } from '../../shared/messages.js';
import { ApiClientError } from '../../shared/api/transport.js';
import { NewPasswordHint, PasswordSettings, SteamReplacement, SteamStartButton, steamErrorMessage, useAuth } from '../auth/index.js';

export function ProfileAbout({
  link,
  busy,
  error,
  save,
}: {
  link: AuthPlayerLink;
  busy: boolean;
  error: unknown;
  save: (input: AuthPlayerLinkInput | null) => void;
}) {
  const { t } = useTranslation('player');
  const common = useTranslation().t;
  const { snapshot } = useAuth();
  const [invalid, setInvalid] = useState<string[]>([]);
  const linked = link.state === 'LINKED';
  const verified = linked && link.verificationStatus === 'VERIFIED';
  const message =
    error instanceof ApiClientError && error.code === 'STEAM_LINK_CONFLICT'
      ? steamErrorMessage(error, common)
      : error instanceof ApiClientError && error.status === 401
        ? common('auth-expired', 'Your session has ended. Sign in again.')
        : error
          ? errorMessage(error, common)
          : null;
  function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (verified) return;
    const form = new FormData(event.currentTarget);
    const input = authPlayerLinkInputSchema.safeParse({
      steamId: String(form.get('steamId') ?? '').trim(),
      nickname: form.get('nickname'),
    });
    setInvalid(input.success ? [] : input.error.issues.map((issue) => String(issue.path[0])));
    if (input.success) save(input.data);
  }

  const steam = linked ? steamProfileUrl(link.steamId) : null;
  const username = snapshot.user?.username;
  return (
    <ProfileSection title={common('account-heading', 'Who Ruined account')} id="ac-about">
      <div className="ac-duo">
        <div className="ac-panel ac-account">
          <div className="ac-actions">
            {verified && link.avatarUrl && (
              <img src={link.avatarUrl} alt="" width="56" height="56" referrerPolicy="no-referrer" />
            )}
            <h3>
              {linked ? t('profile-linked-player', 'Linked player') : t('profile-link-player', 'Link a player')}
            </h3>
            {linked && (
              <span className="ac-tag" data-result={verified ? 'WIN' : undefined}>
                {verified
                  ? t('profile-steam-verified', 'Verified through Steam')
                  : t('profile-steam-unverified', 'Steam ownership has not been verified')}
              </span>
            )}
          </div>
          {linked && (
            <dl className="ac-facts">
              {username && (
                <div>
                  <dt>{t('profile-account-name', 'Who Ruined username')}</dt>
                  <dd>
                    <bdi>{username}</bdi>
                  </dd>
                </div>
              )}
              <div>
                <dt>{t('profile-link-nickname', 'In-game nickname')}</dt>
                <dd>
                  <bdi>{link.nickname}</bdi>
                </dd>
              </div>
              <div>
                <dt>SteamID64</dt>
                <dd>
                  <bdi>{link.steamId}</bdi>
                </dd>
              </div>
              <div>
                <dt>{t('profile-login-method', 'Sign-in method')}</dt>
                <dd>
                  {verified
                    ? username
                      ? t('profile-login-both', 'Password and Steam')
                      : 'Steam'
                    : common('auth-password', 'Password')}
                </dd>
              </div>
            </dl>
          )}
          {steam && (
            <a className="button secondary" href={steam} target="_blank" rel="noreferrer">
              {t('steam', 'Steam profile')} ↗
            </a>
          )}
          {username && <PasswordSettings verified={verified}/>}
          {verified && <SteamLoginSettings key={username ?? ''} steamId={link.steamId} hasPassword={!!username} />}
          {!verified && (
            <>
              <p>
                {linked
                  ? t(
                      'profile-link-manual',
                      'A manually entered SteamID does not verify ownership of a Steam account.',
                    )
                  : t(
                      'profile-link-help',
                      'Verify your account through Steam or enter a SteamID64 and nickname manually.',
                    )}
              </p>
              <SteamStartButton mode="LINK" disabled={busy} />
              <form onSubmit={submit} noValidate aria-busy={busy}>
                <label htmlFor="profile-steam-id">SteamID64</label>
                <input
                  id="profile-steam-id"
                  name="steamId"
                  dir="ltr"
                  inputMode="numeric"
                  autoComplete="off"
                  maxLength={17}
                  required
                  defaultValue={linked ? link.steamId : ''}
                  disabled={busy}
                  aria-invalid={invalid.includes('steamId')}
                  aria-describedby={invalid.includes('steamId') ? 'ac-steam-error' : undefined}
                />
                {invalid.includes('steamId') && (
                  <p role="alert" id="ac-steam-error">
                    {t('profile-invalid-id', 'Enter a valid 17-digit SteamID64.')}
                  </p>
                )}
                <label htmlFor="profile-nickname">{t('profile-link-nickname', 'In-game nickname')}</label>
                <input
                  id="profile-nickname"
                  name="nickname"
                  dir="auto"
                  maxLength={80}
                  required
                  defaultValue={linked ? link.nickname : ''}
                  disabled={busy}
                  aria-invalid={invalid.includes('nickname')}
                  aria-describedby={invalid.includes('nickname') ? 'ac-name-error' : undefined}
                />
                {invalid.includes('nickname') && (
                  <p role="alert" id="ac-name-error">
                    {t('profile-invalid-name', 'Enter a nickname of up to 80 characters.')}
                  </p>
                )}
                <div className="ac-actions">
                  <button className="button primary" type="submit" disabled={busy}>
                    {t('profile-link-save', 'Save')}
                  </button>
                  {linked && (
                    <button
                      className="button destructive"
                      type="button"
                      disabled={busy}
                      onClick={() => {
                        setInvalid([]);
                        save(null);
                      }}
                    >
                      {t('profile-link-remove', 'Unlink SteamID')}
                    </button>
                  )}
                </div>
              </form>
            </>
          )}
          {message && (
            <p className="inline-alert danger" role="alert">
              {message}
            </p>
          )}
        </div>
        {snapshot.user && <FaceitSettings key={snapshot.user.id} userId={snapshot.user.id} />}
        <div className="ac-panel ac-account">
          <h3>{t('profile-upload', 'Upload a demo')}</h3>
          <p>
            {t(
              'profile-upload-help',
              'Upload a demo that includes the linked player to add a match to your history.',
            )}
          </p>
          <Link className="button primary" to="/analyze">
            {t('profile-add-match', 'Add a match')}
          </Link>
        </div>
      </div>
    </ProfileSection>
  );
}

function SteamLoginSettings({ steamId, hasPassword }: { steamId: string; hasPassword: boolean }) {
  const { t } = useTranslation();
  const { t: playerText } = useTranslation('player');
  const { session, snapshot } = useAuth();
  const client = useQueryClient();
  const [error, setError] = useState<unknown>(null);
  const title = hasPassword
    ? playerText('profile-link-remove', 'Unlink SteamID')
    : t('auth-add-password', 'Add a username and password');

  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    const userId = snapshot.user?.id;
    if (!userId || snapshot.busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const password = data.get('password');
    const input = hasPassword
      ? authSteamUnlinkSchema.safeParse({ steamId, password })
      : authAddPasswordSchema.safeParse({ username: data.get('username'), password });
    setError(null);
    if (!input.success) {
      setError(new ApiClientError('INVALID_REQUEST'));
      return;
    }
    form.reset();
    try {
      if (!(await session.changeLogin(input.data))) {
        setError(session.getSnapshot().error ?? new ApiClientError('RATE_LIMITED'));
      } else if (hasPassword) {
        await Promise.all([
          client.invalidateQueries({ queryKey: ['auth-player-link', userId] }),
          client.invalidateQueries({ queryKey: ['auth-faceit', userId] }),
        ]);
      }
    } catch (reason) {
      setError(reason);
    }
  }

  return <>
    {hasPassword && <SteamReplacement />}
    <details>
      <summary>{title}</summary>
      <form onSubmit={submit} aria-busy={snapshot.busy}>
        {hasPassword ? <p>{t('auth-steam-unlink-help', 'Confirm with your password. This Steam account will no longer sign you in.')}</p> : <>
          <label htmlFor="steam-username">{t('auth-username', 'Username')}</label>
          <input id="steam-username" name="username" dir="ltr" autoComplete="username" autoCapitalize="none"
            spellCheck={false} required aria-describedby="steam-name-help" />
          <p id="steam-name-help">{t('account-name-note', 'Use 3–32 Latin letters, digits, hyphens or underscores. Start with a letter or digit.')}</p>
        </>}
        <label htmlFor="steam-password">{t('auth-password', 'Password')}</label>
        <input id="steam-password" name="password" type="password" maxLength={1024} required
          autoComplete={hasPassword ? 'current-password' : 'new-password'} aria-describedby={hasPassword ? undefined : 'steam-password-help'} />
        {!hasPassword && <p id="steam-password-help"><NewPasswordHint/></p>}
        {error != null && <p role="alert">{error instanceof ApiClientError && error.code === 'INVALID_REQUEST'
          ? t('auth-invalid-input', 'Enter a valid username and password.') : steamErrorMessage(error, t)}</p>}
        {error instanceof ApiClientError && error.code === 'STEAM_REAUTH_REQUIRED'
          ? <SteamStartButton mode="LINK" disabled={snapshot.busy} />
          : <button className="button secondary" type="submit" disabled={snapshot.busy}>{title}</button>}
      </form>
    </details>
  </>;
}
