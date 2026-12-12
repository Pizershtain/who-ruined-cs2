import { useState } from 'react';

type MapName = string | null | undefined;
type Artwork = Partial<Record<'background' | 'icon' | 'cover' | 'thumbnail', string>> & { angles: readonly string[] };
declare const __MAP_ARTWORK__: Readonly<Record<string, Artwork>>;
declare const __MATCH_MAP_COVERS__: Readonly<Record<string, string>>;

export function displayMapName(map: MapName): string {
  if (!map) return '—';
  if (map === 'de_dust2') return 'Dust II';
  if (map === 'de_cbble') return 'Cobblestone';
  if (!/^(de|cs|ar)_[a-z0-9_]+$/.test(map)) return map;
  return map.slice(3).replaceAll('_', ' ').replace(/\b[a-z]/g, letter => letter.toUpperCase());
}

function artwork(map: MapName) {
  return map && Object.hasOwn(__MAP_ARTWORK__, map) ? __MAP_ARTWORK__[map] : undefined;
}

export const mapBackground = (map: MapName) => artwork(map)?.background;
export const mapCover = (map: MapName) => artwork(map)?.cover ?? mapBackground(map);
export const mapThumbnail = (map: MapName) => artwork(map)?.thumbnail ?? mapCover(map);
export const mapIcon = (map: MapName) => artwork(map)?.icon;
export const mapRadar = (map: MapName) =>
  map && Object.hasOwn(__MATCH_MAP_COVERS__, map) ? __MATCH_MAP_COVERS__[map] : undefined;

const fallback = '/who-ruined/interface/backgrounds/cover-fallback.svg';

export function useReportBackground(map: MapName) {
  const [offset] = useState(() => Math.random());
  const frames = artwork(map)?.angles ?? [];
  return frames[Math.floor(offset * frames.length)] ?? fallback;
}

export function handleBackgroundError(event: React.SyntheticEvent<HTMLImageElement>) {
  const image = event.currentTarget;
  if (image.getAttribute('src') === fallback) image.hidden = true;
  else image.src = fallback;
}
