import { useTranslation } from 'react-i18next';
import type { MatchData } from '@who-ruined/contracts';
import type { PlayerMetrics } from '../../entities/match/types.js';
import { finalScore } from '../../entities/match/presentation.js';
import { displayMapName } from '../../shared/map-art.js';

export function reportTitle(match: MatchData, locale: string | undefined, unknown: string) {
  const name = match.map ? displayMapName(match.map) : unknown;
  const score = match.teams.map(team => finalScore(match, team.id)?.toLocaleString(locale) ?? '—').join(' : ');
  return { name, context: [name, score].filter(Boolean).join(' · ') };
}

export function useMatchFormat() {
  const { i18n } = useTranslation('match');
  const locale = i18n.resolvedLanguage;
  const formats = [0, 1, 2, 3].map(places => new Intl.NumberFormat(locale, { minimumFractionDigits: places, maximumFractionDigits: places }));
  const percentage = new Intl.NumberFormat(locale, { style: 'percent', minimumFractionDigits: 1, maximumFractionDigits: 1 });
  const decimal = new Intl.NumberFormat(locale, { maximumFractionDigits: 2 });
  const number = (value: number | null | undefined, places = 0) => value == null ? '—' : formats[places]!.format(value);
  function value(id: string, n: number | null | undefined) {
    if (n == null) return '—';
    if (id === 'rating') return number(n, 3);
    if (id === 'kast') return percentage.format(n / 100);
    if (['damage', 'heDamage', 'fireDamage', 'teamDamage', 'heTeamDamage', 'fireTeamDamage'].includes(id)) return number(n) + ' HP';
    if (id === 'equipment') return '$' + number(n);
    return id === 'adr' || id === 'kda' ? number(n, 1) : decimal.format(n);
  }
  function kda(row: Record<'kills' | 'deaths' | 'assists', number | null | undefined> | undefined) {
    return [row?.kills, row?.deaths, row?.assists].map(n => number(n)).join(' / ');
  }
  return { number, value, kda };
}

export function ReportFields({ rating, player, metrics }: { rating: string | null; player?: string | undefined; metrics?: PlayerMetrics | undefined }) {
  const { t } = useTranslation('match');
  const { number } = useMatchFormat();
  const rounds = metrics?.analytics?.roundsPlayed;
  const example = player && rounds && metrics?.damage != null ? t('mr-damage-example', '{{name}} · {{hp}} HP / {{rounds}}', {
    name: player, hp: number(metrics.damage),
    rounds: t('round-count', '{{count}} rounds', { count: rounds, defaultValue_one: '{{count}} round', defaultValue_other: '{{count}} rounds' }),
  }) : null;
  return <dl className="mr-panel mr-fields">
    <div><dt>K / D / A</dt><dd>{t('mr-kda', 'Enemy kills, deaths and assists.')}</dd></div>
    <div><dt>ADR</dt><dd>{t('mr-adr', 'Average damage to opponents per counted round.')} {example && <bdi>{example}</bdi>}</dd></div>
    <div><dt>KAST</dt><dd>{t('mr-kast', 'Share of rounds with a kill, assist, survival or traded death. Each round counts once.')}</dd></div>
    {rating && <div><dt>{rating}</dt><dd>{t('mr-rating', 'Participation rating. The player report shows the base value and contributions by event group.')}</dd></div>}
    <div><dt>{t('mr-coverage', 'Coverage')}</dt><dd>{t('mr-coverage-hint', 'Rounds with verified data for this metric. A dash means that the value is unavailable.')}</dd></div>
  </dl>;
}
