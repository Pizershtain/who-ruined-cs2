import { useEffect, useState } from 'react';
import type { ReplayRadarLayer } from '@who-ruined/contracts';

type FloorRequest = {
  requested: ReplayRadarLayer | null;
  displayed: { layer: ReplayRadarLayer; image: HTMLImageElement } | null;
  failed: boolean;
};

export function requestFloor(requested: ReplayRadarLayer | null, previous: FloorRequest['displayed']): FloorRequest {
  return { requested, displayed: previous, failed: false };
}

export function finishFloor(current: FloorRequest, request: FloorRequest, image: HTMLImageElement | null): FloorRequest {
  // Even a second request for the same URL must ignore the first request's callbacks.
  if (current !== request || !request.requested) return current;
  if (!image || image.naturalWidth !== image.naturalHeight || ![1024, 2048].includes(image.naturalWidth)) {
    return { ...current, failed: true };
  }
  return { ...current, displayed: { layer: request.requested, image } };
}

export function useRadarFloor(requested: ReplayRadarLayer | null, layers: readonly ReplayRadarLayer[]) {
  const [request, setRequest] = useState(() => requestFloor(requested, null));
  if (request.requested !== requested) {
    // Keep a validated background only while switching within this map revision.
    const previous = requested && request.displayed && layers.includes(request.displayed.layer) ? request.displayed : null;
    setRequest(requestFloor(requested, previous));
  }
  const loading = !!requested && requested !== request.displayed?.layer && !request.failed;
  useEffect(() => {
    if (!loading || !requested) return;
    const bitmap = new Image();
    bitmap.onload = () => setRequest(current => finishFloor(current, request, bitmap));
    bitmap.onerror = () => setRequest(current => finishFloor(current, request, null));
    bitmap.src = requested.imageUrl;
    return () => { bitmap.onload = null; bitmap.onerror = null; };
  }, [loading, request, requested]);
  return {
    displayed: request.displayed, failed: request.failed, loading,
    retry: () => setRequest(requestFloor(requested, request.displayed)),
  };
}
