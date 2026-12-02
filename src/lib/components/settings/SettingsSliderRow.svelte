<script lang="ts">
  // Round AP — a settings row with a slider under its label (the quick Settings panel is narrow, so the slider gets the full
  // width of the row instead of sharing the line with the text). Same look as SettingsRow.
  let {
    label,
    valueText = "",
    min,
    max,
    step = 0.1,
    value,
    onInput,
    "aria-label": ariaLabel,
  }: {
    label: string;
    /** Shown at the right of the label ("1.0×"). */
    valueText?: string;
    min: number;
    max: number;
    step?: number;
    value: number;
    onInput: (n: number) => void;
    "aria-label"?: string;
  } = $props();
</script>

<div class="row">
  <div class="head">
    <span class="label">{label}</span>
    {#if valueText}<span class="value">{valueText}</span>{/if}
  </div>
  <input type="range" {min} {max} {step} {value} aria-label={ariaLabel ?? label} oninput={(e) => onInput(Number((e.currentTarget as HTMLInputElement).value))} />
</div>

<style>
  .row {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    width: 100%;
    min-height: 44px;
    padding: var(--space-3) var(--space-3);
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-md);
    color: var(--text-hi);
  }
  .head {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
  }
  .label {
    font-size: 14px;
    font-weight: 500;
  }
  .value {
    font-size: 13px;
    color: var(--text-lo);
  }
  input[type="range"] {
    width: 100%;
    margin: 0;
    accent-color: var(--accent);
  }
</style>
