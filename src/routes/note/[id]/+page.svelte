<script lang="ts">
  // REVISION — see NoteContent.svelte's header comment for the full
  // reasoning. What that migration removes from THIS file specifically:
  // pendingFormats, capturedFormatRange, lastAutoFormatPos/
  // lastKnownCaretPos, formatPickerOpen, refreshFormatState/
  // resetFormatState, handleFormat/handleFontSizeChange/
  // handleColorChange/handleBackgroundColorChange, and the entire
  // hand-rolled undo/redo stack (undoStack/redoStack/checkpointTimer) —
  // all of it was either directly compensating for execCommand's
  // unreliable state tracking or duplicating something Tiptap's own
  // History extension already does natively. FormattingToolbar now
  // calls editor.chain().focus()....run() directly; this file just
  // hands it the live editor instance.
  import { page } from "$app/stores";
  import { parentFromUrl } from "$lib/stores/folders.svelte";
  import { goto, onNavigate } from "$app/navigation";
  import { onMount, untrack } from "svelte";
  import type { Editor } from "@tiptap/core";
  import NoteEditorHeader from "$lib/components/notes/NoteEditorHeader/NoteEditorHeader.svelte";
  import NoteTitle from "$lib/components/notes/NoteTitle/NoteTitle.svelte";
  import NoteContent from "$lib/components/notes/NoteContent/NoteContent.svelte";
  import FormattingToolbar from "$lib/components/notes/FormattingToolbar/FormattingToolbar.svelte";
  import FindReplaceBar from "$lib/components/notes/FindReplaceBar/FindReplaceBar.svelte";
  import SelectRangeBar from "$lib/components/notes/SelectRangeBar/SelectRangeBar.svelte";
  import AiEditSheet from "$lib/components/notes/AiEditSheet/AiEditSheet.svelte";
  import { captureSelection, planAppend, type AiSelection } from "$lib/utils/aiSelection";
  import { pushToast } from "$lib/stores/toast.svelte";
  import { escapeRegExp } from "$lib/utils/findReplaceCore";
  import { getKeyboardInset, getVisibleArea } from "$lib/utils/keyboardInset.svelte";
  import { followCaret } from "$lib/utils/caretFollow";
  import { readBarLift } from "$lib/stores/readAloud.svelte";
  import ReadingView from "$lib/components/notes/ReadingView/ReadingView.svelte";
  import { getReadingFormat, setReadingFormat } from "$lib/stores/readingView.svelte";
  import { startsInReading, clearStartInReading } from "$lib/stores/openWith.svelte";
  import { detectFormat, rawNoteText, type ReadingFormat } from "$lib/utils/readingFormat";
  import { saveEntry } from "$lib/stores/entries.svelte";
  import { changedSince, snapshotOf } from "$lib/utils/entryChanged";
  import { AUTOSAVE_MS, autosaveDue } from "$lib/utils/autosave";
  import { autoSaveEnabled } from "$lib/stores/settings.svelte";
  import { noteTags, sync as syncTags } from "$lib/stores/tags.svelte";
  import { fontSize } from "$lib/stores/settings.svelte";
  import { createNote, getEntry, generateId } from "$lib/storage";
  import { breadcrumb } from "$lib/debug/log.svelte";
  import { stripHtml } from "$lib/utils/richText";
  import { unlockForSession, relockSilently } from "$lib/utils/lockFlow";
  import { resolveTheme, hexToRgba, getImageTextColorVars } from "$lib/utils/themePalette";
  import { commentsAfterPageDelete } from "$lib/utils/comments";
  import { customThemes } from "$lib/stores/customThemes.svelte";
  import Spinner from "$lib/components/ui/Spinner/Spinner.svelte";
  import type { LockKeyMode, Note } from "$lib/types/entry";

  const id = $derived($page.params.id);

  let note = $state<Note>(createNote());
  let loadError = $state<string | null>(null);
  // 0 = note.content ("Page 1"), 1+ = note.pages[index - 1] — see
  // entry.ts's Note.pages comment for why content itself stays "page 1"
  // rather than everything living in one pages array.
  let currentPageIndex = $state(0);

  // The live Tiptap instance and its reactivity signal, handed up from
  // NoteContent — see that file's header comment for why `tick` needs
  // to exist alongside `editor`. hasSelection is likewise handed up
  // rather than derived here, since NoteContent already computes it
  // straight from editor.state.selection on every transaction.
  let editor = $state<Editor | null>(null);
  let tick = $state(0);
  let hasSelection = $state(false);

  // Tells NoteContent when to reinitialize the editor from note.content
  // — bumped on note load only. Undo/redo no longer touches this at
  // all: it's Tiptap's own History extension now, scoped to the live
  // editor instance, not a page-level content-snapshot stack.
  let syncToken = $state(0);

  // Round 26: regex find & replace. The header's Actions sheet only hands
  // up a tap (onFindReplace); the bar itself needs the live editor, which
  // lives here. The query fields live HERE too (not in the bar) so they
  // survive closing/reopening the bar while you stay in this note. While
  // the bar is open it takes FormattingToolbar's bottom slot.
  let findOpen = $state(false);
  let findBarHeight = $state(0);
  // "Select text…" (Actions sheet): pick a selection by typing where it starts and where it ends. Docked like the find
  // bar and sharing its slot (so the two are never open together); its fields live here so they survive closing and
  // reopening within this note.
  let selectOpen = $state(false);
  let selectBarHeight = $state(0);
  let selectOpts = $state<{ from: string; to: string; regex: boolean; caseSensitive: boolean; includeMarkers: boolean; endAt: "first" | "last" }>({
    from: "",
    to: "",
    regex: false,
    caseSensitive: false,
    includeMarkers: true,
    endAt: "first",
  });
  // Round 38: height of the formatting toolbar (with any open popup). Together
  // with the find bar's height it tells the "Reading…" bar how far up to ride.
  let toolbarHeight = $state(0);
  // Reading view (Actions -> Reading view): the note as a clean read-only page. The editor stays mounted but hidden, so
  // its undo history and place are still there when you tap Edit. Its own bottom bar takes the formatting toolbar's slot.
  let reading = $state(false);
  let readingBarHeight = $state(0);
  let readingFormat = $state<ReadingFormat>("markdown");
  $effect(() => {
    readBarLift.px = (reading ? readingBarHeight : findOpen ? findBarHeight : selectOpen ? selectBarHeight : toolbarHeight) + 8;
    return () => {
      readBarLift.px = 0;
    };
  });
  let findOpts = $state({ find: "", replace: "", regex: false, caseSensitive: false, wholeWord: false });

  // Round F: AI on the selected text. The sparkle in the formatting toolbar hands up a tap; the selection and the
  // note text around it are captured NOW (raw: ProseMirror marks must stay plain objects) and the sheet works from
  // that snapshot. AI only ever sees this page of the note, and only after the person taps.
  let aiOpen = $state(false);
  let aiSelection = $state.raw<AiSelection | null>(null);
  // Round G: the note chat's "Add to page". Adds the answer at the end of the page being edited, as real formatting, in
  // one undo step; the toast's Undo only acts while nothing else has changed the note since.
  function insertAiAnswer(text: string): boolean {
    const ed = editor;
    if (!ed || ed.isDestroyed) return false;
    const plan = planAppend(ed.state, text);
    if (!plan.ok) return false;
    ed.view.dispatch(plan.tr);
    const done = ed.state.doc;
    breadcrumb("note page: AI answer added to the end of the page");
    pushToast({
      title: "Added to the page",
      description: "At the end of the page you're on. Undo takes it out.",
      durationMs: 6000,
      action: {
        label: "Undo",
        run: () => {
          if (!ed.isDestroyed && ed.state.doc.eq(done)) ed.commands.undo();
        },
      },
    });
    return true;
  }

  function openAi() {
    const ed = editor;
    if (!ed || ed.isDestroyed) return;
    const snap = captureSelection(ed.state);
    if (!snap) {
      pushToast({ title: "Select some text first", description: "Then tap the sparkle to ask AI about it." });
      return;
    }
    breadcrumb(`note page: AI opened (${snap.text.length} chars selected, note text ${snap.before.length}+${snap.after.length})`);
    aiSelection = snap;
    aiOpen = true;
  }

  // Selecting a word first and then opening find prefills it (single line
  // only, and escaped when regex mode is on so the selection is searched
  // literally, not interpreted).
  function openFind() {
    breadcrumb("note page: find & replace opened");
    reading = false; // find works on the editor
    const ed = editor;
    if (ed && !ed.isDestroyed) {
      const { from, to, empty } = ed.state.selection;
      if (!empty) {
        const picked = ed.state.doc.textBetween(from, to, "\n", "\n");
        if (picked && !picked.includes("\n") && picked.length <= 200) {
          findOpts.find = findOpts.regex ? escapeRegExp(picked) : picked;
        }
      }
    }
    selectOpen = false;
    findOpen = true;
  }
  function closeFind() {
    breadcrumb("note page: find & replace closed");
    findOpen = false;
  }

  // Select text… (Actions sheet). A single-line selection (up to 200 characters) prefills the start text, the same
  // convenience find has; the bar takes the formatting toolbar's slot, so the find bar closes first.
  function openSelectRange() {
    breadcrumb("note page: select text opened");
    reading = false; // selecting works on the editor
    const ed = editor;
    if (ed && !ed.isDestroyed) {
      const { from, to, empty } = ed.state.selection;
      if (!empty) {
        const picked = ed.state.doc.textBetween(from, to, "\n", "\n");
        if (picked && !picked.includes("\n") && picked.length <= 200) {
          selectOpts.from = selectOpts.regex ? escapeRegExp(picked) : picked;
        }
      }
    }
    findOpen = false;
    selectOpen = true;
  }
  function toggleReading() {
    reading = !reading;
    breadcrumb(`note page: reading view ${reading ? "on" : "off"}`);
    if (!reading) clearStartInReading(note.id); // the person chose to edit: later opens are normal
    if (reading) {
      // what this note is read as: what was chosen (or set by Open with) for it, else what the text itself says, else Markdown
      readingFormat = getReadingFormat(note.id) ?? detectFormat(rawNoteText(note.content)) ?? "markdown";
      findOpen = false;
      selectOpen = false;
      try {
        if (editor && !editor.isDestroyed) editor.commands.blur(); // closes the keyboard
      } catch {
        /* nothing to blur */
      }
    }
  }
  // What the Reading view draws: the page being shown (the first page is the note's own content).
  const readingHtml = $derived(currentPageIndex === 0 ? note.content : (note.pages[currentPageIndex - 1]?.content ?? ""));

  function closeSelectRange() {
    breadcrumb("note page: select text closed");
    selectOpen = false;
  }
  // The text selected right now (for Word count's "Selected text"), lines separated by line breaks.
  function getSelectedText(): string {
    const ed = editor;
    if (!ed || ed.isDestroyed) return "";
    const { from, to, empty } = ed.state.selection;
    return empty ? "" : ed.state.doc.textBetween(from, to, "\n", "\n");
  }

  // With the keyboard up, the page is exactly what is left on screen, so nothing sits behind the keyboard and the
  // header can't be pushed under the status bar.
  const visibleArea = $derived(getVisibleArea());
  // the keyboard opened or closed, or the bar changed height: put the caret back in view once that has been laid out
  $effect(() => {
    visibleArea;
    toolbarHeight;
    const ed = untrack(() => editor);
    if (!ed || ed.isDestroyed) return;
    const frame = requestAnimationFrame(() => {
      if (!ed.isDestroyed && ed.isFocused) followCaret(ed.view);
    });
    return () => cancelAnimationFrame(frame);
  });

  onMount(() => {
    breadcrumb(`note page mounted, id=${id}`);
    syncTags();
    load();

    const saveIfHidden = () => {
      if (document.visibilityState === "hidden") {
        breadcrumb("note: auto-saving on visibilitychange (hidden)");
        persist();
      }
    };
    const saveOnPagehide = () => {
      breadcrumb("note: auto-saving on pagehide");
      persist();
    };
    document.addEventListener("visibilitychange", saveIfHidden);
    window.addEventListener("pagehide", saveOnPagehide);
    const autosaveTimer = setInterval(autosaveTick, AUTOSAVE_MS);
    return () => {
      if (note) clearStartInReading(note.id); // leaving a note that was made from a file: the next open is a normal one
      clearInterval(autosaveTimer);
      document.removeEventListener("visibilitychange", saveIfHidden);
      window.removeEventListener("pagehide", saveOnPagehide);
    };
  });

  // SECURITY FIX: opening a locked note previously called the same
  // function the kebab menu's "Unlock" action uses to PERMANENTLY strip
  // a lock — so just tapping in to look, even without editing anything,
  // silently and permanently decrypted it, and nothing ever re-locked
  // it afterward (which is also why it could then be deleted from the
  // list without ever unlocking it there — by that point it genuinely
  // wasn't encrypted anymore). handleUnlock below now uses
  // unlockForSession() instead, which decrypts identically but hands
  // back the password/mode used; this hook puts the lock back — no
  // second password prompt — the moment the user actually navigates
  // away, using whichever entry was captured at unlock time (NOT the
  // `note` variable directly, since that gets reassigned the instant
  // `load()` runs for a different id — see relockCreds below).
  //
  // onNavigate (not beforeNavigate) specifically: it supports delaying
  // the navigation on a returned promise, so the re-lock genuinely
  // finishes before the old page goes away, rather than needing a
  // cancel-then-resume dance. Known, unavoidable gap: if the app is
  // killed/backgrounded (OS process teardown, not an in-app
  // navigation) before this fires, the entry is left unlocked at rest
  // — same as autosave-while-editing already leaves it today, not a
  // new regression, just not something an async hook can guarantee
  // through a process kill.
  let relockCreds = $state<{ entry: Note; password: string; mode: LockKeyMode } | null>(null);

  onNavigate(async () => {
    const creds = relockCreds;
    if (!creds) return;
    relockCreds = null;
    if (!getEntry(creds.entry.id)) return; // deleted from inside the editor — nothing to relock
    await relockSilently(creds.entry, creds.password, creds.mode);
  });

  $effect(() => {
    breadcrumb(`note page effect: id=${id}`);
    load();
  });

  function load() {
    try {
      loadError = null;
      currentPageIndex = 0;
      findOpen = false; // a different note: never carry an open find bar (or its stale query) across
      selectOpen = false;
      reading = false;
      if (!id || id === "new") {
        // Round 47: opened from inside a folder (?folder=...): file the new entry there. Untracked on
        // purpose - this effect must not re-run (and reset the editor) every time an entry changes.
        note = createNote(untrack(() => parentFromUrl($page.url)));
        openedSnapshot = null;
        syncToken = untrack(() => syncToken) + 1;
        return;
      }
      const existing = getEntry(id);
      if (existing && existing.type === "regular") {
        note = existing;
        openedSnapshot = snapshotOf(existing);
        savedSnapshot = openedSnapshot;
        syncToken = untrack(() => syncToken) + 1;
        breadcrumb(`note: loaded ${id}`);
        // made from a file a moment ago: it opens as a page to read. Only writes (no state is read), so this effect stays safe;
        // the flag is kept (not used up) because this runs once from mount and once from the effect, and both must agree.
        if (startsInReading(existing.id)) {
          readingFormat = getReadingFormat(existing.id) ?? detectFormat(rawNoteText(untrack(() => existing.content))) ?? "markdown";
          reading = true;
          breadcrumb("note page: opened in reading view (made from a file)");
        }
      } else {
        breadcrumb(`note: ${id} not found or wrong type, redirecting home`);
        goto("/");
      }
    } catch (err) {
      console.error("note page: load() threw:", err);
      loadError = err instanceof Error ? err.message : String(err);
    }
  }

  // the note as it was when it was opened (or when the Save button last said "Saved"): leaving says "Saved" if it has changed since
  let openedSnapshot: string | null = null;
  // the entry as it was when it was last saved (any way of saving): the timed Auto save only has something to do when it differs
  let savedSnapshot: string | null = null;

  /** The timed Auto save: saves what was typed since the last save, when the switch is on (quick Settings). */
  function autosaveTick() {
    if (!autosaveDue({ enabled: autoSaveEnabled.value, relocking: relockCreds !== null, saved: savedSnapshot, now: snapshotOf(note) })) return;
    breadcrumb("note: auto-saving while editing");
    persist();
  }

  /** Saves the note. True when it has changed since it was opened (so leaving can say "Saved"); `explicit` is the Save button. */
  function persist(explicit?: boolean): boolean {
    // note.content's default is "<div><br></div>", not "" (see
    // storage.ts) — stripHtml it before checking emptiness, or a
    // never-touched new note would look non-empty and get saved anyway.
    // BUGFIX: also check note.pages — a note with real content ONLY on
    // page 2+ (title and page 1 both still empty) is NOT actually empty,
    // and skipping the save here would silently discard it.
    const hasAnyContent = stripHtml(note.content) || note.pages.some((p) => stripHtml(p.content));
    if (!note.title.trim() && !hasAnyContent) return false;
    const changed = changedSince(openedSnapshot, note);
    saveEntry(note);
    savedSnapshot = snapshotOf(note);
    if (explicit === true) openedSnapshot = snapshotOf(note); // the Save button has just said so
    return changed;
  }

  function setTags(tags: string[]) {
    note.tags = tags;
    persist();
  }

  // Switching pages reinitializes NoteContent's Tiptap editor from
  // whichever page is now bound (see the {#if currentPageIndex === 0}
  // block below) — same syncToken mechanism already used for loading a
  // different note entirely (see NoteContent.svelte's syncToken comment).
  // persist() first so whatever's on the page being switched AWAY from
  // isn't lost if the user backs out before the next autosave point.
  function switchToPage(index: number) {
    persist();
    currentPageIndex = index;
    syncToken = untrack(() => syncToken) + 1;
  }

  // Adds one or several empty pages (the Pages sheet asks for their names first) and goes to the first of them.
  function addPages(names: (string | null)[]) {
    if (names.length === 0) return;
    persist();
    const firstIndex = note.pages.length + 1; // the first page being added
    note.pages = [...note.pages, ...names.map((name) => ({ id: generateId(), content: "", name }))];
    currentPageIndex = firstIndex;
    syncToken = untrack(() => syncToken) + 1;
    saveEntry(note);
  }

  // BEHAVIOR CHANGE (explicit request): this used to hard-block deleting
  // page 1 specifically, on any page. What should actually be
  // undeletable is whichever page you're CURRENTLY viewing — deleting
  // the page you're looking at out from under yourself is the confusing
  // case, not page 1 specifically. Page 1 is deletable now too, just
  // not while it's the one open — see PagesPanel.svelte's matching
  // `i !== currentPageIndex` guard on the delete button itself.
  //
  // Page 1 isn't a NotePage object (see entry.ts's Note.pages comment)
  // so deleting it specifically means promoting the next page (today's
  // pages[0]) into note.content/page1Name's place, then dropping it
  // from the array — everything else about it (id, content, name)
  // moves as-is, nothing is regenerated or lost.
  function deletePage(index: number) {
    if (index === currentPageIndex) return; // can't delete the page you're currently on
    // Round 39: the page's comments go with it (and a promoted page keeps its own).
    note.comments = commentsAfterPageDelete(note.comments, note.pages, index);
    if (index === 0) {
      const [promoted, ...rest] = note.pages;
      note.content = promoted.content;
      note.page1Name = promoted.name;
      note.pages = rest;
    } else {
      const pageArrayIndex = index - 1;
      note.pages = note.pages.filter((_, i) => i !== pageArrayIndex);
    }
    if (currentPageIndex > index) {
      // A page before the one you're viewing was removed — every index
      // from here on shifts down by one to keep pointing at the same
      // actual page (same id/content) it did before the delete, even
      // though its position in the array (and therefore its
      // currentPageIndex) moved. The underlying NoteContent binding
      // (note.pages[currentPageIndex - 1]) needs a fresh syncToken here
      // too, same as switchToPage — the object being edited hasn't
      // changed, but which array slot Svelte is reading it through has.
      currentPageIndex -= 1;
      syncToken = untrack(() => syncToken) + 1;
    }
    saveEntry(note);
  }

  function renamePage(index: number, name: string | null) {
    breadcrumb(`note: rename page ${index + 1}`);
    if (index === 0) {
      note.page1Name = name;
    } else {
      const pageArrayIndex = index - 1;
      const target = note.pages[pageArrayIndex];
      if (!target) return;
      note.pages = note.pages.map((p, i) => (i === pageArrayIndex ? { ...p, name } : p));
    }
    saveEntry(note);
  }

  let unlocking = $state(false);
  async function handleUnlock() {
    unlocking = true;
    try {
      const result = await unlockForSession(note);
      // unlockForSession mutates `note` in place on success and leaves
      // it untouched on cancel/wrong-password. Capturing `note` itself
      // (not just the credentials) means the later onNavigate hook
      // re-locks the right object even if `note` has since been
      // reassigned to a different loaded note.
      if (result) relockCreds = { entry: note, password: result.password, mode: result.mode };
    } finally {
      unlocking = false;
    }
  }

  // The writing surface's own theme, independent of the header bar (see
  // NoteEditorHeader.svelte / the ThemeSectionsSheet that sets
  // note.bodyTheme). Image themes are allowed here now — see
  // ThemeSectionsSheet.svelte's bodyAllowCustom comment for why that was
  // restricted before and what changed: the actual editable text
  // (.inner, below) gets its own high-opacity panel rather than sitting
  // directly on the photo, so live Tiptap caret/selection rendering is
  // never actually compositing pixel-for-pixel over an image — the
  // photo shows as a framing backdrop around the edges, not literally
  // behind the letters being typed.
  // How strongly the editor's writing surface washes out a body IMAGE
  // theme. Was 0.93 — near-opaque, which made the photo a faint frame
  // rather than something you could actually see. Dropped to let the
  // image genuinely show through.
  //
  // This is a real legibility trade, not a free win: at 0.93 the text
  // was effectively sitting on flat --surface and the plain --text-hi
  // token was always safe. It isn't anymore, so the image case now ALSO
  // emits getImageTextColorVars (colorthief's per-image light/dark
  // decision, the same mechanism NoteCard's image themes have used
  // since Theme v2) and NoteContent consumes those vars — otherwise
  // dark text over a dark photo would be unreadable. A very busy photo
  // can still be a poor backdrop for a wall of text; that's inherent to
  // wanting the image visible, and the fix for that case is picking a
  // calmer image, not raising this back up.
  const BODY_IMAGE_WASH = 0.18;
  const resolvedBodyTheme = $derived(resolveTheme(note.bodyTheme, customThemes));
  // NoteContent.svelte's ruled-paper lines read var(--rule-color, <fixed
  // sepia default>) — that fixed default is a nice match for the plain
  // --surface background it was designed against, but reads as an
  // arbitrary, unrelated color once the body itself has a theme. Tie it
  // to whatever's actually behind it instead: the theme's own accent for
  // a color theme, or a light/dark-appropriate neutral (same textColor
  // decision as everywhere else) for an image — never derived from the
  // image's actual color, since .inner-panel's near-opaque backing means
  // the lines are sitting on --surface either way, not on the photo.
  // UPDATED alongside the wash change below: the old comment here said
  // the rules are "never derived from the image's actual color, since
  // .inner-panel's near-opaque backing means the lines are sitting on
  // --surface either way, not on the photo." That reasoning expired the
  // moment the wash dropped from 0.93 to BODY_IMAGE_WASH — the lines
  // now genuinely DO sit on the photo. They still key off textColor
  // (colorthief's real per-image light/dark decision, sampled at upload
  // — see CustomTheme.textColor), which is the right input; what
  // changed is the opacity, raised because a line that read clearly
  // against flat --surface disappears against a busy photo.
  const ruleColorVar = $derived(
    resolvedBodyTheme.kind === "color"
      ? `--rule-color: ${hexToRgba(resolvedBodyTheme.color, 0.4)};`
      : resolvedBodyTheme.kind === "image"
        ? `--rule-color: ${resolvedBodyTheme.textColor === "#000000" ? "rgba(0, 0, 0, 0.45)" : "rgba(255, 255, 255, 0.5)"};`
        : "",
  );
  // BUGFIX #3 (the ACTUAL shrink fix — #2's own comment on .inner below
  // explains why #2 wasn't it either): #2 correctly stopped .inner-panel
  // from adding its OWN extra padding on top of .scroll-area's, so the
  // available text WIDTH really was back to matching the non-themed
  // case — but .inner-panel was still a visually distinct, near-opaque,
  // rounded, shadowed box sitting INSET inside .scroll-area's own
  // pre-existing padding, with the photo only visible in the gap around
  // it. That reads as "the writing area shrank" even though its pixel
  // width didn't — a themed note LOOKS boxed-in/framed next to a
  // plain one, where nothing marks that same padding at all (.inner has
  // no background of its own there, so the identical gap is invisible).
  // Confirmed by re-tracing rather than re-asserting #2 already covers
  // it: todo/[id]/+page.svelte's own .inner-panel never had this
  // problem, because its wash is edge-to-edge with no separate framed
  // box — see that file's identical comment.
  // Real fix: stop treating the image case as a separate element with
  // its own background at all. Paint the same near-opaque wash straight
  // into bodyStyle's own background-image stack — same layering trick
  // headerStyle above already uses (a solid-color gradient stacked under
  // url(...) via two comma-separated background-image layers) — so it's
  // just ONE more background on .scroll-area itself, exactly like the
  // color case already is. That background naturally paints under
  // .scroll-area's own padding the same way the color wash always has,
  // so it reaches the true screen edges automatically, and there's no
  // second box left to look "framed" or "shrunk" against it — text is
  // inset by the exact same single padding every theme has always had.
  const bodyStyle = $derived(
    resolvedBodyTheme.kind === "color"
      ? `background: ${hexToRgba(resolvedBodyTheme.color, 0.14)}; ${ruleColorVar}`
      : resolvedBodyTheme.kind === "image"
        ? `background-image: linear-gradient(rgba(var(--surface-rgb), ${BODY_IMAGE_WASH}), rgba(var(--surface-rgb), ${BODY_IMAGE_WASH})), url(${resolvedBodyTheme.dataUrl}); background-size: cover; background-position: center; background-attachment: fixed; ${ruleColorVar} ${getImageTextColorVars(resolvedBodyTheme.textColor)}`
        : "",
  );
