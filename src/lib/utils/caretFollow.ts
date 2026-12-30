// Keeps the caret above the bar that floats over the bottom of the note editor, scrolling smoothly.
// ProseMirror's own scroll-into-view only knows the scroll box, not the bar drawn over it (nor, on this WebView,
// reliably the keyboard), so typed lines slid underneath. Everything here is measured from what is really on screen.
import type { EditorView } from "@tiptap/pm/view";

/** How far to scroll so the caret sits inside [top, bottom] with `margin` to spare; 0 when it already does. */
export function caretScrollDelta(caretTop: number, caretBottom: number, top: number, bottom: number, margin: number): number {
  const m = bottom - top < 2 * margin + (caretBottom - caretTop) ? 0 : margin; // no room for a margin: just stay inside
  if (caretBottom > bottom - m) return caretBottom - (bottom - m);
  if (caretTop < top + m) return caretTop - (top + m);
  return 0;
}

// A lerp of our own, not behavior: "smooth": every keystroke restarts the browser's smooth scroll from where it is, so
// while typing it barely moved (seen in Chromium: scrollTop stayed put for seconds). Here a keystroke only moves the target.
const gliding = new WeakMap<HTMLElement, { target: number }>();

export function glideTo(el: HTMLElement, target: number): void {
  const running = gliding.get(el);
  if (running) {
    running.target = target;
    return;
  }
  const run = { target };
  gliding.set(el, run);
  const stop = () => gliding.get(el) === run && gliding.delete(el);
  el.addEventListener("touchstart", stop, { once: true, passive: true }); // a finger on the page wins
  const step = () => {
    if (gliding.get(el) !== run) return;
    const from = el.scrollTop;
    const left = Math.min(run.target, el.scrollHeight - el.clientHeight) - from;
    if (Math.abs(left) < 1) {
      el.scrollTop = from + left;
      return void stop();
    }
    el.scrollTop = from + (Math.abs(left * 0.3) < 1 ? Math.sign(left) : left * 0.3);
    if (el.scrollTop === from) return void stop(); // at an end
    requestAnimationFrame(step);
  };
  requestAnimationFrame(step);
}

/** Scrolls the editor's scroll area to show the caret. False = could not tell; let ProseMirror do its default. */
export function followCaret(view: EditorView): boolean {
  const scroller = view.dom.closest<HTMLElement>(".scroll-area");
  if (!scroller) return false;
  try {
    const box = scroller.getBoundingClientRect();
    // the formatting toolbar, find bar or select bar, whichever is up
    const bar = document.querySelector<HTMLElement>("[data-editor-bar]");
    const barTop = bar ? bar.getBoundingClientRect().top : box.bottom;
    const caret = view.coordsAtPos(view.state.selection.head);
    const delta = caretScrollDelta(caret.top, caret.bottom, box.top, Math.min(box.bottom, barTop), caret.bottom - caret.top);
    if (!delta) return true;
    // a long jump (find, paste of pages) goes straight there; typing glides
    if (Math.abs(delta) > 600) scroller.scrollTop += delta;
    else glideTo(scroller, scroller.scrollTop + delta);
    return true;
  } catch {
    return false;
  }
}
