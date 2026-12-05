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

  function handleOpenPremium() {
    breadcrumb("settings: premium tapped");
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
    <ReadAloudQuickRows />
    <h3 class="group">Locked notes</h3>
    <PhoneUnlockRow />
    <AutoLockRow stacked />
    <AppPasswordRow />
    <SettingsRow label="Premium" desc={`${currentPlanLabel()} plan. See what each plan has.`} chevron aria-label="Open Premium" onclick={handleOpenPremium} />
    <SettingsRow
      label="Advanced settings"
      desc="Fonts, read aloud, app password and more."
      chevron
      aria-label="Open advanced settings"
      onclick={handleOpenAdvanced}
    />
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
