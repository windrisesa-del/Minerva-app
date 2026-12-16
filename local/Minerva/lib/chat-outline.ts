export interface OutlineMarker {
  first: number;
  last: number;
  top: number;
}

/** Follow the hovered turn until the measured preview reaches the rail's bottom edge. */
export function outlinePreviewTop(anchorTop: number, railHeight: number, previewHeight: number, scrollTop = 0): number {
  return Math.max(8, Math.min(anchorTop - scrollTop - 16, railHeight - previewHeight - 8));
}

/** A finite, smooth falloff keeps distant turns still and never moves their hit rows. */
export function outlineProximity(markerTop: number, pointerTop: number | null, radius = 110): number {
  if (pointerTop === null || radius <= 0) return 0;
  const distance = Math.abs(markerTop - pointerTop);
  if (distance >= radius) return 0;
  return (1 + Math.cos(Math.PI * distance / radius)) / 2;
}

function smoothOutlineProgress(start: number, end: number, value: number): number {
  const progress = Math.max(0, Math.min(1, (value - start) / (end - start)));
  return progress * progress * (3 - 2 * progress);
}

/** Deform first, separate the endpoints next, then reveal text once it has room. */
export function outlineMorphState(proximity: number, width: number) {
  const spread = Math.max(0, width) * smoothOutlineProgress(.15, .95, proximity);
  return {
    spread,
    dotPhase: smoothOutlineProgress(0, .7, proximity),
    endOpacity: width > 50 ? smoothOutlineProgress(10, Math.min(30, width * .2), spread) : 0,
    titleOpacity: width > 50 ? smoothOutlineProgress(.32, .82, proximity)
      * smoothOutlineProgress(28, Math.min(96, width * .6), spread) : 0,
  };
}

/** Capsule ink area grows gently from the circle to the line, without an intermediate bulge. */
export function outlineDotGeometry(phase: number) {
  const progress = Math.max(0, Math.min(1, phase));
  const cornerArea = 1 - Math.PI / 4;
  const startArea = Math.PI * 25 / 4;
  const endArea = 24 - cornerArea * 4;
  const area = startArea + (endArea - startArea) * progress;
  const width = 5 + 7 * progress;
  const height = 2 * area / (width + Math.sqrt(width * width - 4 * cornerArea * area));
  return { width, height };
}

/** Use the whole interval between markers, rather than disconnected hover boxes. */
export function outlineMarkerBounds(markers: OutlineMarker[], index: number, height: number) {
  const marker = markers[index];
  return {
    top: Math.max(36, index ? (markers[index - 1].top + marker.top) / 2 : marker.top - 23),
    bottom: Math.min(height, index < markers.length - 1 ? (marker.top + markers[index + 1].top) / 2 : marker.top + 23),
  };
}

export function nearestOutlineMarker(markers: OutlineMarker[], top: number, height: number): OutlineMarker | null {
  if (!markers.length) return null;
  let low = 0;
  let high = markers.length - 1;
  while (low < high) {
    const middle = Math.floor((low + high) / 2);
    if (top < (markers[middle].top + markers[middle + 1].top) / 2) high = middle;
    else low = middle + 1;
  }
  const bounds = outlineMarkerBounds(markers, low, height);
  return top >= bounds.top && top <= bounds.bottom ? markers[low] : null;
}

export interface OutlineHoverTarget { id: string; top: number }

/** Repeated samples in one turn do not restart intent; new turns replace stale work. */
export function createOutlineHoverIntent(
  commit: (target: OutlineHoverTarget) => void,
  currentId: () => string | null,
  schedule = (callback: () => void, delay: number): (() => void) => {
    const timer = setTimeout(callback, delay);
    return () => clearTimeout(timer);
  },
) {
  let pendingId: string | null = null;
  let cancelPending: (() => void) | null = null;
  const cancel = () => { cancelPending?.(); cancelPending = null; pendingId = null; };
  return {
    cancel,
    request(target: OutlineHoverTarget, immediate = false) {
      const shown = currentId();
      if (!immediate && shown === target.id) { cancel(); return; }
      if (!immediate && pendingId === target.id) return;
      cancel();
      if (immediate) { commit(target); return; }
      pendingId = target.id;
      cancelPending = schedule(() => {
        pendingId = null; cancelPending = null; commit(target);
      }, shown ? 32 : 72);
    },
  };
}

export const OUTLINE_MIN_GAP = 26;
export const OUTLINE_MAX_GAP = 46;
export const OUTLINE_SCROLL_TOP = 36;

export function outlineContentHeight(markers: OutlineMarker[], height: number): number {
  return Math.max(height, (markers.at(-1)?.top ?? 0) + 16);
}

/** Compress spacing first, then overflow vertically without merging turns. */
export function layoutOutlineMarkers(count: number, height: number): OutlineMarker[] {
  if (count <= 0 || height <= 0) return [];
  const start = 54;
  const usable = Math.max(0, height - start - 16);
  const gap = count > 1 ? Math.max(OUTLINE_MIN_GAP, Math.min(OUTLINE_MAX_GAP, usable / (count - 1))) : 0;
  return Array.from({ length: count }, (_, i) => ({
    first: i,
    last: i,
    top: start + i * gap,
  }));
}

export function outlineMatches(text: string, query: string): boolean {
  const normalized = text.toLocaleLowerCase();
  return query.toLocaleLowerCase().trim().split(/\s+/).every((part) => normalized.includes(part));
}

export function outlineSnippet(text: string, query = "", length = 90): string {
  const plain = text.replace(/!\[([^\]]*)\]\([^)]*\)/g, "$1")
    .replace(/\[([^\]]+)\]\([^)]*\)/g, "$1")
    .replace(/^[ \t]*#{1,6}\s+/gm, "").replace(/[*`~]/g, "").replace(/\s+/g, " ").trim();
  const firstTerm = query.toLocaleLowerCase().trim().split(/\s+/)[0];
  const match = firstTerm ? plain.toLocaleLowerCase().indexOf(firstTerm) : 0;
  const start = Math.max(0, match - 24);
  return `${start > 0 ? "…" : ""}${plain.slice(start, start + length)}${plain.length > start + length ? "…" : ""}`;
}
