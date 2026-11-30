<script lang="ts">
  // The "Add Page" part of the Pages sheet. Tapping it does not make a page at once: it asks for a name (the next "Page N" is
  // already filled in) and how many to make, then makes them. It lives inside the sheet's content, so it starts closed each time
  // the sheet opens.
  import { tick } from "svelte";
  import { clampCount, defaultPageName, MAX_NEW_PAGES, MAX_PAGE_NAME, newPageNames, previewPageNames } from "$lib/utils/pageNames";

  let { totalPages, onAdd }: { totalPages: number; onAdd: (names: (string | null)[]) => void } = $props();

  let adding = $state(false);
  let name = $state("");
  let count = $state<number | null>(1);
  let nameEl = $state<HTMLInputElement | null>(null);

  const howMany = $derived(clampCount(count));
  const preview = $derived(previewPageNames({ name, count: howMany, totalPages }));

  async function start() {
    name = defaultPageName(totalPages);
    count = 1;
    adding = true;
    await tick();
    nameEl?.focus();
    nameEl?.select(); // typing replaces the offered name
  }

  function create() {
    onAdd(newPageNames({ name, count: howMany, totalPages }));
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      create();
    } else if (e.key === "Escape") {
      adding = false;
    }
  }
</script>

{#if adding}
  <div class="add-form">
    <label class="field">
      <span class="cap">Name</span>
      <input
        bind:this={nameEl}
        class="text"
        aria-label="Page name"
        maxlength={MAX_PAGE_NAME}
        autocomplete="off"
        enterkeyhint="done"
        bind:value={name}
        onkeydown={onKey}
      />
    </label>
    <div class="field">
      <span class="cap">How many</span>
      <div class="stepper">
        <button type="button" class="step" aria-label="Fewer pages" disabled={howMany <= 1} onclick={() => (count = howMany - 1)}>−</button>
        <input
          class="num"
          type="number"
          inputmode="numeric"
          min="1"
          max={MAX_NEW_PAGES}
          aria-label="Number of pages"
          bind:value={count}
          onchange={() => (count = howMany)}
          onkeydown={onKey}
        />
        <button type="button" class="step" aria-label="More pages" disabled={howMany >= MAX_NEW_PAGES} onclick={() => (count = howMany + 1)}>+</button>
      </div>
    </div>
    <p class="preview" aria-label="New page names">{preview.slice(0, 4).join(", ")}{preview.length > 4 ? ` … ${preview[preview.length - 1]}` : ""}</p>
    <div class="actions">
      <button type="button" class="cancel" aria-label="Cancel" onclick={() => (adding = false)}>Cancel</button>
      <button type="button" class="create" aria-label={howMany === 1 ? "Create page" : `Create ${howMany} pages`} onclick={create}>
        {howMany === 1 ? "Add page" : `Add ${howMany} pages`}
      </button>
    </div>
  </div>
{:else}
  <button type="button" class="add-page-btn" aria-label="Add page" onclick={start}>
    <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2"><path d="M12 5v14M5 12h14" /></svg>
    Add Page
  </button>
{/if}

<style>
  .add-form {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3);
    background: var(--surface-raised);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
  }
  .field {
    display: flex;
    flex-direction: column;
    gap: var(--space-1);
  }
  .cap {
    font-size: 12px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-faint);
  }
  .text,
  .num {
    min-height: 44px;
    padding: 0 var(--space-3);
    font: inherit;
    font-size: 16px;
    color: var(--text-hi);
    background: var(--bg);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
  }
  .stepper {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .num {
    width: 72px;
    text-align: center;
  }
  .step {
    width: 44px;
    height: 44px;
    font: inherit;
    font-size: 20px;
    color: var(--accent);
    background: var(--accent-wash);
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .step:disabled {
    opacity: 0.4;
  }
  .preview {
    margin: 0;
    font-size: 13px;
    color: var(--text-faint);
    overflow-wrap: anywhere;
  }
  .actions {
    display: flex;
    justify-content: flex-end;
    gap: var(--space-2);
  }
  .cancel,
  .create {
    min-height: 44px;
    padding: 0 var(--space-4);
    font: inherit;
    font-weight: 600;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .cancel {
    color: var(--text-hi);
    background: transparent;
    border: 1px solid var(--hairline);
  }
  .create {
    color: var(--text-on-accent, #fff);
    background: var(--accent);
    border: none;
  }
  .add-page-btn {
    display: flex;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    width: 100%;
    padding: var(--space-3);
    background: transparent;
    border: 1px dashed var(--hairline);
    border-radius: var(--radius-sm);
    color: var(--accent);
    font: inherit;
    font-size: 14px;
    font-weight: 500;
    cursor: pointer;
  }
  .add-page-btn:hover {
    background: var(--surface-raised);
  }
</style>
