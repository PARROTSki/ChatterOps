import clsx from 'clsx';
import { ImageOff } from 'lucide-react';
import { useMemo, useState } from 'react';
import { bridge } from '../lib/bridge';

export interface ShotImageProps {
  id: number;
  /** thumb: the small version (lists, cards); full: the real size (the lightbox). */
  size?: 'thumb' | 'full';
  alt: string;
  /** cover fills the box (cropping), contain shows all of it. */
  fit?: 'cover' | 'contain';
  /** Size the box with classes, e.g. "aspect-video w-full". */
  className?: string;
  /** Classes for the picture itself. */
  imgClassName?: string;
}

/**
 * A screenshot, served by the main process with the sign-in token (co-img://…). A soft placeholder until it loads,
 * and words instead of a broken picture when it can't be shown.
 */
export function ShotImage({ id, size = 'thumb', alt, fit = 'cover', className, imgClassName }: ShotImageProps) {
  const src = useMemo(() => bridge().shotUrl(id, size), [id, size]);
  // The picture and its placeholder fill the box, so the box must be positioned: relative unless the caller places it
  // (two position classes on one element don't mix: Tailwind's "relative" would win over "absolute").
  const placed = /(^|\s)(absolute|fixed|sticky)(\s|$)/.test(className ?? '');
  return (
    <div className={clsx(!placed && 'relative', 'overflow-hidden bg-surface-2', className)}>
      {/* A new picture starts its own loading state. */}
      <Picture key={src} src={src} alt={alt} fit={fit} className={imgClassName} />
    </div>
  );
}

function Picture({ src, alt, fit, className }: { src: string; alt: string; fit: 'cover' | 'contain'; className?: string }) {
  const [state, setState] = useState<'loading' | 'ready' | 'failed'>('loading');
  return (
    <>
      {state === 'loading' ? <div aria-hidden className="skeleton absolute inset-0" /> : null}
      {state === 'failed' ? (
        <div className="absolute inset-0 flex flex-col items-center justify-center gap-1.5 text-text-3">
          <ImageOff size={20} aria-hidden />
          <span className="text-xs">Couldn’t load this screenshot</span>
        </div>
      ) : null}
      <img
        src={src}
        alt={alt}
        draggable={false}
        decoding="async"
        loading="lazy"
        onLoad={() => setState('ready')}
        onError={() => setState('failed')}
        className={clsx(
          'absolute inset-0 size-full transition-opacity duration-300',
          fit === 'cover' ? 'object-cover object-top' : 'object-contain',
          state === 'ready' ? 'opacity-100' : 'opacity-0',
          className,
        )}
      />
    </>
  );
}
