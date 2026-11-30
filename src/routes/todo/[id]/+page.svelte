<script lang="ts">
  import { page } from "$app/stores";
  import { parentFromUrl } from "$lib/stores/folders.svelte";
  import { goto, onNavigate } from "$app/navigation";
  import { onMount, onDestroy, untrack } from "svelte";
  import TodoHeader from "$lib/components/todos/TodoHeader/TodoHeader.svelte";
  import TodoCategoryTabs from "$lib/components/todos/TodoCategoryTabs/TodoCategoryTabs.svelte";
  import TodoStepsSection from "$lib/components/todos/TodoStepsSection/TodoStepsSection.svelte";
  import TodoAnnotationsSidebar from "$lib/components/todos/TodoAnnotationsSidebar/TodoAnnotationsSidebar.svelte";
  import { saveEntry } from "$lib/stores/entries.svelte";
  import { changedSince, snapshotOf } from "$lib/utils/entryChanged";
  import { AUTOSAVE_MS, autosaveDue } from "$lib/utils/autosave";
  import { autoSaveEnabled } from "$lib/stores/settings.svelte";
  import { todoTags, sync as syncTags } from "$lib/stores/tags.svelte";
  import { createTodo, getEntry, generateId } from "$lib/storage";
  import { breadcrumb } from "$lib/debug/log.svelte";
  import { unlockForSession, relockSilently } from "$lib/utils/lockFlow";
  import { renameCategory } from "$lib/utils/todoCategories";
  import { removeWhere, reinsert, removeCategoryFrom, restoreCategory, nextCategoryAfterRemoval, moveWithinCategory, moveToCategory, setStepDone, categoryProgress, countDone } from "$lib/utils/todoEdits";
  import { pushToast, dismissToast } from "$lib/stores/toast.svelte";
  import { resolveTheme, hexToRgba, getImageTextColorVars } from "$lib/utils/themePalette";
  import { customThemes } from "$lib/stores/customThemes.svelte";
  import Spinner from "$lib/components/ui/Spinner/Spinner.svelte";
  import type { LockKeyMode, Todo } from "$lib/types/entry";

  const id = $derived($page.params.id);

  let todo = $state<Todo>(createTodo());
  let currentCategory = $state("Steps");
  let notesOpen = $state(false);
  let loadError = $state<string | null>(null);

  onMount(() => {
    breadcrumb(`todo page mounted, id=${id}`);
    syncTags();
    load();
    const autosaveTimer = setInterval(autosaveTick, AUTOSAVE_MS);
    return () => clearInterval(autosaveTimer);
  });

  // SECURITY FIX — same issue and same fix as note/[id]/+page.svelte's
  // identical relockCreds/onNavigate pair; see that file's comment for
  // the full reasoning. Short version: opening a locked todo used to
  // call the PERMANENT unlock (same one the kebab menu's "Unlock" uses)
  // just to view it, and nothing ever put the lock back. handleUnlock
  // below now uses the session-scoped unlockForSession() instead, and
  // this hook silently re-locks with the same password/mode the moment
  // the user navigates away.
  let relockCreds = $state<{ entry: Todo; password: string; mode: LockKeyMode } | null>(null);

  onNavigate(async () => {
    const creds = relockCreds;
    if (!creds) return;
    relockCreds = null;
    if (!getEntry(creds.entry.id)) return; // deleted from inside the editor — nothing to relock
    await relockSilently(creds.entry, creds.password, creds.mode);
  });

  $effect(() => {
    breadcrumb(`todo page effect: id=${id}`);
    load();
  });

  function load() {
    try {
      loadError = null;
      if (!id || id === "new") {
        // Round 47: opened from inside a folder (?folder=...): file the new entry there. Untracked on
        // purpose - this effect must not re-run (and reset the editor) every time an entry changes.
        todo = createTodo(untrack(() => parentFromUrl($page.url)));
        openedSnapshot = null;
        // untrack is load-bearing here, not cosmetic — this is the exact
        // bug that caused the hang. load() runs inside the $effect below,
        // which also WRITES `todo` (the reassignment above). Reading
        // todo.categories right after, untracked, makes `todo` a
        // dependency of that same effect — an effect that both reads and
        // writes what it depends on re-triggers itself forever in
        // Svelte 5. Reproduced this exact shape against the real Svelte
        // runtime: unfixed throws effect_update_depth_exceeded within
        // milliseconds, fixed settles after one run.
        currentCategory = untrack(() => todo.categories[0]) ?? "Steps";
        breadcrumb("todo: created new");
        return;
      }
      const existing = getEntry(id);
      if (existing && existing.type === "todo") {
        todo = existing;
        openedSnapshot = snapshotOf(existing);
        savedSnapshot = openedSnapshot;
        currentCategory = untrack(() => todo.categories[0]) ?? "Steps";
        breadcrumb(
          `todo: loaded ${id}, ${untrack(() => todo.steps.length)} steps, ${untrack(() => todo.categories.length)} categories`
        );
      } else {
        breadcrumb(`todo: ${id} not found or wrong type, redirecting home`);
        goto("/");
      }
    } catch (err) {
      console.error("todo page: load() threw:", err);
      loadError = err instanceof Error ? err.message : String(err);
    }
  }

  // the todo as it was when it was opened (or when the Save button last said "Saved"): leaving says "Saved" if it has changed since
  let openedSnapshot: string | null = null;
  // the entry as it was when it was last saved (any way of saving): the timed Auto save only has something to do when it differs
  let savedSnapshot: string | null = null;

  /** The timed Auto save: saves what was typed since the last save, when the switch is on (quick Settings). */
  function autosaveTick() {
    if (!autosaveDue({ enabled: autoSaveEnabled.value, relocking: relockCreds !== null, saved: savedSnapshot, now: snapshotOf(todo) })) return;
    breadcrumb("todo: auto-saving while editing");
    persist();
  }

  /** Saves the todo. True when it has changed since it was opened (so leaving can say "Saved"); `explicit` is the Save button. */
  function persist(explicit?: boolean): boolean {
    if (!todo.title.trim() && todo.steps.length === 0) return false;
    const changed = changedSince(openedSnapshot, todo);
    saveEntry(todo);
    savedSnapshot = snapshotOf(todo);
    if (explicit === true) openedSnapshot = snapshotOf(todo);
    return changed;
  }

  function setTags(tags: string[]) {
    todo.tags = tags;
    persist();
  }

  function addCategory(name: string) {
    if (!todo.categories.includes(name)) {
      todo.categories.push(name);
      currentCategory = name;
      persist();
    }
  }

  // Round 34: rename the selected sub-category. renameCategory() edits the
  // list, every step and every annotation together (they reference the
  // category by name); see utils/todoCategories.ts.
  function renameCategoryTo(from: string, to: string) {
    const result = renameCategory(todo, from, to);
    if (!result.ok) return result;
    if (currentCategory === from) currentCategory = result.name;
    persist();
    return { ok: true as const };
  }

  // Round 35: every destructive edit on this page offers Undo. The toast is
  // dismissed when the page goes away (onDestroy below): an Undo that
  // outlived the editor would write this stale copy of the todo back over
  // whatever changed elsewhere in the meantime.
  // Auto-lock can put this todo back under its lock while the page (and a toast
  // that lasts 8 seconds) is still up: Undo then does nothing, or it would write the
  // restored step in plain text into a todo that is meant to be locked.
  let undoToastId: string | null = null;
  function offerUndo(title: string, run: () => void) {
    if (undoToastId) dismissToast(undoToastId);
    undoToastId = pushToast({ title, action: { label: "Undo", run: () => { undoToastId = null; if (todo.encrypted) return; run(); } }, durationMs: 8000 });
  }
  onDestroy(() => {
    if (undoToastId) dismissToast(undoToastId);
  });

  function removeCategory(name: string) {
    const plan = removeCategoryFrom(todo, name);
    if (!plan) return; // unknown, or the last category — a todo always keeps one
    const next = nextCategoryAfterRemoval(todo.categories, name, currentCategory);
    todo.categories = plan.categories;
    todo.steps = plan.steps;
    todo.annotations = plan.annotations;
    // The selection is decided HERE, from the list as it was before the
    // removal. The tabs component used to decide it after, from the already
    // shortened list, and with two categories left the editor on a dead one.
    if (next !== null) currentCategory = next;
    persist();
    const lost = plan.undo.steps.length + plan.undo.annotations.length;
    offerUndo(lost > 0 ? `Removed "${name}" and its ${lost} item${lost === 1 ? "" : "s"}` : `Removed "${name}"`, () => {
      const back = restoreCategory(todo, plan.undo);
      todo.categories = back.categories;
      todo.steps = back.steps;
      todo.annotations = back.annotations;
      currentCategory = name;
      persist();
    });
  }

  function addStep() {
    todo.steps.push({ id: generateId(), category: currentCategory, title: "", content: "", done: false });
    persist();
  }

  function updateStep(stepId: string, title: string, content: string) {
    const step = todo.steps.find((s) => s.id === stepId);
    if (!step) return;
    step.title = title;
    step.content = content;
    persist();
  }

  function deleteStep(stepId: string) {
    const cut = removeWhere(todo.steps, (s) => s.id === stepId);
    if (cut.removed.length === 0) return;
    todo.steps = cut.list;
    persist();
    offerUndo("Step deleted", () => {
      todo.steps = reinsert(todo.steps, cut.removed);
      persist();
    });
  }

  // Round 36: tick / untick a step. Applied through setStepDone so the list
  // keeps its order and every other step is untouched.
  function toggleStep(stepId: string, done: boolean) {
    const next = setStepDone(todo.steps, stepId, done);
    if (!next) return;
    todo.steps = next;
    persist();
  }

  // Round 35: reorder within the current category / re-file under another one.
  function moveStep(stepId: string, dir: -1 | 1) {
    const next = moveWithinCategory(todo.steps, stepId, dir);
    if (!next) return;
    todo.steps = next;
    persist();
  }

  function moveStepTo(stepId: string, category: string) {
    const next = moveToCategory(todo.steps, stepId, category);
    if (!next) return;
    todo.steps = next;
    persist();
    pushToast({ title: "Step moved", description: `Now under "${category}".` });
  }

  function addAnnotation(category: string) {
    todo.annotations.push({ id: generateId(), category, title: "", content: "" });
    persist();
  }

  function updateAnnotation(annotationId: string, title: string, content: string) {
    const a = todo.annotations.find((x) => x.id === annotationId);
    if (!a) return;
    a.title = title;
    a.content = content;
    persist();
  }

  function deleteAnnotation(annotationId: string) {
    const cut = removeWhere(todo.annotations, (a) => a.id === annotationId);
    if (cut.removed.length === 0) return;
    todo.annotations = cut.list;
    persist();
    offerUndo("Note deleted", () => {
      todo.annotations = reinsert(todo.annotations, cut.removed);
      persist();
    });
  }

  const stepsForCategory = $derived(todo.steps.filter((s) => s.category === currentCategory));
  // Round 36: done/total per category tab, and the same for the open one.
  const progress = $derived(categoryProgress(todo.categories, todo.steps));
  const currentDone = $derived(countDone(stepsForCategory));

  let unlocking = $state(false);
  async function handleUnlock() {
    unlocking = true;
    try {
      const result = await unlockForSession(todo);
      // See note/[id]/+page.svelte's identical handleUnlock comment —
      // capturing `todo` itself (not just the credentials) means the
      // onNavigate hook above re-locks the right object even if `todo`
      // has since been reassigned to a different loaded todo.
      if (result) relockCreds = { entry: todo, password: result.password, mode: result.mode };
    } finally {
      unlocking = false;
    }
  }

  // BUGFIX #2 (real fix, matching note/[id]/+page.svelte's identical
  // change — see that file's comment for the full reasoning): this
  // page's OWN image case was already edge-to-edge (no framed-card
  // regression here, since .inner-panel below never had its own
  // padding/margin), but kept the wash on a separate child element
  // with its own background — CLAUDEcode's "still shrinks" report
  // turned out to be about the NOTE editor specifically, but there's no
  // reason to leave two different mechanisms doing the same thing.
  // Unified onto the same technique: the wash lives directly in
  // bodyStyle's own background-image stack (a solid-color layer under
  // url(...), same as headerStyle's linear-gradient trick above) so
  // .inner never needs a distinct background/class of its own for the
  // image case at all.
  // Same value and same reasoning as note/[id]/+page.svelte's identical
  // constant — see that file's comment for the legibility trade this
  // makes and why the image case also emits getImageTextColorVars.
  const BODY_IMAGE_WASH = 0.18;
  const resolvedBodyTheme = $derived(resolveTheme(todo.bodyTheme, customThemes));
  const bodyStyle = $derived(
    resolvedBodyTheme.kind === "color"
      ? `background: ${hexToRgba(resolvedBodyTheme.color, 0.14)};`
      : resolvedBodyTheme.kind === "image"
        ? `background-image: linear-gradient(rgba(var(--surface-rgb), ${BODY_IMAGE_WASH}), rgba(var(--surface-rgb), ${BODY_IMAGE_WASH})), url(${resolvedBodyTheme.dataUrl}); background-size: cover; background-position: center; background-attachment: fixed; ${getImageTextColorVars(resolvedBodyTheme.textColor)}`
        : "",
  );
