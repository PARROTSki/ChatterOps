/*
  The screen-change number (docs/API.md, "The screen-change number"): a 64 × 36 grayscale fingerprint of the window in
  front (cut from its display's thumbnail), compared with the oldest one kept from the last 75 seconds of the same
  window. All the pixel math is here, as plain functions on BGRA bitmaps (what Electron's nativeImage.toBitmap gives),
  so it's tested without Electron.
*/
import { FINGERPRINT } from '../../shared/constants';
import type { Rect } from './foregroundParse';

/** A bitmap as Electron gives it: BGRA, 4 bytes a pixel, rows top to bottom. */
export interface Bitmap {
  data: Uint8Array;
  width: number;
  height: number;
}

/** Luminance of a pixel, 0..255 (0.299 R + 0.587 G + 0.114 B). */
export function luminance(r: number, g: number, b: number): number {
  return 0.299 * r + 0.587 * g + 0.114 * b;
}

/**
 * The luminance of `region` of a bitmap, averaged down to outW × outH (each output pixel is the area-weighted mean of
 * the source pixels it covers, so a 1-pixel change anywhere moves it a little). Values rounded to 0..255.
 */
export function grayRegion(bmp: Bitmap, region: Rect, outW: number, outH: number): Uint8Array {
  const out = new Uint8Array(outW * outH);
  const x0 = Math.max(0, region.x);
  const y0 = Math.max(0, region.y);
  const x1 = Math.min(bmp.width, region.x + region.width);
  const y1 = Math.min(bmp.height, region.y + region.height);
  if (x1 <= x0 || y1 <= y0 || outW <= 0 || outH <= 0) return out;
  const sw = (x1 - x0) / outW;
  const sh = (y1 - y0) / outH;
  const stride = bmp.width * 4;
  for (let oy = 0; oy < outH; oy++) {
    const top = y0 + oy * sh;
    const bottom = top + sh;
    for (let ox = 0; ox < outW; ox++) {
      const left = x0 + ox * sw;
      const right = left + sw;
      let sum = 0;
      let area = 0;
      for (let sy = Math.floor(top); sy < Math.ceil(bottom) && sy < y1; sy++) {
        const wy = Math.min(bottom, sy + 1) - Math.max(top, sy);
        if (wy <= 0) continue;
        const row = sy * stride;
        for (let sx = Math.floor(left); sx < Math.ceil(right) && sx < x1; sx++) {
          const wx = Math.min(right, sx + 1) - Math.max(left, sx);
          if (wx <= 0) continue;
          const i = row + sx * 4;
          const w = wx * wy;
          sum += w * luminance(bmp.data[i + 2], bmp.data[i + 1], bmp.data[i]);
          area += w;
        }
      }
      out[oy * outW + ox] = area > 0 ? Math.min(255, Math.round(sum / area)) : 0;
    }
  }
  return out;
}

/**
 * Several displays' whole thumbnails side by side in one outW × outH fingerprint: each gets a share of the columns
 * by its width at the same height (at least one column each).
 */
export function sideBySide(bitmaps: Bitmap[], outW: number = FINGERPRINT.width, outH: number = FINGERPRINT.height): Uint8Array {
  const out = new Uint8Array(outW * outH);
  const usable = bitmaps.filter((b) => b.width > 0 && b.height > 0).slice(0, outW);
  if (!usable.length) return out;
  const widths = usable.map((b) => b.width / b.height);
  const total = widths.reduce((a, b) => a + b, 0);
  const cols = widths.map((w) => Math.max(1, Math.floor((w / total) * outW)));
  // Hand out what rounding left over, widest displays first; take back any excess the same way.
  let rest = outW - cols.reduce((a, b) => a + b, 0);
  const order = widths.map((w, i) => ({ w, i })).sort((a, b) => b.w - a.w);
  for (let k = 0; rest !== 0 && k < order.length * outW; k++) {
    const i = order[k % order.length].i;
    if (rest > 0) {
      cols[i]++;
      rest--;
    } else if (cols[i] > 1) {
      cols[i]--;
      rest++;
    }
  }
  let offset = 0;
  usable.forEach((bmp, i) => {
    const part = grayRegion(bmp, { x: 0, y: 0, width: bmp.width, height: bmp.height }, cols[i], outH);
    for (let y = 0; y < outH; y++) out.set(part.subarray(y * cols[i], (y + 1) * cols[i]), y * outW + offset);
    offset += cols[i];
  });
  return out;
}

