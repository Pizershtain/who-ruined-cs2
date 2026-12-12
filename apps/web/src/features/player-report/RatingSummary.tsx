import { useTranslation } from 'react-i18next';
import type { PlayerRating, RatingFamily } from '../../entities/match/types.js';
import { useFamilyLabels } from '../../entities/match/family-labels.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';

const order: RatingFamily[] = ['COMBAT', 'SUPPORT', 'DEATH_RELATED', 'OBJECTIVES', 'CONTEXT', 'DIRECT_HARM', 'ROUND_IMPACT'];

export function RatingSummary({ name, rating, reason, pending, detail = false }: {
  name: string; rating: PlayerRating | null | undefined; reason: string; pending: boolean; detail?: boolean;
}) {
  const { t, i18n } = useTranslation('player');
  const families = useFamilyLabels();
  const title = t('active-rating', 'Active participation rating');
  const number = new Intl.NumberFormat(i18n.resolvedLanguage, { minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const signed = new Intl.NumberFormat(i18n.resolvedLanguage, { signDisplay: 'exceptZero', minimumFractionDigits: 3, maximumFractionDigits: 3 });
  const contributions: Partial<Record<RatingFamily, number | null>> = rating?.finalAttribution ?? {};
  const rows = order.flatMap(id => {
    const value = contributions[id];
    return value === undefined ? [] : [{ id, value }];
  });
  const extent = Math.max(...rows.map(row => Math.abs(row.value ?? 0)));
  return <section id={detail ? undefined : 'player-rating'}>
    {detail ? <p className="mr-note"><bdi>{name}</bdi></p> : <header className="pr-heading"><div><h2>{title}</h2><p><bdi>{name}</bdi></p></div><ShareButton context={name} title={title}/></header>}
    {pending ? <Skeleton className="pr-loading"/> : !rating ? <p className="pr-surface pr-empty">{reason}</p> :
      <div className="pr-surface pr-rating">
        <div>
          <span>{'ROUND_IMPACT' in rating.finalAttribution ? 'H3' : 'H2'}</span>
          <strong>{number.format(rating.value)}</strong>
          <p>{t('overall-rank', 'Overall rank')} · {rating.rank}</p>
          {rating.losingTeamRank !== null && <p>{t('losing-team-rank', 'Losing-roster rank')} · {rating.losingTeamRank}</p>}
          {rating.arithmetic && <small>{t('player-rating-base', 'Base')} · {number.format(rating.arithmetic.origin)}</small>}
        </div>
        <dl>{rows.map(({ id, value }) => <div key={id} data-negative={value !== null && value < 0}>
          <dt>{families[id]}</dt>
          <dd><span aria-hidden="true"><i style={{ width: value !== null && extent ? (Math.abs(value) / extent * 50) + '%' : 0 }}/></span>
            <bdi>{value == null ? '—' : signed.format(value)}</bdi>
          </dd>
        </div>)}</dl>
      </div>}
  </section>;
}
