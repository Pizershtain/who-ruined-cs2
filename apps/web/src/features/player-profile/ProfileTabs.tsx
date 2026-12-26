import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// Existing Steam callbacks and bookmarks still target ?tab=about or ?tab=matches.
export function useProfileSection(ready: boolean) {
  const [search] = useSearchParams();
  const shared = search.get('share');
  const tab = search.get('tab');
  const target = shared && /^(profile|analysis)-[a-z]+$/.test(shared) ? shared
    : tab && ['about', 'matches', 'stats'].includes(tab) ? 'ac-' + tab : null;
  const current = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !target) {
      current.current = null;
      return;
    }
    if (current.current === target) return;
    const element = document.getElementById(target);
    if (!element) return;
    current.current = target;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'start' });
  }, [ready, target]);
}

export type ProfileSide = 'all' | 'CT' | 'T';

export function useSharedSide() {
  const [search] = useSearchParams();
  const side = search.get('side');
  return side === 'CT' || side === 'T' ? side : 'all';
}

export function SideTabs({ side, onChange }: { side: ProfileSide; onChange: (side: ProfileSide) => void }) {
  const { t } = useTranslation('player');
  return (
    <div className="ac-actions ac-segments" role="group" aria-label={t('profile-side', 'Player side')}>
      {(['all', 'CT', 'T'] as const).map((item) => (
        <button
          key={item}
          type="button"
          className="button secondary"
          aria-pressed={side === item}
          onClick={() => onChange(item)}
        >
          {item === 'all' ? t('profile-overall', 'Overall') : item}
        </button>
      ))}
    </div>
  );
}
