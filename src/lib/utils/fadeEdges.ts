// Round AQ — a scrolling list that fades out near the edge it can still scroll past, instead of being cut off hard.
//
// `use:fadeEdges` on a scroll box keeps two attributes up to date: data-fade-top="true" when there is more above the visible part,
// data-fade-bottom="true" when there is more below. The CSS of the box turns them into a soft fade at that edge (a mask-image that
// reads --fade-top / --fade-bottom, see .tag-chips in routes/+page.svelte), so the fade only shows where it means "scroll here".
// The numbers come from fadeState (pure, tested in Node); the layout can only be checked in a real browser.

/** Pixels of slack: fractional scroll positions (zoom, fractional DPR) must not count as "more to scroll". */
export const FADE_SLACK_PX = 2;

export interface FadeState {
  top: boolean;
  bottom: boolean;
}

/** Is there more content above / below the visible part of a scroll box? */
export function fadeState(scrollTop: number, clientHeight: number, scrollHeight: number, slack: number = FADE_SLACK_PX): FadeState {
  if (!(scrollHeight > clientHeight + slack)) return { top: false, bottom: false };
  return { top: scrollTop > slack, bottom: scrollTop + clientHeight < scrollHeight - slack };
}

/** Svelte action: see the header comment. Never throws; without ResizeObserver / MutationObserver (old WebViews, jsdom) it still
 *  follows scrolling. */
export function fadeEdges(node: HTMLElement): { destroy(): void } {
  const update = () => {
    const s = fadeState(node.scrollTop, node.clientHeight, node.scrollHeight);
    node.dataset.fadeTop = String(s.top);
    node.dataset.fadeBottom = String(s.bottom);
  };
  node.addEventListener("scroll", update, { passive: true });
  let resize: ResizeObserver | null = null;
  let mutate: MutationObserver | null = null;
  try {
    if (typeof ResizeObserver !== "undefined") {
      resize = new ResizeObserver(update);
      resize.observe(node);
    }
    if (typeof MutationObserver !== "undefined") {
      mutate = new MutationObserver(update);
      mutate.observe(node, { childList: true, subtree: true, characterData: true });
    }
  } catch {
    /* the fade then only follows scrolling */
  }
  update();
  const raf = typeof requestAnimationFrame === "function" ? requestAnimationFrame(update) : 0; // once more after the first layout
  return {
    destroy() {
      node.removeEventListener("scroll", update);
      resize?.disconnect();
      mutate?.disconnect();
      if (raf && typeof cancelAnimationFrame === "function") cancelAnimationFrame(raf);
    },
  };
}
