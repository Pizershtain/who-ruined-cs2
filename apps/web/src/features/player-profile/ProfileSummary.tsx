import { useState } from 'react';
import { radarMaximums } from '@who-ruined/contracts';
import { useTranslation } from 'react-i18next';
import { useFamilyLabels } from '../../entities/match/family-labels.js';
import { specializationAxis, useRadarLabels } from '../../entities/match/radar.js';
import type { PlayerProfile } from './api.js';
import { axes, type Row } from './analytics/model.js';
import { GroupedMetric, Metric, ProfileScope, useRoundCount } from './metrics.js';
import { ProfileStylePanel } from './ProfileStylePanel.js';
import { ProfileRadar } from './ProfileRadar.js';
import { ProfileTrends } from './ProfileTrends.js';
import { ProfileSection } from './ProfileSection.js';
import { SideTabs, useSharedSide, type ProfileSide } from './ProfileTabs.js';
import { SideStatistics } from './SideStatistics.js';

export function ProfileSummary({
  profile,
  nickname,
  matches,
}: {
  profile: PlayerProfile;
  nickname: string;
  matches: readonly Row[];
}) {
  const { t, i18n } = useTranslation('player');
  const { t: tm } = useTranslation('match');
  const [side, setSide] = useState<ProfileSide>(useSharedSide());
  const families = useFamilyLabels();
  const names = useRadarLabels();
  const { measurements: m, results, awards, ratings } = profile;
  const format = new Intl.NumberFormat(i18n.resolvedLanguage);
  const roundCount = useRoundCount();
  const scope = <ProfileScope matches={profile.matchCount} rounds={m.verifiedRounds.value} />;
  const chart = axes.map((id) => {
    const axis = profile.radar.axes[id];
    return {
      ...axis,
      observed: axis.observedMatches,
      total: axis.totalMatches,
      partial: axis.status === 'PARTIAL',
      geometry: axis.value === null ? null : Math.min(1, axis.value / radarMaximums[id]),
    };
  });
  const stat = (label: string, key: keyof typeof m) => <Metric label={label} value={m[key].value} datum={m[key]} />;
  return (
    <>
      <ProfileSection id="profile-stats" shareParams={{ side }} title={t('profile-statistics', 'Player statistics')} subtitle={scope} nickname={nickname}>
        <SideTabs side={side} onChange={setSide} />
        {side === 'all' ? (
          <dl className="ac-stats">
            <GroupedMetric
              label={t('profile-kda', 'Kills / deaths / assists')}
              data={[m.kills, m.deaths, m.assists]}
            />
            <Metric label="K/D" value={m.kd.value} datum={m.kd} precision={2} />
            <Metric
              label="ADR"
              value={m.adr.value}
              datum={m.adr}
              precision={1}
              hint={
                m.adr.numerator !== null &&
                m.adr.denominator !== null &&
                <>
                  <bdi>{tm('replay-3d-hp', '{{value}} HP', { value: format.format(m.adr.numerator) })}</bdi>
                  {' / '}
                  <bdi>{roundCount(m.adr.denominator)}</bdi>
                </>
              }
            />
            <Metric
              label="KAST"
              value={m.kast.value}
              datum={m.kast}
              percent
              hint={
                m.kast.numerator !== null &&
                m.kast.denominator !== null &&
                t('profile-round-coverage', '{{observed}}/{{expected}} rounds', {
                  observed: format.format(m.kast.numerator),
                  expected: format.format(m.kast.denominator),
                })
              }
            />
          </dl>
        ) : (
          <SideStatistics profile={profile} side={side} matches={matches} total={profile.matchCount} />
        )}
      </ProfileSection>
      <ProfileTrends matches={matches} />
      <ProfileSection id="profile-results"
        title={t('profile-results-awards', 'Results and awards')}
        subtitle={scope}
        nickname={nickname}
      >
        <div className="ac-duo">
          <div className="ac-panel">
            <h3>{tm('awards-label', 'Match results')}</h3>
            <dl className="ac-facts">
              <Metric label={t('profile-wins', 'Wins')} value={results.wins} />
              <Metric label={t('profile-losses', 'Losses')} value={results.losses} />
              <Metric label={t('profile-draws', 'Draws')} value={results.draws} />
              {results.unknown > 0 && (
                <Metric label={t('unknown-result', 'Result unconfirmed')} value={results.unknown} />
              )}
              <Metric
                label={t('profile-win-rate', 'Win rate')}
                value={results.winRate.value}
                datum={results.winRate}
                percent
              />
            </dl>
          </div>
          <div className="ac-panel">
            <h3>{t('profile-player-rating', 'Player rating')}</h3>
            <dl className="ac-facts">
              {!ratings.length && <Metric label={t('profile-average-h3', 'Average H3')} value={null} />}
              {ratings.map(({ policy, rating }) => (
                <Metric
                  key={policy.digest}
                  label={t('profile-average-h3', 'Average H3')}
                  value={rating.value}
                  datum={rating}
                  precision={3}
                />
              ))}
              <Metric label="MVP" value={awards.mvp.value} datum={awards.mvp} />
              <Metric
                label={t('who-ruined', 'Who Ruined')}
                value={awards.whoRuined.value}
                datum={awards.whoRuined}
              />
              <Metric label="EVP" value={awards.evp.value} datum={awards.evp} />
              {Object.entries(awards.evpSpecializations).map(([key, count]) => (
                <Metric
                  key={key}
                  label={<>EVP · {names[specializationAxis[key as keyof typeof specializationAxis]]}</>}
                  value={count}
                />
              ))}
            </dl>
          </div>
        </div>
      </ProfileSection>
      <ProfileSection id="profile-performance"
        title={t('profile-metrics', 'Performance metrics')}
        subtitle={t('profile-totals', 'Totals across all matches')}
        nickname={nickname}
      >
        <div className="ac-duo">
          <div className="ac-panel">
            <h3>{t('profile-openings', 'Opening duels and trades')}</h3>
            <dl className="ac-facts">
              {stat(tm('opening-kills', 'Opening K'), 'openingKills')}
              {stat(tm('opening-deaths', 'Opening D'), 'openingDeaths')}
              {stat(t('trades', 'Successful trades'), 'tradeKills')}
            </dl>
          </div>
          <div className="ac-panel">
            <h3>{tm('metrics-clutches', 'Clutch wins & multi-kills')}</h3>
            <dl className="ac-facts">
              <GroupedMetric
                label={t('profile-double-triple', 'Double / triple kills')}
                data={[m.doubleKills, m.tripleKills]}
              />
              <GroupedMetric label={t('profile-quad-aces', 'Quad kills / aces')} data={[m.quadKills, m.aces]} />
              {stat(t('profile-clutch-wins', 'Clutch wins'), 'clutchWins')}
            </dl>
          </div>
          <div className="ac-panel">
            <h3>{tm('metrics-grenades', 'Grenades')}</h3>
            <dl className="ac-facts">
              {stat(tm('metrics-enemies-flashed', 'Enemies flashed'), 'enemiesFlashed')}
              {stat(tm('metrics-enemy-blind', 'Enemy blind time (seconds)'), 'enemyBlindSeconds')}
              <GroupedMetric
                label={t('profile-grenade-damage', 'HE / fire damage')}
                data={[m.heDamage, m.fireDamage]}
              />
            </dl>
          </div>
          <div className="ac-panel">
            <h3>{families.OBJECTIVES}</h3>
            <p>
              {t('profile-objective-matches', 'Bomb matches {{bomb}} · Hostage matches {{hostage}}', {
                bomb: format.format(m.bombPlants.applicableMatches),
                hostage: format.format(m.hostageRescues.applicableMatches),
              })}
            </p>
            <dl className="ac-facts">
              {stat(tm('metrics-plants', 'Bomb plants'), 'bombPlants')}
              {stat(tm('metrics-defuses', 'Bomb defuses'), 'bombDefuses')}
              {stat(t('profile-hostages', 'Hostage rescues'), 'hostageRescues')}
            </dl>
          </div>
        </div>
      </ProfileSection>
      <ProfileSection id="profile-rating"
        title={t('profile-h3-breakdown', 'How the H3 rating was formed')}
        subtitle={t('profile-contributions', 'Average contribution of each event group')}
        nickname={nickname}
      >
        {!ratings.length && (
          <p className="ac-panel">{t('unavailable', { ns: 'translation', defaultValue: 'Not available yet' })}</p>
        )}
        {ratings.map(({ rating, families: contributions, policy }) => (
          <div className="ac-panel" key={policy.digest}>
            <h3>
              {t('profile-average-h3', 'Average H3')} ·{' '}
              <bdi>
                {rating.value === null
                  ? '—'
                  : new Intl.NumberFormat(i18n.resolvedLanguage, {
                      minimumFractionDigits: 3,
                      maximumFractionDigits: 3,
                    }).format(rating.value)}
              </bdi>
            </h3>
            <dl className="ac-facts">
              {contributions.map(({ family, contribution }) => (
                <Metric
                  key={family}
                  label={families[family]}
                  value={contribution.value}
                  datum={contribution}
                  signed
                  precision={3}
                />
              ))}
            </dl>
          </div>
        ))}
      </ProfileSection>
      {profile.style && <ProfileStylePanel style={profile.style} />}
      <ProfileSection id="profile-style"
        title={t('profile-playing-style', 'Playing profile')}
        subtitle={t('profile-radar-explanation', 'Contribution per round')}
        nickname={nickname}
      >
        <ProfileRadar sets={[chart]} labels={[nickname]} />
      </ProfileSection>
    </>
  );
}
