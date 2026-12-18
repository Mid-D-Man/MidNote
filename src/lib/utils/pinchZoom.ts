// Svelte actions for the two-finger pinch in Reading view. The browser's own page zoom is not used.
//   pinchOnCode  both fingers started on a code block -> the code size (utils/codeZoom.ts)
//   pinchOnText  neither finger started on a code block -> the text size (utils/textZoom.ts)
// A pinch with one finger on code and one off it does nothing, and neither does scrolling with one finger. The size is shown live
// (onZoom) and remembered once, when the fingers lift (onEnd), not on every move.
import { pinchZoom } from "$lib/utils/codeZoom";
import { pinchTextZoom } from "$lib/utils/textZoom";

export interface PinchOptions {
  /** The size right now. */
  get: () => number;
  /** A new size while the fingers are moving. */
  onZoom: (zoom: number) => void;
  /** The fingers lifted after a pinch. */
  onEnd: () => void;
}

interface Point {
  clientX: number;
  clientY: number;
  target: EventTarget | null;
}

function onCode(p: Point): boolean {
  const el = p.target as { closest?: (selector: string) => unknown } | null;
  return !!el && typeof el.closest === "function" && el.closest(".code-block") !== null;
}

function distance(a: Point, b: Point): number {
  return Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
}

function pinchAction(node: HTMLElement, options: PinchOptions, accepts: (a: Point, b: Point) => boolean, scale: (startZoom: number, startDistance: number, distance: number) => number) {
  let opts = options;
  let start: { distance: number; zoom: number } | null = null;

  function onStart(e: TouchEvent) {
    if (e.touches.length === 2 && accepts(e.touches[0], e.touches[1])) {
      start = { distance: distance(e.touches[0], e.touches[1]), zoom: opts.get() };
    } else if (e.touches.length > 2) {
      start = null;
    }
  }
  function onMove(e: TouchEvent) {
    if (!start || e.touches.length !== 2) return;
    if (e.cancelable) e.preventDefault(); // this is a zoom, not a scroll
    opts.onZoom(scale(start.zoom, start.distance, distance(e.touches[0], e.touches[1])));
  }
  function onEnd(e: TouchEvent) {
    if (start && e.touches.length < 2) {
      start = null;
      opts.onEnd();
    }
  }

  node.addEventListener("touchstart", onStart, { passive: true });
  node.addEventListener("touchmove", onMove, { passive: false });
  node.addEventListener("touchend", onEnd, { passive: true });
  node.addEventListener("touchcancel", onEnd, { passive: true });
  return {
    update(next: PinchOptions) {
      opts = next;
    },
    destroy() {
      node.removeEventListener("touchstart", onStart);
      node.removeEventListener("touchmove", onMove);
      node.removeEventListener("touchend", onEnd);
      node.removeEventListener("touchcancel", onEnd);
    },
  };
}

export function pinchOnCode(node: HTMLElement, options: PinchOptions) {
  return pinchAction(node, options, (a, b) => onCode(a) && onCode(b), pinchZoom);
}

export function pinchOnText(node: HTMLElement, options: PinchOptions) {
  return pinchAction(node, options, (a, b) => !onCode(a) && !onCode(b), pinchTextZoom);
}
