<script lang="ts">
  // Round G6 — the three plan cards on the paywall: Free | Gold | Platinum, the highlighted one (Gold) in the middle, larger.
  // One group of radio buttons: tapping a card you can buy selects it; the caller reads `selected` and hears `onselect`.
  // Free and the plan you already have are shown but cannot be chosen.
  import type { PaidPlanId } from "$lib/utils/plan";
  import type { TierCard } from "$lib/utils/pricing";

  interface Props {
    cards: TierCard[];
    selected: PaidPlanId;
    onselect: (id: PaidPlanId) => void;
    disabled?: boolean;
  }
  let { cards, selected, onselect, disabled = false }: Props = $props();
</script>

<div class="picker" role="radiogroup" aria-label="Choose a plan">
  {#each cards as c (c.id)}
    <button
      type="button"
      class="card"
      class:selected={c.choosable && selected === c.id}
      class:hl={c.highlighted}
      class:current={c.current}
      role="radio"
      aria-checked={c.choosable && selected === c.id}
      aria-label={`${c.label}, ${c.price}${c.tag ? `, ${c.tag}` : ""}${c.current ? ", your plan" : ""}`}
      data-plan={c.id}
      disabled={disabled || !c.choosable}
      onclick={() => c.id !== "free" && onselect(c.id)}
    >
      <span class="top">{c.label}</span>
      <span class="body">
        <span class="price">{c.price}</span>
        <span class="sub">{c.sub}</span>
      </span>
      {#if c.tag}<span class="tag" class:tag-hl={c.highlighted}>{c.tag}</span>{/if}
    </button>
  {/each}
</div>

<style>
  .picker {
    display: grid;
    grid-template-columns: 1fr 1.18fr 1fr;
    align-items: end;
    gap: var(--space-2);
    width: 100%;
    margin: var(--space-3) 0 var(--space-1);
  }
  .card {
    position: relative;
    display: flex;
    flex-direction: column;
    align-items: stretch;
    padding: 0;
    overflow: visible;
    cursor: pointer;
    font-family: var(--font-sans);
    text-align: center;
    color: var(--text-hi);
    background: var(--surface);
    border: 1.5px solid var(--hairline);
    border-radius: 14px;
    transition:
      border-color 0.16s ease,
      box-shadow 0.16s ease,
      transform 0.16s ease;
  }
  .card:disabled {
    cursor: default;
  }
  /* shown but not for sale: Free, and the plan the person already has */
  .card:disabled:not(.current) {
    opacity: 0.6;
  }
  .card.current {
    border-color: var(--accent-2);
    opacity: 1;
  }
  .card.current .top {
    color: var(--accent-2);
    background: var(--accent-2-wash);
  }
  .card:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 2px;
  }
  .top {
    padding: 7px 4px;
    font-size: 12px;
    font-weight: 600;
    color: var(--text-lo);
    background: var(--accent-wash);
    border-radius: 12px 12px 0 0;
  }
  .body {
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: 3px;
    padding: 16px 4px 14px;
    min-height: 76px;
  }
  .price {
    font-size: 17px;
    font-weight: 700;
    letter-spacing: -0.01em;
    font-variant-numeric: tabular-nums;
  }
  .sub {
    font-size: 11px;
    line-height: 1.25;
    color: var(--text-lo);
  }
  /* the one in the middle: taller, stronger */
  .card.hl {
    border-color: var(--accent);
    transform: translateY(-4px);
  }
  .card.hl .top {
    color: #fff;
    background: var(--accent);
  }
  .card.hl .body {
    padding-top: 22px;
    padding-bottom: 20px;
    min-height: 92px;
  }
  .card.hl .price {
    font-size: 20px;
  }
  .card.hl.current .top {
    color: var(--accent-2);
    background: var(--accent-2-wash);
  }
  .card.selected {
    border-color: var(--accent);
    box-shadow:
      0 0 0 2px var(--accent-wash),
      0 6px 18px var(--accent-wash);
    background: color-mix(in srgb, var(--accent) 6%, var(--surface));
  }
  .card:not(.selected):not(.hl) .top {
    opacity: 0.85;
  }
  .tag {
    position: absolute;
    left: 50%;
    bottom: -9px;
    transform: translateX(-50%);
    padding: 2px 8px;
    border-radius: 999px;
    font-size: 10.5px;
    font-weight: 700;
    letter-spacing: 0.02em;
    white-space: nowrap;
    color: var(--accent-2);
    background: var(--surface);
    border: 1px solid var(--accent-2);
  }
  .tag-hl {
    color: #1b1405;
    background: var(--accent-2);
    border-color: var(--accent-2);
  }
  @media (prefers-reduced-motion: reduce) {
    .card {
      transition: none;
    }
  }
</style>
