/*
  Things that open over the page (modals, drawers, the lightbox, menus) form a stack. Escape closes only the top one,
  and keyboard shortcuts (the lightbox's arrows) work only on the top one. Focus is kept inside modal layers.
*/
import { useEffect, useRef, type KeyboardEvent as ReactKeyboardEvent, type RefObject } from 'react';

interface Layer {
  onEscape: () => void;
}

const stack: Layer[] = [];
let listening = false;

function onKeyDown(event: KeyboardEvent) {
  if (event.key !== 'Escape' || event.defaultPrevented) return;
  const top = stack[stack.length - 1];
  if (!top) return;
  event.preventDefault();
  event.stopPropagation();
  top.onEscape();
}

/**
 * Puts a layer on the stack while `active`. Returns isTop(): whether it's the top layer right now.
 * The callback can change between renders without re-registering.
 */
export function useLayer(active: boolean, onEscape: () => void): () => boolean {
  const latest = useRef(onEscape);
  latest.current = onEscape;
  const layerRef = useRef<Layer | null>(null);

  useEffect(() => {
    if (!active) return;
    if (!listening) {
      window.addEventListener('keydown', onKeyDown, true);
      listening = true;
    }
    const layer: Layer = { onEscape: () => latest.current() };
    layerRef.current = layer;
    stack.push(layer);
    return () => {
      const index = stack.indexOf(layer);
      if (index >= 0) stack.splice(index, 1);
      layerRef.current = null;
    };
  }, [active]);

  return () => layerRef.current !== null && stack[stack.length - 1] === layerRef.current;
}

const FOCUSABLE =
  'a[href], button:not([disabled]), input:not([disabled]):not([type="hidden"]), select:not([disabled]), textarea:not([disabled]), [tabindex]:not([tabindex="-1"])';

export function focusables(root: HTMLElement | null): HTMLElement[] {
  if (!root) return [];
  return [...root.querySelectorAll<HTMLElement>(FOCUSABLE)].filter((el) => el.offsetParent !== null || el === document.activeElement);
}

/** Keeps Tab and Shift+Tab inside `root`. Call from the layer's keydown handler. */
export function trapTab(event: KeyboardEvent | ReactKeyboardEvent, root: HTMLElement | null): void {
  if (event.key !== 'Tab' || !root) return;
  const items = focusables(root);
  if (!items.length) {
    event.preventDefault();
    root.focus();
    return;
  }
  const first = items[0];
  const last = items[items.length - 1];
  const active = document.activeElement;
  if (event.shiftKey && (active === first || !root.contains(active))) {
    event.preventDefault();
    last.focus();
  } else if (!event.shiftKey && (active === last || !root.contains(active))) {
    event.preventDefault();
    first.focus();
  }
}

/**
 * Moves focus into a dialog when it opens and back where it was when it closes. Runs once per opening, never on
 * re-renders, so typing in a field is never interrupted.
 */
export function useFocusOnOpen(root: RefObject<HTMLElement | null>, initial?: RefObject<HTMLElement | null>): void {
  useEffect(() => {
    const previous = document.activeElement as HTMLElement | null;
    // The element asked for, else one marked data-autofocus, else the first field or button, else the dialog itself.
    const target =
      initial?.current ?? root.current?.querySelector<HTMLElement>('[data-autofocus]') ?? focusables(root.current)[0] ?? root.current;
    // After paint, so the element is in place (and an autoFocus inside wins if it already took focus).
    const frame = requestAnimationFrame(() => {
      if (root.current && root.current.contains(document.activeElement)) return;
      target?.focus({ preventScroll: true });
    });
    return () => {
      cancelAnimationFrame(frame);
      if (previous && document.contains(previous)) previous.focus({ preventScroll: true });
    };
    // Only when it opens.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);
}
