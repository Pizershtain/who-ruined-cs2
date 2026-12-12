import { useState, type FormEvent } from 'react';
import { authPlayerLinkInputSchema, type AuthPlayerLink, type AuthPlayerLinkInput } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import { Link } from 'react-router-dom';
import { steamProfileUrl } from '../../entities/match/player.js';
import { ProfileSection } from './ProfileSection.js';
import { errorMessage } from '../../shared/messages.js';
import { ApiClientError } from '../../shared/api/transport.js';
import { SteamReplacement, SteamStartButton, steamErrorMessage, useAuth } from '../auth/index.js';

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
    <ProfileSection title={t('profile-steam', 'Steam link')} id="ac-about">
      <div className="ac-duo">
        <div className="ac-panel ac-account">
          <div className="ac-actions">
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
          {verified && username && <SteamReplacement />}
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
