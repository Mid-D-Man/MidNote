<script lang="ts">
  import { onMount } from "svelte";
  import { appDictionary, queryFromSelection, type DictEntry, type LookupResult } from "$lib/utils/dictionary";

  let { selectedText = "" }: { selectedText?: string } = $props();

  /** Meanings of one kind of word shown before "Show more". */
  const FIRST = 5;

  let input = $state("");
  let result = $state<LookupResult | null>(null);
  let busy = $state(false);
  let failed = $state(false);
  // the words looked up before this one, so "Back" can return (tapping a synonym is a step forward)
  let trail = $state<string[]>([]);
  let current = $state("");
  let expanded = $state<Record<string, boolean>>({});
  let seq = 0;

  async function lookup(word: string) {
    const mine = ++seq;
    busy = true;
    failed = false;
    try {
      const r = await appDictionary().lookup(word);
      if (mine !== seq) return; // a newer look-up has been asked for since
      result = r;
      expanded = {};
    } catch {
      if (mine !== seq) return;
      result = null;
      failed = true;
    } finally {
      if (mine === seq) busy = false;
    }
  }

  function submit() {
    const w = input.trim();
    if (w === "") return;
    if (current !== "") trail = [...trail, current];
    current = w;
    void lookup(w);
  }

  /** A word tapped in the result (a synonym, an opposite, a suggestion): look it up and remember where we came from. */
  function go(word: string) {
    input = word;
    submit();
  }

  function back() {
    const prev = trail[trail.length - 1];
    if (prev === undefined) return;
    trail = trail.slice(0, -1);
    input = prev;
    current = prev;
    void lookup(prev);
  }

  function onKey(e: KeyboardEvent) {
    if (e.key === "Enter") {
      e.preventDefault();
      submit();
    }
  }

  onMount(() => {
    const q = queryFromSelection(selectedText);
    if (q !== "") {
      input = q;
      current = q;
      void lookup(q);
    }
  });

  const entry = $derived<DictEntry | null>(result?.kind === "found" ? result.entry : null);
</script>

