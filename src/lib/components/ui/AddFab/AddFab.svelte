<script lang="ts">
  import { onDestroy } from "svelte";

  // The round "+" that floats at the bottom right of the landing page, so adding something never needs a scroll back to the top.
  // It sits under sheets and dialogs (z-index 30 vs their 40+) and above the list; the page keeps room under the last card for it.
  //
  // Tap feedback: the + turns to an x for TURN_MS and only then does what it was asked to do (open the new entry / the Add menu).
  // A second tap during the turn is ignored, so one tap can never add twice. With "reduce motion" on, nothing waits.
  let { label, onclick }: { label: string; onclick: () => void } = $props();

  const TURN_MS = 180;
  const RESET_MS = 320;

  let turned = $state(false);
  let timers: ReturnType<typeof setTimeout>[] = [];

  function reducedMotion(): boolean {
    try {
      return typeof window !== "undefined" && typeof window.matchMedia === "function" && window.matchMedia("(prefers-reduced-motion: reduce)").matches;
    } catch {
      return false;
    }
  }

  function tap() {
    if (turned) return;
    if (reducedMotion()) {
      onclick();
      return;
    }
    turned = true;
    timers.push(
      setTimeout(() => {
        onclick();
        // Where the tap opens a menu instead of leaving the page (the Folders tab), the + turns back.
        timers.push(setTimeout(() => (turned = false), RESET_MS));
      }, TURN_MS)
    );
  }

  onDestroy(() => {
    for (const t of timers) clearTimeout(t);
  });
</script>

<button type="button" class="fab" class:turned aria-label={label} onclick={tap}>
  <svg viewBox="0 0 24 24" width="26" height="26" fill="none" stroke="currentColor" stroke-width="2.4" stroke-linecap="round" aria-hidden="true">
    <line x1="12" y1="5" x2="12" y2="19" />
    <line x1="5" y1="12" x2="19" y2="12" />
  </svg>
</button>

<style>
  .fab {
    position: fixed;
    right: max(var(--space-4), env(safe-area-inset-right));
    bottom: max(var(--space-5), env(safe-area-inset-bottom));
    z-index: 30;
    width: 56px;
    height: 56px;
    border: none;
    border-radius: 50%;
    display: grid;
    place-items: center;
    background: var(--accent);
    color: var(--bg);
    box-shadow: 0 6px 18px rgba(0, 0, 0, 0.4);
    cursor: pointer;
    touch-action: manipulation;
    -webkit-tap-highlight-color: transparent;
    transition: transform 0.12s ease, background-color 0.15s ease;
  }
  .fab svg {
    transition: transform 0.18s ease;
  }
  .fab.turned svg {
    transform: rotate(135deg);
  }
  .fab:active {
    transform: scale(0.94);
  }
  .fab:focus-visible {
    outline: 2px solid var(--text-hi);
    outline-offset: 3px;
  }
  @media (hover: hover) {
    .fab:hover {
      background: var(--accent-dim);
      color: var(--text-hi);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .fab,
    .fab svg {
      transition: none;
    }
  }
</style>
