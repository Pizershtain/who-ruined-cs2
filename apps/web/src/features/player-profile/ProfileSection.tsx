import { createContext, useContext, type ReactNode } from 'react';
import { useTranslation } from 'react-i18next';
import { ShareButton } from '../../shared/ui/ShareButton.js';
import { Skeleton } from '../../shared/ui/index.js';
import { mapCover } from '../../shared/map-art.js';
import './profile.css';

export const ProfilePublicLink = createContext<string | null>(null);

export function ProfileSection({
  title,
  subtitle,
  nickname,
  children,
  id,
  shareParams,
}: {
  title: string;
  subtitle?: ReactNode;
  nickname?: string | undefined;
  children: ReactNode;
  id?: string;
  shareParams?: Record<string, string>;
}) {
  const publicLink = useContext(ProfilePublicLink);
  const [path, search] = publicLink?.split('?') ?? [];
  const params = new URLSearchParams(search);
  for (const [key, value] of Object.entries(shareParams ?? {})) params.set(key, value);
  return (
    <section className="ac-section" id={id} tabIndex={id ? -1 : undefined}>
      <header className="ac-heading">
        <div>
          <h2>{title}</h2>
          {subtitle && <p>{subtitle}</p>}
        </div>
        {nickname && path && id && <ShareButton title={title} context={nickname} url={path + '?' + params + '#' + id} />}
      </header>
      {children}
    </section>
  );
}

export function ProfileAvatar({ nickname }: { nickname: string }) {
  const { i18n } = useTranslation();
  const initial = new Intl.Segmenter(i18n.resolvedLanguage, { granularity: 'grapheme' })
    .segment(nickname.trim())
    .containing(0)?.segment;
  return (
    <bdi className="ac-avatar" aria-hidden="true">
      {initial || '—'}
    </bdi>
  );
}

export function MapCover({ map }: { map: string | null }) {
  const src = mapCover(map);
  return src ? (
    <img alt="" className="ac-map-art" loading="lazy" src={src} />
  ) : (
    <span className="ac-map-art" aria-hidden="true" />
  );
}

export function ProfileSkeleton() {
  const { t } = useTranslation();
  return (
    <div className="ac-page" role="status" aria-busy="true">
      <span className="sr-only">{t('loading', 'Loading…')}</span>
      <div className="ac-hero" aria-hidden="true">
        <div className="ac-identity">
          <Skeleton className="ac-avatar" />
          <div>
            <Skeleton className="skeleton-title" />
            <Skeleton className="skeleton-line" />
          </div>
        </div>
        <Skeleton className="ac-placeholder" />
      </div>
      {[0, 1].map((n) => (
        <div key={n} className="ac-section" aria-hidden="true">
          <Skeleton className="skeleton-title" />
          <Skeleton className="skeleton-line" />
          <div className="ac-duo">
            <Skeleton className="ac-placeholder" />
            <Skeleton className="ac-placeholder" />
          </div>
        </div>
      ))}
    </div>
  );
}
