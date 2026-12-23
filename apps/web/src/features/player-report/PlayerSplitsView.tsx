import type { ReplayMetadata } from '@who-ruined/contracts';
import type { ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import type { MatchData, PlayerSplit } from '@who-ruined/contracts';
import type { PlayerMetrics } from '../../entities/match/types.js';
import { demoBuild } from '../../shared/env.js';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { RoundTimeline } from '../match-report/index.js';
import { Skeleton } from '../../shared/ui/Skeleton.js';
import { Unavailable } from '../../shared/ui/States.js';

export function PlayerSplitsView({ match, player, metrics, pending, children, base, replayRounds }: {
  match: MatchData; player: MatchData['players'][number]; metrics: PlayerMetrics | undefined;
  pending: boolean; children?: ReactNode; base: string; replayRounds?: ReplayMetadata['rounds'] | undefined;
}) {
  const { t, i18n } = useTranslation('player');
  const { t: tm } = useTranslation('match');
  const count = new Intl.NumberFormat(i18n.resolvedLanguage, { maximumFractionDigits: 1 });
  const format = (n: number | null | undefined) => n == null ? '—' : count.format(n);
  const name = player.displayName || t('unnamed', 'Unnamed player');
  const stats = metrics?.analytics;
  const splits = stats?.splits;
  const sideTitle = t('player-sides', 'CT and T performance');
  const he = tm('he-damage', 'HE damage');
  const partial = tm('partial', 'Partial data');
  const missing = pending ? <Skeleton className="pr-loading"/> : <Unavailable/>;
  const values = (row: PlayerSplit) => <>
    <td dir="ltr">{[row.kills, row.deaths, row.assists].map(format).join(' / ')}</td><td>{format(row.adr)}</td>
  </>;
  const side = (title: string, row: PlayerSplit) => <tr key={title}>
    <th scope="row">{title}{row.partial && <small>{partial}</small>}</th><td>{format(row.roundsPlayed)}</td>
    {values(row)}<td>{format(row.headshots)}</td><td>{format(row.heDamage)}</td>
  </tr>;
  const last = splits?.timeline.at(-1);
  return <>
    <section id="player-sides">
      <header className="pr-heading">
        <div><h2>{sideTitle}</h2><p>{t('player-side-scope', 'Rounds grouped by the side {{name}} played in each round.', { name })}</p></div>
        <ShareButton context={name} title={sideTitle}/>
      </header>
      {stats ? <div className="pr-surface pr-table" data-share-expand="" tabIndex={0} role="region" aria-label={sideTitle}>
        <table><thead><tr><th scope="col">{t('player-split', 'Scope')}</th><th scope="col">{tm('rounds', 'Rounds')}</th>
          <th scope="col">K / D / A</th><th scope="col">ADR</th><th scope="col">HS</th><th scope="col">{he}</th>
        </tr></thead><tbody>
          {side(t('adaptive-match', 'Whole match'), {
            ...stats, headshots: last?.roundsPlayed === stats.roundsPlayed ? last.headshots : null,
            heDamage: stats.grenades.heEnemyDamage, partial: !!last?.partial || match.quality === 'PARTIAL',
          })}
          {splits && side('CT', splits.CT)}{splits && side('T', splits.T)}
        </tbody></table>
      </div> : missing}
    </section>
    {children}
    <RoundTimeline match={match} player={player} metrics={metrics} pending={pending} playerReport
      replayRounds={!demoBuild && base.startsWith('/matches/') ? replayRounds : undefined}/>
  </>;
}
