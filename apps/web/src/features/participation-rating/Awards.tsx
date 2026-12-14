import { Link } from 'react-router-dom';
import { useTranslation } from 'react-i18next';
import type { MatchData } from '@who-ruined/contracts';
import type { Award, MatchAnalytics } from '../../entities/match/types.js';
import { playerPath } from '../../entities/match/presentation.js';

// The public match roster has no Steam portrait URLs. Keep the player's first grapheme intact.
export function AwardPortrait({ player }: { player: MatchData['players'][number] }) {
  const { i18n } = useTranslation();
  const mark = new Intl.Segmenter(i18n.resolvedLanguage, { granularity: 'grapheme' })
    .segment(player.displayName.trim()).containing(0)?.segment;
  return <bdi className="award-portrait" aria-hidden="true">{mark || '—'}</bdi>;
}

export function Awards({ match, analytics, base, rating }: { match: MatchData; analytics?: MatchAnalytics; base: string; rating: string }) {
  const { t, i18n } = useTranslation('match');
  if (match.quality !== 'VALID') return null;
  if (!analytics?.activeRating) return <p className="mr-note" role="status">{t('ratings-unavailable', 'Rating not available yet')}</p>;
  const score = new Intl.NumberFormat(i18n.resolvedLanguage, { minimumFractionDigits: 3, maximumFractionDigits: 3 });

  function card(kind: 'mvp' | 'whoRuined', award: Award) {
    const player = award.state === 'available' ? match.players.find(item => item.id === award.playerId) : undefined;
    const mvp = kind === 'mvp';
    const role = <span className="award-role">
      <img alt="" src={mvp ? '/who-ruined/ui/mvp.svg' : '/who-ruined/ui/who-ruined.svg'} width="17" height="17"/>
      {mvp ? <abbr title={t('mvp', 'Match MVP')}>MVP</abbr> : t('who-ruined', 'Who Ruined')}
    </span>;
    if (!player || award.state !== 'available') return <article className="panel award-unavailable">
      {role}<strong>{t('insufficient-data', 'Not enough evidence')}</strong>
      <p>{t('award-unavailable-pool', 'No player was selected from the available calculated pool.')}</p>
      {award.poolSize !== undefined && <p>{t('award-pool-size', 'Pool: {{count}}.', { count: award.poolSize })}</p>}
    </article>;
    const description = mvp ? t('mvp-caption-rating', 'Best calculated rating in the match')
      : award.scope === 'DRAW_ALL_ELIGIBLE' ? t('who-ruined-draw-caption', 'Lowest calculated rating in the drawn-match pool')
        : t('who-ruined-caption', 'Lowest calculated rating in the losing roster');
    return <Link className={'panel award-card ' + kind} to={playerPath(base, player.id)}>
      <AwardPortrait player={player}/>
      <div className="award-winner">
        {role}
        <strong><bdi>{player.displayName || t('unnamed-player', 'Unnamed player')}</bdi></strong>
        <p>{description} · {t('player-count', '{{count}} players', { count: award.poolSize, defaultValue_one: '{{count}} player', defaultValue_other: '{{count}} players' })}</p>
        {(award.close || award.tied) && <p>{t('award-tied', 'Close or tied result')}</p>}
      </div>
      <div className="award-score"><small>{t('rating', 'Rating')} {rating !== t('rating', 'Rating') && <bdi>{rating}</bdi>}</small>
        <bdi>{score.format(award.value)}</bdi>
      </div>
    </Link>;
  }

  return <section className="awards-grid" aria-label={t('awards-label', 'Match results')}>
    {card('mvp', analytics.mvp)}
    {card('whoRuined', analytics.whoRuined)}
  </section>;
}

