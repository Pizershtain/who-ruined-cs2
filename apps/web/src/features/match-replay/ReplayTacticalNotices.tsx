import { useTranslation } from 'react-i18next';
import { tacticalAppearance, type TacticalEvent, type TacticalKind } from './tactical-events.js';

export function tacticalEventLabel(kind: TacticalKind, t: ReturnType<typeof useTranslation>['t']): string {
  switch (kind) {
    case 'FLASH_DETONATE': return t('replay-tactical-flash', { ns: 'match', defaultValue: 'Flash detonated' });
    case 'HE_DETONATE': return t('replay-tactical-he', { ns: 'match', defaultValue: 'HE detonated' });
    case 'SMOKE_DETONATE': return t('replay-tactical-smoke', { ns: 'match', defaultValue: 'Smoke deployed' });
    case 'INFERNO_START': return t('replay-tactical-fire-start', { ns: 'match', defaultValue: 'Fire started' });
    case 'INFERNO_EXPIRE': return t('replay-tactical-fire-end', { ns: 'match', defaultValue: 'Fire ended' });
    case 'BOMB_EXPLODED': return t('recorded-explosion', { ns: 'translation', defaultValue: 'Bomb exploded' });
  }
}

export function ReplayTacticalNotices({ events }: { events: readonly TacticalEvent[] }) {
  const { t } = useTranslation('match');
  const kinds = [...new Set(events.map(event => event.kind))];
  if (kinds.length === 0) return null;
  return <ul className="replay-tactical-notices" aria-label={t('replay-tactical-events', 'Tactical events')}>
    {kinds.map(kind => <li key={kind}><span aria-hidden="true" style={{ color: `var(${tacticalAppearance[kind].color})` }}>{tacticalAppearance[kind].glyph}</span>{tacticalEventLabel(kind, t)}</li>)}
  </ul>;
}