</script>

<svelte:head>
  <title>{todo.title || "Untitled"} — MidNote</title>
</svelte:head>

<main class="todo-page">
  {#if loadError}
    <div class="error-state">
      <p><strong>Something went wrong opening this todo.</strong></p>
      <p class="error-detail">{loadError}</p>
      <button onclick={() => goto("/")}>Back to MidNote</button>
    </div>
  {:else}
  <TodoHeader
    {todo}
    availableTags={todoTags}
    onTagsChange={setTags}
    onSave={persist}
    onBack={() => goto("/")}
    onShowNotes={() => (notesOpen = true)}
  />

  {#if todo.encrypted}
    <div class="locked-state">
      <div class="lock-icon" aria-hidden="true">
        <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5">
          <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" />
        </svg>
      </div>
      <p><strong>This todo is locked.</strong></p>
      <p class="locked-detail">Unlock it to view or edit its steps.</p>
      <button class="unlock-btn" onclick={handleUnlock} disabled={unlocking}>
        {#if unlocking}
          <Spinner class="unlock-spinner" />
        {/if}
        {unlocking ? "Unlocking…" : "Unlock"}
      </button>
    </div>
  {:else}
    <div class="title-row">
      <input
        type="text"
        bind:value={todo.title}
        onblur={() => persist()}
        placeholder="Todo title..."
        class="todo-title"
      />
    </div>

    <TodoCategoryTabs
      categories={todo.categories}
      {currentCategory}
      onCategoryChange={(c) => (currentCategory = c)}
      onAddCategory={addCategory}
      onRemoveCategory={removeCategory}
      onRenameCategory={renameCategoryTo}
      {progress}
    />

    <div class="body" style={bodyStyle}>
      <div class="inner">
        <TodoStepsSection
          steps={stepsForCategory}
          category={currentCategory}
          onAddStep={addStep}
          onUpdateStep={updateStep}
          onDeleteStep={deleteStep}
          categories={todo.categories}
          onMoveStep={moveStep}
          onMoveStepTo={moveStepTo}
          onToggleStep={toggleStep}
          doneCount={currentDone}
        />
      </div>
    </div>

    <TodoAnnotationsSidebar
      bind:open={notesOpen}
      annotations={todo.annotations}
      {currentCategory}
      onAddAnnotation={addAnnotation}
      onUpdateAnnotation={updateAnnotation}
      onDeleteAnnotation={deleteAnnotation}
    />
  {/if}
  {/if}
</main>

<style>
  .todo-page {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    max-width: 100vw;
    overflow-x: hidden;
    background: var(--bg);
  }
  .title-row {
    flex-shrink: 0;
    padding: 0 var(--space-4);
    border-bottom: 1px solid var(--hairline);
    background: var(--surface);
  }
  .todo-title {
    width: 100%;
    box-sizing: border-box;
    font-family: var(--font-display);
    font-size: 18px;
    font-weight: 600;
    color: var(--text-hi);
    background: transparent;
    border: none;
    padding: var(--space-3) 0;
  }
  .todo-title::placeholder {
    color: var(--text-faint);
  }
  .todo-title:focus {
    outline: none;
  }
  .body {
    flex: 1;
    min-height: 0;
    overflow: hidden;
  }
  /* Neutral flex passthrough for every theme kind — the image case's
     own wash now lives in bodyStyle's background-image stack on .body
     itself (see the bodyStyle comment above), so .inner never carries
     a background or class of its own; this stays exactly the same
     full-.body footprint regardless of theme. */
  .inner {
    height: 100%;
    display: flex;
    flex-direction: column;
    min-height: 0;
  }
  .error-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-3);
    padding: var(--space-5);
    text-align: center;
  }
  .error-state p {
    color: var(--text-hi);
    margin: 0;
  }
  .error-detail {
    font-family: var(--font-mono);
    font-size: 12px;
    color: var(--text-lo);
  }
  .error-state button {
    margin-top: var(--space-3);
    padding: var(--space-2) var(--space-4);
    background: var(--accent);
    color: var(--bg);
    border: none;
    border-radius: var(--radius-sm);
    font-weight: 500;
    cursor: pointer;
  }
  .locked-state {
    flex: 1;
    display: flex;
    flex-direction: column;
    align-items: center;
    justify-content: center;
    gap: var(--space-2);
    padding: var(--space-5);
    text-align: center;
  }
  .lock-icon {
    color: var(--text-faint);
    margin-bottom: var(--space-2);
  }
  .locked-state p {
    color: var(--text-hi);
    margin: 0;
  }
  .locked-state p.locked-detail {
    color: var(--text-lo);
    font-size: 13px;
  }
  .unlock-btn {
    margin-top: var(--space-3);
    padding: var(--space-2) var(--space-5);
    background: var(--accent);
    color: var(--bg);
    border: none;
    border-radius: var(--radius-sm);
    font-weight: 500;
    cursor: pointer;
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  .unlock-btn:disabled {
    opacity: 0.6;
    cursor: default;
  }
  /* Same reasoning as note/[id]/+page.svelte's identical override —
     see that file's comment for why plain opacity, not color-mix(). */
  :global(.unlock-spinner) {
    width: 16px !important;
    height: 16px !important;
  }
  :global(.unlock-spinner circle) {
    stroke: var(--bg);
    opacity: 0.35;
  }
  :global(.unlock-spinner path) {
    stroke: var(--bg);
  }
</style>
