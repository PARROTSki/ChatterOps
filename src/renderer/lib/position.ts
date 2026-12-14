/*
  Where to put something that floats next to an element (menus, tooltips): on the side asked for, flipped to the other
  side when it doesn't fit, and always kept inside the window.
*/
export type Side = 'top' | 'bottom' | 'left' | 'right';
export type Align = 'start' | 'center' | 'end';

export interface Placement {
  top: number;
  left: number;
  side: Side;
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(Math.max(value, min), Math.max(min, max));
}

export function place(
  anchor: DOMRect,
  size: { width: number; height: number },
  side: Side = 'bottom',
  align: Align = 'start',
  gap = 6,
  margin = 8,
): Placement {
  const vw = window.innerWidth;
  const vh = window.innerHeight;
  let s = side;
  if (s === 'bottom' && anchor.bottom + gap + size.height > vh - margin && anchor.top - gap - size.height >= margin) s = 'top';
  else if (s === 'top' && anchor.top - gap - size.height < margin && anchor.bottom + gap + size.height <= vh - margin) s = 'bottom';
  else if (s === 'right' && anchor.right + gap + size.width > vw - margin && anchor.left - gap - size.width >= margin) s = 'left';
  else if (s === 'left' && anchor.left - gap - size.width < margin && anchor.right + gap + size.width <= vw - margin) s = 'right';

  let top: number;
  let left: number;
  if (s === 'bottom' || s === 'top') {
    top = s === 'bottom' ? anchor.bottom + gap : anchor.top - gap - size.height;
    left =
      align === 'start' ? anchor.left : align === 'end' ? anchor.right - size.width : anchor.left + anchor.width / 2 - size.width / 2;
  } else {
    left = s === 'right' ? anchor.right + gap : anchor.left - gap - size.width;
    top =
      align === 'start' ? anchor.top : align === 'end' ? anchor.bottom - size.height : anchor.top + anchor.height / 2 - size.height / 2;
  }
  return {
    top: clamp(top, margin, vh - margin - size.height),
    left: clamp(left, margin, vw - margin - size.width),
    side: s,
  };
}
