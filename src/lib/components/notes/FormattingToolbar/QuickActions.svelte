<script lang="ts">
  // What the toolbar's pinned button opens: caret arrows, line alignment, tables.
  import { onDestroy } from "svelte";
  import type { Editor } from "@tiptap/core";
  import { caretAfterArrow, type Align } from "$lib/utils/noteCommands";
  import { breadcrumb } from "$lib/debug/log.svelte";

  let { editor, tick = 0, onClose }: { editor: Editor | null; tick?: number; onClose: () => void } = $props();

  const align = $derived.by(() => {
    tick;
    return (editor?.getAttributes("paragraph").textAlign as Align | null) ?? "left";
  });
  const inTable = $derived.by(() => {
    tick;
    return editor?.isActive("table") ?? false;
  });

  // Press and hold an arrow to keep moving, as a keyboard's arrow key does.
  let repeat: ReturnType<typeof setTimeout> | undefined;
  function stop() {
    clearTimeout(repeat);
  }
  function arrow(dir: -1 | 1) {
    if (!editor || editor.isDestroyed) return;
    editor.view.dispatch(editor.state.tr.setSelection(caretAfterArrow(editor.state, dir)).scrollIntoView());
    editor.view.focus();
  }
  function hold(dir: -1 | 1) {
    stop();
    arrow(dir);
    const again = (wait: number) => {
      repeat = setTimeout(() => {
        arrow(dir);
        again(60);
      }, wait);
    };
    again(400);
  }
  onDestroy(stop);

  function setAlign(value: Align) {
    breadcrumb(`toolbar: align ${value}`);
    editor?.chain().focus().updateAttributes("paragraph", { textAlign: value === "left" ? null : value }).run();
  }
  function table(name: string, run: () => void) {
    breadcrumb(`toolbar: ${name}`);
    if (editor) run();
  }

  const ALIGNS: { value: Align; label: string; lines: [number, number][] }[] = [
    { value: "left", label: "Align left", lines: [[3, 21], [3, 14], [3, 21], [3, 14]] },
    { value: "center", label: "Align centre", lines: [[3, 21], [7, 17], [3, 21], [7, 17]] },
    { value: "right", label: "Align right", lines: [[3, 21], [10, 21], [3, 21], [10, 21]] },
    { value: "justify", label: "Justify", lines: [[3, 21], [3, 21], [3, 21], [3, 21]] },
  ];
</script>

<!-- pointerdown is cancelled so the note keeps focus and the keyboard stays up -->
<div class="quick" role="group" aria-label="More actions" onpointerdown={(e) => e.preventDefault()}>
  <div class="line">
    <span class="name">Cursor</span>
    <button type="button" aria-label="Move cursor left" onpointerdown={() => hold(-1)} onpointerup={stop} onpointerleave={stop} onpointercancel={stop} onclick={(e) => e.detail === 0 && arrow(-1)} oncontextmenu={(e) => e.preventDefault()}>←</button>
    <button type="button" aria-label="Move cursor right" onpointerdown={() => hold(1)} onpointerup={stop} onpointerleave={stop} onpointercancel={stop} onclick={(e) => e.detail === 0 && arrow(1)} oncontextmenu={(e) => e.preventDefault()}>→</button>
  </div>
  <div class="line">
    <span class="name">Align</span>
    {#each ALIGNS as a (a.value)}
      <button type="button" class:active={align === a.value} aria-label={a.label} aria-pressed={align === a.value} onclick={() => setAlign(a.value)}>
        <svg viewBox="0 0 24 24" width="16" height="16" stroke="currentColor" stroke-width="2">
          {#each a.lines as [x1, x2], i}<line {x1} {x2} y1={5 + i * 4.7} y2={5 + i * 4.7} />{/each}
        </svg>
      </button>
    {/each}
  </div>
  <div class="line wrap">
    <span class="name">Table</span>
    {#if inTable}
      <button type="button" class="word" onclick={() => table("add row", () => editor?.chain().focus().addRowAfter().run())}>+ Row</button>
      <button type="button" class="word" onclick={() => table("add column", () => editor?.chain().focus().addColumnAfter().run())}>+ Column</button>
      <button type="button" class="word" onclick={() => table("delete row", () => editor?.chain().focus().deleteRow().run())}>− Row</button>
      <button type="button" class="word" onclick={() => table("delete column", () => editor?.chain().focus().deleteColumn().run())}>− Column</button>
      <button type="button" class="word" onclick={() => table("delete table", () => editor?.chain().focus().deleteTable().run())}>Delete table</button>
    {:else}
      <button type="button" class="word" onclick={() => { table("insert table", () => editor?.chain().focus().insertTable({ rows: 3, cols: 3, withHeaderRow: false }).run()); onClose(); }}>Insert 3 × 3</button>
    {/if}
  </div>
</div>

<style>
  .quick {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
    touch-action: none;
    user-select: none;
  }
  .line {
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .wrap {
    flex-wrap: wrap;
  }
  .name {
    width: 52px;
    flex-shrink: 0;
    font-size: 12px;
    color: var(--text-lo);
  }
  button {
    min-width: 44px;
    height: 40px;
    display: flex;
    align-items: center;
    justify-content: center;
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
    color: var(--text-hi);
    cursor: pointer;
    font-size: 16px;
  }
  .word {
    padding: 0 var(--space-2);
    font-size: 13px;
  }
  .active {
    background: var(--accent);
    border-color: var(--accent);
    color: var(--bg);
  }
</style>
