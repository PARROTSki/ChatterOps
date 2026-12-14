/*
  The displays as screenshots number them: the main display first (0), then the others left to right, top to bottom;
  and which desktopCapturer source is which display. Plain functions, unit-tested.
*/
import { SHOT } from '../../shared/constants';
import type { Rect } from './foregroundParse';

export interface DisplayInfo {
  id: number;
  bounds: Rect;
  scaleFactor: number;
  /** Rotation in degrees (a turned display's thumbnail is turned too). */
  rotation?: number;
}

/** The main display first, then the others by position. */
export function orderDisplays<T extends DisplayInfo>(displays: T[], primaryId: number): T[] {
  return [...displays].sort((a, b) => {
    if (a.id === primaryId) return -1;
    if (b.id === primaryId) return 1;
    return a.bounds.x - b.bounds.x || a.bounds.y - b.bounds.y || a.id - b.id;
  });
}

/** A key that changes when displays are added, removed, moved, resized or rescaled. */
export function layoutKey(displays: DisplayInfo[]): string {
  return displays.map((d) => `${d.id}:${d.bounds.x},${d.bounds.y},${d.bounds.width}x${d.bounds.height}@${d.scaleFactor}`).join(';');
}

/**
 * For each display, the index of its desktopCapturer source (-1: none). Matched by display_id; displays it doesn't
 * name take the sources left over, in order (Linux can leave display_id empty).
 */
export function matchSources(sources: { display_id: string }[], displays: { id: number }[]): number[] {
  const taken = new Set<number>();
  const out = displays.map((d) => {
    const i = sources.findIndex((s, k) => !taken.has(k) && s.display_id !== '' && s.display_id === String(d.id));
    if (i !== -1) taken.add(i);
    return i;
  });
  return out.map((i) => {
    if (i !== -1) return i;
    const k = sources.findIndex((s, n) => !taken.has(n) && (s.display_id === '' || !displays.some((d) => String(d.id) === s.display_id)));
    if (k === -1) return -1;
    taken.add(k);
    return k;
  });
}

/** A display's size in real pixels. */
export function physicalSize(d: DisplayInfo): { width: number; height: number } {
  return { width: Math.round(d.bounds.width * d.scaleFactor), height: Math.round(d.bounds.height * d.scaleFactor) };
}

/** How wide each display's screenshot is: its real width, at most SHOT.maxWidth. */
export function shotWidth(d: DisplayInfo, maxWidth: number = SHOT.maxWidth): number {
  return Math.max(1, Math.min(maxWidth, physicalSize(d).width));
}

/**
 * The thumbnail box to ask desktopCapturer for (one size for all displays; each is fitted inside it keeping its
 * shape): wide enough for the widest screenshot, tall enough that no display comes out narrower than its own.
 */
export function shotBox(displays: DisplayInfo[], maxWidth: number = SHOT.maxWidth): { width: number; height: number } {
  if (!displays.length) return { width: maxWidth, height: maxWidth };
  let width = 1;
  let height = 1;
  for (const d of displays) {
    const w = shotWidth(d, maxWidth);
    width = Math.max(width, w);
    height = Math.max(height, Math.ceil((w * d.bounds.height) / Math.max(1, d.bounds.width)));
  }
  return { width, height };
}
