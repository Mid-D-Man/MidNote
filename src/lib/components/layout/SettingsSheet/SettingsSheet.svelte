<script lang="ts">
  // Round 42 — the Settings PANEL holds the basics. Everything else (importing fonts, voices in other languages, pitch, debug
  // panel, backup, sync, ...) lives on the Advanced settings page (/settings), reached from the last row. See
  // components/settings/settingsSections.ts for the whole map.
  // Round AP — the panel also holds the everyday choices, each the SAME setting as its Advanced page: note font and text size,
  // read aloud speed and voice (Android only), and the locked-notes rows (phone unlock where the phone has it, how long before the
  // password is asked again, the app password).
  import { currentPlanLabel } from "$lib/stores/plan.svelte";
  import { goto } from "$app/navigation";
  import Sheet from "$lib/components/ui/Sheet/Sheet.svelte";
  import Switch from "$lib/components/ui/Switch/Switch.svelte";
  import SettingsRow from "$lib/components/settings/SettingsRow.svelte";
  import ThemeSwatch from "$lib/components/settings/ThemeSwatch.svelte";
  import AppThemeSheet from "$lib/components/settings/AppThemeSheet.svelte";
  import NoteFontRow from "$lib/components/settings/NoteFontRow.svelte";
  import TextSizeRow from "$lib/components/settings/TextSizeRow.svelte";
  import ReadAloudQuickRows from "$lib/components/settings/ReadAloudQuickRows.svelte";
  import PhoneUnlockRow from "$lib/components/settings/PhoneUnlockRow.svelte";
  import AutoLockRow from "$lib/components/settings/AutoLockRow.svelte";
  import AppPasswordRow from "$lib/components/settings/AppPasswordRow.svelte";
  import { autoSaveEnabled, noteLinesEnabled, setAutoSaveEnabled, setNoteLinesEnabled } from "$lib/stores/settings.svelte";
  import { breadcrumb } from "$lib/debug/log.svelte";

  let { open = $bindable(false), onBack }: { open?: boolean; onBack?: () => void } = $props();

  let themeSheetOpen = $state(false);

  // The panel opens in two steps so it shows up at once: the first rows (theme, auto save, note lines, text) are drawn with the
  // sheet; the rest (read aloud, locked notes, plans, advanced), whose rows also ask the phone about voices and unlock, are
  // added a moment later, while the sheet is still sliding in. They are further down, so nothing the person is looking at moves.
  // The breadcrumbs say how long each step took on this phone (Settings -> Advanced -> Developer, if it is on).
  const REST_AFTER_MS = 150;
  let rest = $state(false);
  $effect(() => {
    if (!open) {
      rest = false;
      return;
    }
    const t0 = performance.now();
    breadcrumb("settings: panel opening");
    if (typeof requestAnimationFrame === "function") {
      requestAnimationFrame(() => requestAnimationFrame(() => breadcrumb(`settings: panel painted ${Math.round(performance.now() - t0)} ms after opening`)));
    }
    const timer = setTimeout(() => {
      rest = true;
      breadcrumb(`settings: rest of the panel added ${Math.round(performance.now() - t0)} ms after opening`);
    }, REST_AFTER_MS);
    return () => clearTimeout(timer);
  });

  function handleOpenThemeSheet() {
    breadcrumb("settings: theme row tapped");
    // Sequential sheet swap — Sheet.svelte doesn't support stacking: close this
    // one, open the next. The theme sheet's Back arrow reopens this panel.
    open = false;
    themeSheetOpen = true;
  }

  function themeBack() {
    themeSheetOpen = false;
    open = true;
  }

  function handleOpenPlans() {
    breadcrumb("settings: plans tapped");
    open = false;
    void goto("/settings/premium");
  }

  function handleOpenAdvanced() {
    breadcrumb("settings: advanced settings tapped");
    open = false;
    void goto("/settings");
  }
</script>

<Sheet bind:open side="left" title="Settings" {onBack}>
  <div class="settings-list">
    <SettingsRow label="Theme" desc="Header & body background for the notes & todos list." aria-label="Open theme settings" onclick={handleOpenThemeSheet}>
      <ThemeSwatch />
    </SettingsRow>
    <SettingsRow label="Auto save" desc="Saves what you type every few seconds. Recommended.">
      <Switch
        checked={autoSaveEnabled.value}
        aria-label="Auto save"
        onCheckedChange={(v) => {
          breadcrumb(`settings: auto save ${v ? "enabled" : "disabled"}`);
          setAutoSaveEnabled(v);
        }}
      />
    </SettingsRow>
    <SettingsRow label="Note lines" desc="Ruled-paper lines under each line in the note editor.">
      <Switch
        checked={noteLinesEnabled.value}
        aria-label="Show note lines"
        onCheckedChange={(v) => {
          breadcrumb(`settings: note lines ${v ? "enabled" : "disabled"}`);
          setNoteLinesEnabled(v);
        }}
      />
    </SettingsRow>
    <h3 class="group">Text</h3>
    <NoteFontRow />
    <TextSizeRow />
    {#if rest}
      <ReadAloudQuickRows />
      <h3 class="group">Locked notes</h3>
      <PhoneUnlockRow />
      <AutoLockRow stacked />
      <AppPasswordRow />
      <SettingsRow label="Plans" desc={`${currentPlanLabel()} plan. See what each plan has.`} chevron aria-label="Open Plans" onclick={handleOpenPlans} />
      <SettingsRow
        label="Advanced settings"
        desc="Fonts, read aloud, app password and more."
        chevron
        aria-label="Open advanced settings"
        onclick={handleOpenAdvanced}
      />
    {/if}
  </div>
</Sheet>

<AppThemeSheet bind:open={themeSheetOpen} onBack={themeBack} />

<style>
  .settings-list {
    display: flex;
    flex-direction: column;
    gap: var(--space-3);
  }
  .group {
    margin: var(--space-2) 0 0;
    font-family: var(--font-sans);
    font-size: 11px;
    font-weight: 600;
    color: var(--text-lo);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
</style>
