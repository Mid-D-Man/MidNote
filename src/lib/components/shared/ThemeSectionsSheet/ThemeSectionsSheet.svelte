<script lang="ts">
  // Replaces the old single "Theme" row that opened ThemePicker
  // directly (NoteEditorHeader/TodoHeader's Actions sheet, and
  // SettingsSheet's landing-page row). Now there are 2-3 independent
  // slots — this is the small menu of rows in between: each row shows
  // its own current swatch and, tapped, opens the SAME circular-swatch
  // ThemePicker/IconPicker as before, just scoped to that one slot.
  // Same sequential-sheet-swap pattern already used everywhere else in
  // this app (close this sheet, open the next one) — Sheet.svelte
  // doesn't support stacking.
  //
  // `icon`/`onIconChange` are only passed by per-entry callers
  // (NoteEditorHeader/TodoHeader) — SettingsSheet's landing-page theme
  // has no icon slot (see entry.ts's `icon` comment for why), so it
  // simply omits both props and the Icon row never renders. Distinguish
  // "prop omitted" (undefined -> no icon slot at all) from "icon slot
  // exists but is currently unset" (null -> slot exists, shows the
  // none-swatch) — don't default `icon` to null here, that would make
  // every landing-page usage look like it has an icon slot set to none.
  import Sheet from "$lib/components/ui/Sheet/Sheet.svelte";
  import ThemePicker from "$lib/components/shared/ThemePicker/ThemePicker.svelte";
  import IconPicker from "$lib/components/shared/IconPicker/IconPicker.svelte";
  import { resolveTheme, resolveIcon } from "$lib/utils/themePalette";
  import { customThemes } from "$lib/stores/customThemes.svelte";
  import { customIcons } from "$lib/stores/customIcons.svelte";
  import { BUILTIN_BACKGROUNDS, BUILTIN_THEMES } from "$lib/utils/builtinImages";
  import type { IconRef, ThemeRef } from "$lib/types/entry";

  let {
    open = $bindable(false),
    title = "Theme",
    headerTheme,
    bodyTheme,
    onHeaderChange,
    onBodyChange,
    icon,
    onIconChange,
    bodyAllowCustom = true,
    headerDescription = "The card in the list, and the editor's top bar.",
    bodyDescription,
    onBack,
  }: {
    open?: boolean;
    title?: string;
    headerTheme: ThemeRef;
    // Optional now, same "omit the prop entirely to omit the row" pattern
    // icon/onIconChange already used — added for BoardHeader.svelte,
    // whose canvas has no body surface for a theme to apply to at all
    // (unlike a note's writing area or a todo's steps list).
    bodyTheme?: ThemeRef;
    onHeaderChange: (theme: ThemeRef) => void;
    onBodyChange?: (theme: ThemeRef) => void;
    icon?: IconRef | null;
    onIconChange?: (icon: IconRef | null) => void;
    // Default true as of note/[id] and todo/[id]'s route pages wrapping
    // the actual editable text in its own high-opacity panel (see
    // note/[id]/+page.svelte's .inner-panel) rather than ever
    // compositing live Tiptap caret/selection rendering directly over a
    // raw photo — that was the specific, narrow risk this flag existed
    // to guard against, not custom images for body themes in general,
    // which every context now supports the same way.
    bodyAllowCustom?: boolean;
    // Round 42: shows a Back arrow in the sheet header (used when this was opened from Settings).
    onBack?: () => void;
    // BUGFIX: both row descriptions used to be hardcoded for the
    // per-entry case only ("the card in the list, and the editor's top
    // bar") — accurate for NoteEditorHeader/TodoHeader, flatly wrong
    // for SettingsSheet's landing-page usage (there is no "card" or
    // "editor" on that screen). Defaults here keep the existing
    // per-entry wording as-is; SettingsSheet passes its own.
    headerDescription?: string;
    bodyDescription?: string;
  } = $props();

  const showIcon = $derived(icon !== undefined);
  const showBody = $derived(bodyTheme !== undefined);

  let headerPickerOpen = $state(false);
  let bodyPickerOpen = $state(false);
  let iconPickerOpen = $state(false);

  const resolvedHeader = $derived(resolveTheme(headerTheme, customThemes));
  const resolvedBody = $derived(showBody ? resolveTheme(bodyTheme!, customThemes) : null);
  const resolvedIcon = $derived(resolveIcon(icon ?? null, customIcons));
  // Only NoteEditorHeader/TodoHeader ever rely on this fallback now —
  // SettingsSheet always passes its own explicit bodyDescription.
  const resolvedBodyDescription = $derived(bodyDescription ?? "The writing area itself.");

  function openHeaderPicker() {
    open = false;
    headerPickerOpen = true;
  }
  function openBodyPicker() {
    if (!showBody) return;
    open = false;
    bodyPickerOpen = true;
  }
  function openIconPicker() {
    open = false;
    iconPickerOpen = true;
  }
