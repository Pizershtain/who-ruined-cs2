import { useState, type FormEvent } from 'react';
import { useTranslation } from 'react-i18next';
import { useNavigate } from 'react-router-dom';
import { authNewPasswordMinLength, authPasswordChangeSchema, authPasswordResetSchema } from '@who-ruined/contracts';
import { ApiClientError } from '../../shared/api/transport.js';
import { useAuth } from './AuthProvider.js';

export function NewPasswordHint() {
  const { t, i18n } = useTranslation();
  return t('account-password-note', 'At least {{minimum}} characters.', {
    minimum: authNewPasswordMinLength.toLocaleString(i18n.resolvedLanguage),
  });
}

export function PasswordSettings({ verified }: { verified: boolean }) {
  const { t } = useTranslation();
  return <>
    {!verified && <p>{t('password-link-required', 'Password recovery is unavailable without a verified Steam link.')}</p>}
    <details>
      <summary>{t('password-change', 'Change password')}</summary>
      <PasswordForm/>
    </details>
  </>;
}

export function PasswordForm({ state }: { state?: string }) {
  const { t, i18n } = useTranslation();
  const { snapshot, session } = useAuth();
  const navigate = useNavigate();
  const [error, setError] = useState('');
  async function submit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (snapshot.busy) return;
    const form = event.currentTarget;
    const data = new FormData(form);
    const fields = { newPassword: data.get('newPassword'), confirmation: data.get('confirmation') };
    if (fields.newPassword !== fields.confirmation) {
      setError(t('password-mismatch', 'Passwords do not match.'));
      return;
    }
    const input = state ? authPasswordResetSchema.safeParse({ state, ...fields })
      : authPasswordChangeSchema.safeParse({ currentPassword: data.get('currentPassword'), ...fields });
    if (!input.success) {
      setError(t('password-invalid', 'Use at least {{minimum}} characters and at most 1,024 UTF-8 bytes.', {
        minimum: authNewPasswordMinLength.toLocaleString(i18n.resolvedLanguage),
      }));
      return;
    }
    setError('');
    try {
      await session.savePassword(input.data);
      form.reset();
      void navigate('/login', { replace: true, state: { passwordChanged: true } });
    } catch (reason) {
      const code = reason instanceof ApiClientError ? reason.code : '';
      setError(code === 'INVALID_CREDENTIALS' ? t('password-incorrect', 'Incorrect current password.')
        : code === 'STEAM_FLOW_INVALID' ? t('auth-steam-invalid', 'This Steam sign-in request could not be verified or has expired. Start again.')
        : code === 'RATE_LIMITED' ? t('auth-rate-limited', 'Too many attempts. Try again shortly.')
        : code === 'UNAUTHENTICATED' || code === 'SESSION_EXPIRED' ? t('auth-expired', 'Your session has ended. Sign in again.')
        : t('auth-unavailable', 'Sign-in is temporarily unavailable.'));
    }
  }
  return <form onSubmit={submit} aria-busy={snapshot.busy}>
    {!state && <>
      <label htmlFor="password-current">{t('password-current', 'Current password')}</label>
      <input id="password-current" name="currentPassword" type="password" autoComplete="current-password" maxLength={1024} required/>
    </>}
    <label htmlFor="password-new">{t('password-new', 'New password')}</label>
    <input id="password-new" name="newPassword" type="password" autoComplete="new-password" maxLength={1024} required aria-describedby="password-hint"/>
    <p id="password-hint"><NewPasswordHint/></p>
    <label htmlFor="password-confirm">{t('password-confirm', 'Repeat new password')}</label>
    <input id="password-confirm" name="confirmation" type="password" autoComplete="new-password" maxLength={1024} required/>
    {error && <p className="inline-alert danger" role="alert">{error}</p>}
    <button className="button primary" disabled={snapshot.busy || snapshot.state === 'CHECKING'} type="submit">
      {t('password-change', 'Change password')}
    </button>
  </form>;
}