export interface DisplayArea {
  /** The display's bounds in screen coordinates (Electron's DIP). */
  bounds: Rect;
  /** Its thumbnail's size in pixels. */
  thumb: { width: number; height: number };
}

/** Thumbnail pixels a window must cover at least to be measured on its own (else: whole displays). */
export const MIN_CROP = { width: 8, height: 6 } as const;

function overlap(a: Rect, b: Rect): Rect | null {
  const x = Math.max(a.x, b.x);
  const y = Math.max(a.y, b.y);
  const r = Math.min(a.x + a.width, b.x + b.width);
  const bottom = Math.min(a.y + a.height, b.y + b.height);
  return r > x && bottom > y ? { x, y, width: r - x, height: bottom - y } : null;
}

/**
 * Where a window (screen coordinates) is in its display's thumbnail: the display holding most of it, and its part on
 * that display scaled to thumbnail pixels (rounded outward, clamped). Null when it's on no display or too small.
 */
export function windowCrop(win: Rect, displays: DisplayArea[]): { index: number; region: Rect } | null {
  let index = -1;
  let part: Rect | null = null;
  let bestArea = 0;
  for (let i = 0; i < displays.length; i++) {
    const p = overlap(win, displays[i].bounds);
    if (p && p.width * p.height > bestArea) {
      index = i;
      part = p;
      bestArea = p.width * p.height;
    }
  }
  if (!part) return null;
  const d = displays[index];
  if (d.bounds.width <= 0 || d.bounds.height <= 0) return null;
  const sx = d.thumb.width / d.bounds.width;
  const sy = d.thumb.height / d.bounds.height;
  const left = Math.max(0, Math.floor((part.x - d.bounds.x) * sx));
  const top = Math.max(0, Math.floor((part.y - d.bounds.y) * sy));
  const right = Math.min(d.thumb.width, Math.ceil((part.x + part.width - d.bounds.x) * sx));
  const bottom = Math.min(d.thumb.height, Math.ceil((part.y + part.height - d.bounds.y) * sy));
  const region = { x: left, y: top, width: right - left, height: bottom - top };
  if (region.width < MIN_CROP.width || region.height < MIN_CROP.height) return null;
  return { index, region };
}

/** Share (0..1) of fingerprint pixels whose luminance moved by more than `threshold`; null when they can't be compared. */
export function changeRatio(a: Uint8Array, b: Uint8Array, threshold: number = FINGERPRINT.threshold): number | null {
  if (!a.length || a.length !== b.length) return null;
  let moved = 0;
  for (let i = 0; i < a.length; i++) if (Math.abs(a[i] - b[i]) > threshold) moved++;
  return moved / a.length;
}

/** All black (or nearly): a screenshot that captured nothing (a screen turned off, capture blocked). */
export function isBlack(gray: Uint8Array, max = 10): boolean {
  if (!gray.length) return true;
  for (let i = 0; i < gray.length; i++) if (gray[i] > max) return false;
  return true;
}

/**
 * The fingerprints of the window in front, kept for the last 75 seconds. A different window, a moved or resized one,
 * or a change in the displays (a different key) starts afresh.
 */
export class ChangeTracker {
  private key: string | null = null;
  private kept: { at: number; fp: Uint8Array }[] = [];

  constructor(
    private readonly windowMs: number = FINGERPRINT.windowMs,
    private readonly threshold: number = FINGERPRINT.threshold,
  ) {}

  /** The change against the oldest fingerprint of the last `windowMs` of the same window; null for a fresh start. */
  measure(key: string, fp: Uint8Array, now: number): number | null {
    if (key !== this.key) {
      this.key = key;
      this.kept = [{ at: now, fp }];
      return null;
    }
    this.kept = this.kept.filter((k) => now - k.at <= this.windowMs && k.at <= now);
    const oldest = this.kept[0];
    this.kept.push({ at: now, fp });
    return oldest ? changeRatio(oldest.fp, fp, this.threshold) : null;
  }

  reset(): void {
    this.key = null;
    this.kept = [];
  }
}

/** The key telling windows apart: the window's id and exact place, and the displays' layout. */
export function windowKey(id: string | null, rect: Rect | null, layout: string): string {
  const where = rect ? `${rect.x},${rect.y},${rect.width},${rect.height}` : 'screens';
  return `${id ?? '?'}|${where}|${layout}`;
}
