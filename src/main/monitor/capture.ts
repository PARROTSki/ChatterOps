/*
  What ChatterOps sees of the screen, through Electron's desktopCapturer (src/main only):
  - screenshots: each display separately, at most SHOT.maxWidth wide, JPEG at SHOT.quality;
  - the screen-change number: a small thumbnail of every display, the window in front cut from its display (or every
    display side by side when its place isn't known), compared with the last 75 seconds (fingerprint.ts).
*/
import { desktopCapturer, screen, type NativeImage } from 'electron';
import { FINGERPRINT, SHOT } from '../../shared/constants';
import { ChangeTracker, grayRegion, isBlack, sideBySide, windowCrop, windowKey, type Bitmap } from './fingerprint';
import { layoutKey, matchSources, orderDisplays, shotBox, shotWidth, type DisplayInfo } from './displays';
import type { Foreground, Rect } from './foregroundParse';
import { screenAccess } from './screenAccess';

export interface ShotPart {
  /** 0-based, the main display first. */
  screen: number;
  width: number;
  height: number;
  jpeg: Buffer;
}

export interface ShotResult {
  shots: ShotPart[];
  /** Something to tell the chatter (nothing captured, all black…), in words. */
  problem: string | null;
}

/** The website takes up to 6 MB a screenshot; anything near that is made smaller. */
const MAX_JPEG_BYTES = 5_500_000;
/** Thumbnails for the screen-change number: about 320 px across. */
const CHANGE_THUMB = { width: 320, height: 320 };

export const CAPTURE_WORDS = {
  failed: 'Screenshots couldn’t be taken on this computer. Your activity is still being checked. If this keeps happening, restart ChatterOps.',
  black: 'Screenshots are coming out black. Make sure your screen is on and that no app is blocking screen capture.',
  macAccess: 'ChatterOps isn’t allowed to record the screen. Allow it in System Settings → Privacy & Security → Screen Recording, then quit and reopen ChatterOps.',
} as const;

function displaysNow(): DisplayInfo[] {
  const primary = screen.getPrimaryDisplay();
  return orderDisplays(
    screen.getAllDisplays().map((d) => ({ id: d.id, bounds: d.bounds, scaleFactor: d.scaleFactor || 1, rotation: d.rotation })),
    primary.id,
  );
}

function bitmapOf(image: NativeImage): Bitmap | null {
  if (image.isEmpty()) return null;
  const { width, height } = image.getSize();
  const data = image.toBitmap();
  if (!width || !height || data.length !== width * height * 4) return null;
  return { data, width, height };
}

/** The helper's window bounds in Electron's screen coordinates (DIP). */
export function toScreenRect(bounds: Rect, platform: NodeJS.Platform): Rect {
  if (platform === 'win32') {
    // The Windows helper is DPI-aware: physical pixels, turned into DIP by the display they're on.
    return screen.screenToDipRect(null, bounds);
  }
  if (platform === 'linux') {
    const a = screen.screenToDipPoint({ x: bounds.x, y: bounds.y });
    const b = screen.screenToDipPoint({ x: bounds.x + bounds.width, y: bounds.y + bounds.height });
    return { x: a.x, y: a.y, width: b.x - a.x, height: b.y - a.y };
  }
  // macOS: points already, like Electron's.
  return bounds;
}

export class Capture {
  private readonly tracker = new ChangeTracker();
  private failedOnce = false;

  constructor(private readonly o: { platform: NodeJS.Platform; log(message: string): void }) {}

  /** Can the screen be captured at all here (macOS: Screen Recording allowed)? */
  allowed(): boolean {
    return this.o.platform !== 'darwin' || screenAccess() === 'granted';
  }

  /** A fresh start for the screen-change number (after a break, a lock, a new shift). */
  reset(): void {
    this.tracker.reset();
  }

  /** The window in front's change against the last 75 seconds (null: unknown, or a fresh start). Never throws. */
  async change(fg: Foreground | null): Promise<number | null> {
    if (!this.allowed()) return null;
    try {
      const displays = displaysNow();
      if (!displays.length) return null;
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: CHANGE_THUMB, fetchWindowIcons: false });
      const matched = matchSources(sources, displays);
      const bitmaps = displays.map((_, i) => (matched[i] === -1 ? null : bitmapOf(sources[matched[i]].thumbnail)));
      if (!bitmaps.some(Boolean)) return null;
      const layout = layoutKey(displays);
      const rect = fg?.bounds ? toScreenRect(fg.bounds, this.o.platform) : null;
      const areas = displays.map((d, i) => ({
        bounds: d.bounds,
        thumb: { width: bitmaps[i]?.width ?? 0, height: bitmaps[i]?.height ?? 0 },
      }));
      const crop = rect ? windowCrop(rect, areas) : null;
      const now = Date.now();
      if (crop && bitmaps[crop.index]) {
        const fp = grayRegion(bitmaps[crop.index] as Bitmap, crop.region, FINGERPRINT.width, FINGERPRINT.height);
        return this.tracker.measure(windowKey(fg?.id ?? null, rect, layout), fp, now);
      }
      const fp = sideBySide(bitmaps.filter((b): b is Bitmap => !!b));
      return this.tracker.measure(windowKey(fg?.id ?? null, null, layout), fp, now);
    } catch (err) {
      if (!this.failedOnce) this.o.log(`The screen-change number couldn’t be measured: ${String(err)}`);
      this.failedOnce = true;
      return null;
    }
  }

  /** Every display's screenshot, the main display first. Never throws: a problem comes back in words. */
  async screenshots(): Promise<ShotResult> {
    if (!this.allowed()) return { shots: [], problem: CAPTURE_WORDS.macAccess };
    try {
      const displays = displaysNow();
      const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize: shotBox(displays), fetchWindowIcons: false });
      const matched = matchSources(sources, displays);
      const shots: ShotPart[] = [];
      let black = 0;
      displays.forEach((d, i) => {
        const source = matched[i] === -1 ? null : sources[matched[i]];
        if (!source || source.thumbnail.isEmpty()) return;
        let image = source.thumbnail;
        const width = shotWidth(d);
        if (image.getSize().width > width) image = image.resize({ width, quality: 'better' });
        const small = bitmapOf(image.resize({ width: 64, quality: 'good' }));
        if (!small || isBlack(grayRegion(small, { x: 0, y: 0, width: small.width, height: small.height }, 16, 9))) black++;
        let jpeg = image.toJPEG(SHOT.quality);
        if (jpeg.length > MAX_JPEG_BYTES) {
          image = image.resize({ width: Math.round(image.getSize().width * 0.7), quality: 'better' });
          jpeg = image.toJPEG(50);
        }
        const size = image.getSize();
        shots.push({ screen: shots.length, width: size.width, height: size.height, jpeg });
      });
      if (!shots.length) return { shots, problem: CAPTURE_WORDS.failed };
      return { shots, problem: black === shots.length ? CAPTURE_WORDS.black : null };
    } catch (err) {
      this.o.log(`Screenshots couldn’t be taken: ${String(err)}`);
      return { shots: [], problem: CAPTURE_WORDS.failed };
    }
  }
}