</script>

<svelte:head>
  <title>{note.title || "Untitled"} — MidNote</title>
</svelte:head>

<main class="editor-page" style={visibleArea ? `height: ${visibleArea.height}px; position: relative; top: ${visibleArea.top}px` : undefined}>
  {#if loadError}
    <div class="error-state">
      <p><strong>Something went wrong opening this note.</strong></p>
      <p class="error-detail">{loadError}</p>
      <button onclick={() => goto("/")}>Back to MidNote</button>
    </div>
  {:else}
    <NoteEditorHeader
      {note}
      availableTags={noteTags}
      onTagsChange={setTags}
      onSave={persist}
      onBack={() => goto("/")}
      {currentPageIndex}
      onSwitchPage={switchToPage}
      onAddPages={addPages}
      onDeletePage={deletePage}
      onRenamePage={renamePage}
      onFindReplace={openFind}
      onSelectRange={openSelectRange}
      onReadingView={toggleReading}
      {reading}
      {getSelectedText}
      onInsertAnswer={insertAiAnswer}
    />

    {#if note.encrypted}
      <div class="locked-state">
        <div class="lock-icon" aria-hidden="true">
          <svg viewBox="0 0 24 24" width="40" height="40" fill="none" stroke="currentColor" stroke-width="1.5">
            <rect x="3" y="11" width="18" height="11" rx="2" /><path d="M7 11V7a5 5 0 0 1 9.9-1" />
          </svg>
        </div>
        <p><strong>This note is locked.</strong></p>
        <p class="locked-detail">Unlock it to view or edit the content.</p>
        <button class="unlock-btn" onclick={handleUnlock} disabled={unlocking}>
          {#if unlocking}
            <Spinner class="unlock-spinner" />
          {/if}
          {unlocking ? "Unlocking…" : "Unlock"}
        </button>
      </div>
    {:else}
      <div class="scroll-area" class:find-open={findOpen || selectOpen} style:display={reading ? "none" : undefined} style="--find-pad: {(findOpen ? findBarHeight : selectBarHeight) + (visibleArea ? 0 : getKeyboardInset())}px; --bar-height: {toolbarHeight || 52}px; {bodyStyle}">
        <div class="inner">
          <NoteTitle bind:value={note.title} />
          {#if currentPageIndex === 0}
            <NoteContent bind:value={note.content} bind:editor bind:tick bind:hasSelection baseFontSize={fontSize.value} {syncToken} />
          {:else}
            <NoteContent bind:value={note.pages[currentPageIndex - 1].content} bind:editor bind:tick bind:hasSelection baseFontSize={fontSize.value} {syncToken} />
          {/if}
        </div>
      </div>

      {#if reading}
        <ReadingView
          title={note.title}
          html={readingHtml}
          pageKey={`${note.id}:${currentPageIndex}`}
          format={readingFormat}
          noteId={note.id}
          {bodyStyle}
          fontSize={fontSize.value}
          onEdit={toggleReading}
          onFormat={(f) => {
            readingFormat = f;
            setReadingFormat(note.id, f);
            breadcrumb(`note page: reading format ${f}`);
          }}
          bind:barHeight={readingBarHeight}
        />
      {:else if findOpen}
        <FindReplaceBar {editor} {tick} bind:opts={findOpts} bind:height={findBarHeight} onClose={closeFind} />
      {:else if selectOpen}
        <SelectRangeBar {editor} {tick} bind:opts={selectOpts} bind:height={selectBarHeight} onClose={closeSelectRange} onSelected={closeSelectRange} />
      {:else}
        <FormattingToolbar {editor} {tick} {hasSelection} entryId={note.id} bind:height={toolbarHeight} onAskAi={openAi} />
      {/if}
      {#if aiOpen && aiSelection && editor}
        <AiEditSheet bind:open={aiOpen} selection={aiSelection} {editor} />
      {/if}
    {/if}
  {/if}
</main>

<style>
  .editor-page {
    display: flex;
    flex-direction: column;
    height: 100dvh;
    max-width: 100vw;
    overflow-x: hidden;
    background: var(--bg);
  }
  .scroll-area {
    flex: 1;
    min-height: 0;
    display: flex;
    flex-direction: column;
    overflow-y: auto;
    overflow-x: hidden;
    padding: var(--space-5) var(--space-4);
    padding-bottom: calc(var(--bar-height, 52px) + var(--space-4) + var(--space-5));
  }
  /* Round 26: while the find bar is open (it replaces the formatting
     toolbar in the same bottom slot), pad by ITS height plus the
     keyboard inset instead of the toolbar's fixed 52px, so the last
     lines of the note can still be scrolled clear of the bar. */
  .scroll-area.find-open {
    padding-bottom: calc(var(--find-pad, 0px) + var(--space-4));
  }
  .inner {
    max-width: 680px;
    width: 100%;
    margin: 0 auto;
    flex: 1 0 auto;
    display: flex;
    flex-direction: column;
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
  .locked-detail {
    color: var(--text-lo);
    font-size: 13px;
  }
  .locked-state p.locked-detail {
    color: var(--text-lo);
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
  /* Spinner.svelte defaults to --hairline/--accent for its two arcs,
     which both read poorly against this button's solid --accent fill —
     override both to --bg (same color the button's own text already
     uses here) so it reads as one coherent white-on-accent spinner
     instead of the default two-tone look disappearing into the button.
     Plain opacity, not color-mix() — this app's target Android WebView
     (Galaxy A13) trails desktop Chromium and color-mix() isn't safe to
     assume there (same reasoning as themePalette.ts's hand-written
     hexToRgba over CSS color-mix()). */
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

  @media (max-width: 480px) {
    .scroll-area {
      padding-left: var(--space-3);
      padding-right: var(--space-3);
    }
  }
</style>
