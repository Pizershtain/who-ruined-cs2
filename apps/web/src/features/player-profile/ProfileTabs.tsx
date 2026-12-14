import { useEffect, useRef } from 'react';
import { useSearchParams } from 'react-router-dom';
import { useTranslation } from 'react-i18next';

// Existing Steam callbacks and bookmarks still target ?tab=about or ?tab=matches.
export function useProfileSection(ready: boolean) {
  const [search] = useSearchParams();
  const target = search.get('tab');
  const current = useRef<string | null>(null);
  useEffect(() => {
    if (!ready || !target || !['about', 'matches', 'stats'].includes(target)) {
      current.current = null;
      return;
    }
    if (current.current === target) return;
    const element = document.getElementById('ac-' + target);
    if (!element) return;
    current.current = target;
    element.focus({ preventScroll: true });
    element.scrollIntoView({ block: 'start' });
  }, [ready, target]);
}

export type ProfileSide = 'all' | 'CT' | 'T';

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