</script>

<Sheet bind:open side="bottom" {title} {onBack}>
  <div class="sections">
    <button type="button" class="section-row" onclick={openHeaderPicker}>
      <div class="row-text">
        <span class="row-label">Header</span>
        <span class="row-desc">{headerDescription}</span>
      </div>
      <span
        class="swatch-preview"
        class:none-swatch={resolvedHeader.kind === "none"}
        style={resolvedHeader.kind === "color"
          ? `background:${resolvedHeader.color}`
          : resolvedHeader.kind === "image"
            ? `background-image:url(${resolvedHeader.dataUrl})`
            : undefined}
        aria-hidden="true"
      ></span>
    </button>

    {#if showBody}
      <button type="button" class="section-row" onclick={openBodyPicker}>
        <div class="row-text">
          <span class="row-label">Body</span>
          <span class="row-desc">{resolvedBodyDescription}</span>
        </div>
        <span
          class="swatch-preview"
          class:none-swatch={resolvedBody?.kind === "none"}
          style={resolvedBody?.kind === "color"
            ? `background:${resolvedBody.color}`
            : resolvedBody?.kind === "image"
              ? `background-image:url(${resolvedBody.dataUrl})`
              : undefined}
          aria-hidden="true"
        ></span>
      </button>
    {/if}

    {#if showIcon}
      <button type="button" class="section-row" onclick={openIconPicker}>
        <div class="row-text">
          <span class="row-label">Icon</span>
          <span class="row-desc">A small badge next to the title in the list.</span>
        </div>
        <span
          class="swatch-preview icon-preview"
          class:none-swatch={resolvedIcon.kind === "none"}
          style={resolvedIcon.kind === "custom" ? `background-image:url(${resolvedIcon.dataUrl})` : undefined}
          aria-hidden="true"
        >
          {resolvedIcon.kind === "preset" ? resolvedIcon.glyph : ""}
        </span>
      </button>
    {/if}
  </div>
</Sheet>

<ThemePicker bind:open={headerPickerOpen} title="Header theme" value={headerTheme} onChange={onHeaderChange} builtins={BUILTIN_THEMES} />
{#if showBody}
  <ThemePicker bind:open={bodyPickerOpen} title="Body theme" value={bodyTheme!} onChange={(v) => onBodyChange?.(v)} allowCustom={bodyAllowCustom} builtins={BUILTIN_BACKGROUNDS} />
{/if}
{#if showIcon}
  <IconPicker bind:open={iconPickerOpen} title="Icon" value={icon ?? null} onChange={(v) => onIconChange?.(v)} />
{/if}

<style>
  .sections {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .section-row {
    display: flex;
    align-items: center;
    justify-content: space-between;
    gap: var(--space-3);
    background: transparent;
    border: none;
    padding: 0;
    width: 100%;
    text-align: left;
    cursor: pointer;
  }
  .row-text {
    display: flex;
    flex-direction: column;
    gap: 2px;
    min-width: 0;
  }
  .row-label {
    font-size: 14px;
    font-weight: 500;
    color: var(--text-hi);
  }
  .row-desc {
    font-size: 12px;
    color: var(--text-faint);
  }
  /* Same 28px circular swatch as the old SettingsSheet theme row — same
     picker family, same look, carried over unchanged. */
  .swatch-preview {
    width: 28px;
    height: 28px;
    border-radius: 50%;
    border: 2px solid var(--hairline);
    background-color: var(--surface);
    background-size: cover;
    background-position: center;
    flex-shrink: 0;
  }
  .swatch-preview.none-swatch {
    background: linear-gradient(45deg, transparent 47%, var(--text-faint) 47%, var(--text-faint) 53%, transparent 53%), var(--surface);
  }
  .icon-preview {
    display: flex;
    align-items: center;
    justify-content: center;
    font-size: 15px;
    line-height: 1;
  }
</style>
