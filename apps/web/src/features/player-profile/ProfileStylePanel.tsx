import { useState } from 'react';
import { useTranslation } from 'react-i18next';
import { profileStyleWindows, profileTraits, type ProfileRoleSummary, type ProfileStyle } from '@who-ruined/contracts';
import { useRoleLabels } from '../../entities/match/role-labels.js';
import { ProfileSection } from './ProfileSection.js';
import { SideTabs, type ProfileSide } from './ProfileTabs.js';

export function ProfileStylePanel({ style }: { style: ProfileStyle }) {
  const { t, i18n } = useTranslation('player');
  const names = useRoleLabels();
  const [period, setPeriod] = useState<keyof ProfileStyle['windows']>('ALL');
  const [side, setSide] = useState<ProfileSide>('all');
  const { matches, comparisonMatches, scopes, ordering } = style.windows[period];
  const scope = scopes[side === 'all' ? 'MATCH' : side];
  const language = i18n.resolvedLanguage;
  const number = new Intl.NumberFormat(language);
  const percent = new Intl.NumberFormat(language, { style: 'percent', maximumFractionDigits: 1 });
  const delta = new Intl.NumberFormat(language, { maximumFractionDigits: 1, signDisplay: 'exceptZero' });
  const matchCount = (observed: number, expected: number) => t('profile-match-coverage', '{{observed}}/{{expected}} matches', {
    observed: number.format(observed), expected: number.format(expected),
  });
  const roundCount = (observed: number, expected: number) => t('profile-round-coverage', '{{observed}}/{{expected}} rounds', {
    observed: number.format(observed), expected: number.format(expected),
  });
  const traits = {
    'open.contact.participation': t('style-contact', 'Opening contact participation'),
    'weapon.active.share.awp': t('style-awp', 'Time holding an AWP'),
    'weapon.active.share.rifle': t('style-rifles', 'Time holding a rifle'),
    'position.site.dwell': t('style-site', 'Time at bombsites'),
    'position.split.share': t('style-split', 'Time apart from teammates'),
  };
  const limit = t('analytics-limit', 'Most recent matches');
  const missing = t('analytics-missing', 'Unavailable');

  function role(row: ProfileRoleSummary, label: string) {
    return <article className="ac-role" key={row.role}>
      <div>
        <span className={row === scope.primary ? 'ac-eyebrow' : 'ac-note'}>{label}</span>
        <h3>{names[row.role]}</h3>
        <small>{matchCount(row.observedMatches, matches)} · {roundCount(row.observedRounds, row.expectedRounds)}</small>
      </div>
      <dl>
        <div>
          <dt>{t('style-strength', 'Strength')}</dt>
          <dd>{percent.format(row.strength)}</dd>
          <dd className="ac-note">{roundCount(row.episodes, row.observedRounds)}</dd>
        </div>
        <div>
          <dt>{t('style-frequency', 'Frequency')}</dt>
          <dd>{percent.format(row.frequency)}</dd>
          <dd className="ac-note">{matchCount(row.matches, row.observedMatches)}</dd>
        </div>
        <div>
          <dt>{t('style-stability', 'Stability')}</dt>
          <dd>{row.stability === null ? missing : percent.format(row.stability)}</dd>
        </div>
        <div>
          <dt>{t('analytics-delta', 'Change')}</dt>
          <dd><bdi>{row.change === null ? missing : t('profile-percent-points', '{{amount}} pp', {
            amount: delta.format(row.change * 100),
          })}</bdi></dd>
          {row.change !== null && <dd className="ac-note">{t('style-period', 'Latest {{n}} vs previous {{n}}', {
            n: number.format(comparisonMatches),
          })}</dd>}
        </div>
      </dl>
    </article>;
  }

  const orderLabel = ordering === 'UPLOADED' ? t('profile-upload-date', 'Upload date')
    : ordering === 'PLAYED' ? t('analytics-played', 'Match date')
    : t('analytics-date-note', 'History uses the upload time for ordering when the match date is unknown.');
  return <ProfileSection title={t('style-roles', 'Playing style and roles')}
    subtitle={ordering === 'PLAYED' || ordering === 'UPLOADED'
      ? <>{t('analytics-clock', 'Time axis')} · {orderLabel}</> : orderLabel}>
    <div className="ac-role-controls">
      <SideTabs side={side} onChange={setSide} />
      <div className="ac-actions ac-segments" role="group" aria-label={limit}>
        <small>{limit}</small>
        {profileStyleWindows.map(key => <button key={key} type="button" className="button secondary"
          aria-pressed={period === key} onClick={() => setPeriod(key)}>
          {key === 'ALL' ? t('analytics-all', 'All') : number.format(Number(key))}
        </button>)}
      </div>
    </div>
    <div className="ac-panel" aria-live="polite">
      {scope.primary && role(scope.primary, t('style-primary', 'Primary role'))}
      {scope.additional.map(row => role(row, t('style-additional', 'Additional role')))}
      {scope.situational.map(row => role(row, t('style-occasional', 'Situational role')))}
      {scope.availability === 'INSUFFICIENT_DATA' && <p>{t('adaptive-empty', 'Too few comparable measurements for this selection.')}</p>}
      {scope.availability === 'NO_PATTERN' && <p>{t('style-no-pattern', 'No recurring role in this selection.')}</p>}
      {Object.keys(scope.traits).length > 0 && <dl className="ac-facts">
        {profileTraits.map(key => {
          const trait = scope.traits[key];
          return trait && <div key={key}>
            <dt>{traits[key]}</dt><dd>{percent.format(trait.percent / 100)}</dd>
            {trait.partial && <dd className="ac-note">{t('analytics-partial', 'Partial')} · {matchCount(trait.observedMatches, matches)}</dd>}
          </div>;
        })}
      </dl>}
    </div>
  </ProfileSection>;
}
