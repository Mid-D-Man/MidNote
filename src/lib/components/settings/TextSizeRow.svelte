<script lang="ts">
  // Round AP — Settings -> "Text size": how big the note text starts out (the base size the editor and Reading view use; a
  // word or a selection with its own size from the toolbar keeps it). It steps through the sizes the app already has. The stored
  // value is settings.svelte.ts's fontSize, which syncs with the other settings. State is written from handlers only.
  import SettingsRow from "./SettingsRow.svelte";
  import { FONT_SIZES, fontSize, setFontSize } from "$lib/stores/settings.svelte";
  import { stepSize } from "$lib/utils/textSize";
  import { breadcrumb } from "$lib/debug/log.svelte";

  const atMin = $derived(fontSize.value <= FONT_SIZES[0]);
  const atMax = $derived(fontSize.value >= FONT_SIZES[FONT_SIZES.length - 1]);

  function step(dir: 1 | -1) {
    const next = stepSize(FONT_SIZES, fontSize.value, dir);
    breadcrumb(`settings: text size -> ${next}`);
    setFontSize(next);
  }
</script>

<SettingsRow label="Text size" desc="How big note text starts out.">
  <div class="stepper">
    <button type="button" class="step" aria-label="Smaller text" disabled={atMin} onclick={() => step(-1)}>−</button>
    <span class="size" aria-live="polite">{fontSize.value}</span>
    <button type="button" class="step" aria-label="Larger text" disabled={atMax} onclick={() => step(1)}>+</button>
  </div>
</SettingsRow>

<style>
  .stepper {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    flex-shrink: 0;
  }
  .step {
    width: 36px;
    height: 36px;
    border-radius: 50%;
    border: 1px solid var(--hairline);
    background: var(--surface-raised, var(--surface));
    color: var(--text-hi);
    font-size: 20px;
    line-height: 1;
    cursor: pointer;
    touch-action: manipulation;
  }
  .step:disabled {
    opacity: 0.35;
    cursor: default;
  }
  .size {
    min-width: 24px;
    text-align: center;
    font-size: 14px;
    font-weight: 600;
    color: var(--text-hi);
  }
</style>
