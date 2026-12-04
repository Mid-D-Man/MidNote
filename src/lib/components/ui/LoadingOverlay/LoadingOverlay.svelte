<script lang="ts">
  // App-center busy overlay — see globalBusy.svelte.ts's header comment
  // for what drives it and why. Mounted once in +layout.svelte
  // (alongside Toast/LockPrompt/DebugPanel), not per-page, so it's
  // correct regardless of which screen a lock/unlock/re-lock happens
  // from.
  //
  // Round G1: when something reports progress (Restore from cloud) the panel also
  // shows a bar and "done / total". It covers the whole screen, so nothing under
  // it can be tapped while the work runs.
  import { globalBusy } from "$lib/stores/globalBusy.svelte";
  import Spinner from "$lib/components/ui/Spinner/Spinner.svelte";

  const progress = $derived(globalBusy.progress);
  // A bar with a known end fills as the count grows; without one it slides back and forth.
  const known = $derived(progress !== null && progress.total !== null && progress.total > 0);
  const percent = $derived(known && progress && progress.total ? Math.min(100, Math.round((progress.done / progress.total) * 100)) : 0);
</script>

{#if globalBusy.active}
  <div class="overlay" role="status" aria-live="polite" aria-busy="true">
    <div class="panel" class:wide={progress !== null}>
      <Spinner class="overlay-spinner" />
      <span class="label">{globalBusy.label}</span>
      {#if progress !== null}
        <div
          class="bar"
          class:indeterminate={!known}
          role="progressbar"
          aria-label={globalBusy.label}
          aria-valuemin="0"
          aria-valuemax={known && progress.total ? progress.total : undefined}
          aria-valuenow={known ? progress.done : undefined}
        >
          <div class="fill" style:width={known ? `${percent}%` : undefined}></div>
        </div>
        <span class="count">
          {#if known && progress.total}
            {progress.done} / {progress.total} items · {percent}%
          {:else if progress.done > 0}
            {progress.done} items so far
          {:else}
            Getting ready…
          {/if}
        </span>
      {/if}
    </div>
  </div>
{/if}

<style>
  .overlay {
    position: fixed;
    inset: 0;
    z-index: 9999;
    display: flex;
    align-items: center;
    justify-content: center;
    background: rgba(4, 6, 16, 0.45);
  }
  .panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-5);
    background: var(--surface-raised);
    border-radius: var(--radius-md);
    box-shadow: 0 8px 32px rgba(0, 0, 0, 0.35);
    color: var(--text-hi);
    font-size: 14px;
    font-weight: 500;
    min-width: 160px;
    max-width: calc(100vw - 48px);
  }
  .panel.wide {
    min-width: min(300px, calc(100vw - 48px));
  }
  .label {
    text-align: center;
  }
  .bar {
    position: relative;
    align-self: stretch;
    height: 8px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--hairline);
  }
  .fill {
    position: relative;
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    overflow: hidden;
    /* the count moves in steps; the bar glides between them */
    transition: width 0.25s ease-out;
  }
  /* a light sweep across the filled part, so the bar looks alive even when the count pauses between pages */
  .fill::after {
    content: "";
    position: absolute;
    inset: 0;
    background: linear-gradient(90deg, rgba(255, 255, 255, 0) 0%, rgba(255, 255, 255, 0.35) 50%, rgba(255, 255, 255, 0) 100%);
    transform: translateX(-100%);
    animation: sweep 1.2s ease-in-out infinite;
  }
  /* no known end: a short piece slides back and forth */
  .bar.indeterminate .fill {
    position: absolute;
    left: 0;
    width: 35%;
    transition: none;
    animation: slide 1.1s ease-in-out infinite alternate;
  }
  .bar.indeterminate .fill::after {
    display: none;
  }
  .count {
    font-size: 12px;
    font-weight: 500;
    color: var(--text-lo);
    font-variant-numeric: tabular-nums;
  }
  @keyframes sweep {
    to {
      transform: translateX(100%);
    }
  }
  @keyframes slide {
    from {
      transform: translateX(0);
    }
    to {
      transform: translateX(185%);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .fill::after {
      animation: none;
      display: none;
    }
    .bar.indeterminate .fill {
      animation: none;
      width: 100%;
      opacity: 0.6;
    }
  }
  /* Same override reasoning as note/[id]/+page.svelte's .unlock-spinner
     — Spinner.svelte's default two-tone (--hairline/--accent) reads
     poorly on this dark scrim; plain opacity, not color-mix(), for the
     same Android WebView compatibility reason as everywhere else this
     app avoids it. */
  :global(.overlay-spinner) {
    width: 32px !important;
    height: 32px !important;
  }
  :global(.overlay-spinner circle) {
    stroke: var(--text-hi);
    opacity: 0.3;
  }
  :global(.overlay-spinner path) {
    stroke: var(--accent);
  }
</style>