<div class="dict">
  <div class="bar">
    <input
      type="search"
      class="word"
      aria-label="Word to look up"
      placeholder="Look up a word"
      enterkeyhint="search"
      autocapitalize="none"
      autocomplete="off"
      spellcheck="false"
      bind:value={input}
      onkeydown={onKey}
    />
    <button type="button" class="go" aria-label="Look up" onclick={submit} disabled={input.trim() === ""}>Look up</button>
  </div>

  {#if trail.length > 0}
    <button type="button" class="back" aria-label="Back to {trail[trail.length - 1]}" onclick={back}>
      <svg viewBox="0 0 24 24" width="16" height="16" fill="none" stroke="currentColor" stroke-width="2" aria-hidden="true"><polyline points="15 6 9 12 15 18" /></svg>
      {trail[trail.length - 1]}
    </button>
  {/if}

  <div class="out" aria-live="polite">
    {#if busy && !result}
      <p class="note">Looking up…</p>
    {:else if failed}
      <p class="note" role="alert">Couldn't read the dictionary.</p>
    {:else if result?.kind === "none"}
      <p class="note" aria-label="No entry">No entry for “{result.query}”.</p>
      {#if result.suggestions.length > 0}
        <p class="cap">Did you mean</p>
        <div class="chips">
          {#each result.suggestions as w (w)}
            <button type="button" class="chip" aria-label="Look up {w}" onclick={() => go(w)}>{w}</button>
          {/each}
        </div>
      {/if}
    {:else if entry}
      <h3 class="head" aria-label="Entry">{entry.word}</h3>
      {#if entry.word !== entry.query}
        <p class="note">Showing “{entry.word}” for “{entry.query}”.</p>
      {/if}
      {#if entry.also.length > 0}
        <p class="cap">Also a form of</p>
        <div class="chips">
          {#each entry.also as w (w)}
            <button type="button" class="chip" aria-label="Look up {w}" onclick={() => go(w)}>{w}</button>
          {/each}
        </div>
      {/if}
      {#each entry.groups as g (g.pos)}
        <section class="pos" aria-label={g.label}>
          <h4>{g.label}</h4>
          <ol>
            {#each expanded[g.pos] ? g.senses : g.senses.slice(0, FIRST) as s, i (i)}
              <li class="sense">
                <p class="def">{s.definition}</p>
                {#if s.synonyms.length > 0}
                  <p class="cap">Synonyms</p>
                  <div class="chips">
                    {#each s.synonyms as w (w)}
                      <button type="button" class="chip" aria-label="Look up {w}" onclick={() => go(w)}>{w}</button>
                    {/each}
                  </div>
                {/if}
                {#if s.antonyms.length > 0}
                  <p class="cap">Antonyms</p>
                  <div class="chips">
                    {#each s.antonyms as w (w)}
                      <button type="button" class="chip" aria-label="Look up {w}" onclick={() => go(w)}>{w}</button>
                    {/each}
                  </div>
                {/if}
              </li>
            {/each}
          </ol>
          {#if !expanded[g.pos] && g.senses.length > FIRST}
            <button type="button" class="more" aria-label="Show more {g.label} meanings" onclick={() => (expanded = { ...expanded, [g.pos]: true })}>
              Show {g.senses.length - FIRST} more
            </button>
          {/if}
        </section>
      {/each}
    {/if}
  </div>

  <p class="credit">WordNet 3.0 © Princeton University</p>
</div>

<style>
  .dict {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    padding: var(--space-3) var(--space-4) var(--space-5);
  }
  .bar {
    display: flex;
    gap: var(--space-2);
  }
  .word {
    flex: 1;
    min-width: 0;
    min-height: 44px;
    padding: 0 var(--space-3);
    font: inherit;
    font-size: 16px;
    color: var(--text-hi);
    background: var(--surface-raised);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
  }
  .go {
    min-height: 44px;
    padding: 0 var(--space-4);
    font: inherit;
    font-weight: 600;
    color: var(--text-on-accent, #fff);
    background: var(--accent);
    border: none;
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .go:disabled {
    opacity: 0.5;
  }
  .back {
    align-self: flex-start;
    display: inline-flex;
    align-items: center;
    gap: var(--space-1);
    min-height: 36px;
    padding: 0 var(--space-2);
    font: inherit;
    color: var(--accent);
    background: transparent;
    border: none;
    cursor: pointer;
  }
  .out {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .head {
    margin: 0;
    font-size: 22px;
    color: var(--text-hi);
    overflow-wrap: anywhere;
  }
  .note {
    margin: 0;
    color: var(--text-faint);
    font-size: 14px;
  }
  .cap {
    margin: var(--space-2) 0 0;
    font-size: 12px;
    letter-spacing: 0.04em;
    text-transform: uppercase;
    color: var(--text-faint);
  }
  .pos h4 {
    margin: var(--space-3) 0 var(--space-1);
    font-size: 13px;
    font-style: italic;
    color: var(--accent);
  }
  ol {
    margin: 0;
    padding-left: var(--space-5);
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .sense::marker {
    color: var(--text-faint);
  }
  .def {
    margin: 0;
    color: var(--text-hi);
    line-height: 1.45;
  }
  .chips {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    margin-top: var(--space-1);
  }
  .chip {
    min-height: 36px;
    padding: 0 var(--space-3);
    font: inherit;
    font-size: 14px;
    color: var(--accent);
    background: var(--accent-wash);
    border: none;
    border-radius: 999px;
    cursor: pointer;
    overflow-wrap: anywhere;
  }
  .more {
    margin-top: var(--space-2);
    min-height: 36px;
    padding: 0 var(--space-3);
    font: inherit;
    color: var(--accent);
    background: transparent;
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
    cursor: pointer;
  }
  .credit {
    margin: var(--space-2) 0 0;
    font-size: 11px;
    color: var(--text-faint);
  }
</style>
