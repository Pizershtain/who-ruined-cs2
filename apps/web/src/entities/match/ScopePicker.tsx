import { matchKillCounts } from './adapter.js';
import { useTranslation } from 'react-i18next';
import { useLocation, useNavigate } from 'react-router-dom';
import type { PlayerMetrics } from './types.js';
import './scope-picker.css';

export type MatchScope = 'MATCH' | 'CT' | 'T';

// Share links still whitelist just their own section's keys.
export function useReportSearch() {
  const location = useLocation();
  const navigate = useNavigate();
  return (fields: Record<string, string | undefined>) => {
    const params = new URLSearchParams(location.search);
    for (const [key, value] of Object.entries(fields)) {
      if (value) params.set(key, value);
      else params.delete(key);
    }
    void navigate({ search: params.toString(), hash: location.hash }, { replace: true, preventScrollReset: true });
  };
}

export function useMatchScope(key: 'metricsScope' | 'compareScope' | 'scoreScope') {
  const { search } = useLocation();
  const update = useReportSearch();
  const values = new URLSearchParams(search).getAll(key);
  const scope: MatchScope = values.length === 1 && (values[0] === 'CT' || values[0] === 'T') ? values[0] : 'MATCH';
  return [scope, (next: MatchScope) => update({ [key]: next })] as const;
}

export function scopedStats(player: PlayerMetrics | undefined, scope: MatchScope) {
  const stats = player?.analytics;
  const last = stats?.splits?.timeline.at(-1);
  if (scope === 'MATCH') return {
    kills: player?.kills, deaths: player?.deaths, assists: player?.assists, headshots: last?.headshots,
    adr: player?.adr, damage: player?.damage, heDamage: player?.heDamage, rounds: stats?.roundsPlayed,
    kast: player?.kast, rating: player?.rating?.value, multiKills: matchKillCounts(player),
    partial: !!last?.partial || !!stats?.matchMultiKills?.partial,
  };
  const side = stats?.splits?.[scope];
  return {
    kills: side?.kills, deaths: side?.deaths, assists: side?.assists, headshots: side?.headshots,
    adr: side?.adr, damage: side?.enemyDamage, heDamage: side?.heDamage, rounds: side?.roundsPlayed,
    kast: side?.kastPercent, rating: null, multiKills: stats?.multiKillsBySide?.[scope], partial: !!side?.partial,
  };
}

export function ScopePicker({ scope, change, label }: { scope: MatchScope; change: (next: MatchScope) => void; label: string }) {
  const { t } = useTranslation('match');
  return <div className="scope-picker" role="group" aria-label={label}>
    {(['MATCH', 'CT', 'T'] as const).map(item =>
      <button key={item} type="button" aria-pressed={scope === item} onClick={() => change(item)}>
        {item === 'MATCH' ? t('mr-whole', 'Entire match') : t('mr-side', 'As {{side}}', { side: item })}
      </button>)}
  </div>;
}
