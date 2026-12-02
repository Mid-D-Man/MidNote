<script lang="ts">
  // Round AP — Settings -> "Note font": the default font of the note editor (the same choice as Advanced settings -> Fonts, which
  // is also where fonts are imported). The built-in fonts plus the ones the person imported. State is written from handlers only.
  import SettingsRow from "./SettingsRow.svelte";
  import { customFonts } from "$lib/stores/customFonts.svelte";
  import { noteFont, setNoteFont } from "$lib/stores/settings.svelte";
  import { fontOptions, matchOption } from "$lib/utils/fonts";
  import { breadcrumb } from "$lib/debug/log.svelte";

  const options = $derived(fontOptions(customFonts.map((f) => f.name)));
  const selectedKey = $derived(matchOption(options, noteFont.value)?.key ?? "default");

  function handleChange(e: Event) {
    const key = (e.currentTarget as HTMLSelectElement).value;
    const option = options.find((o) => o.key === key);
    if (!option) return;
    breadcrumb(`settings: note font -> ${option.label}`);
    setNoteFont(option.family);
  }
</script>

<SettingsRow label="Note font" desc="The font notes start with." stacked>
  <select class="pick" aria-label="Note font" value={selectedKey} onchange={handleChange}>
    {#each options as option (option.key)}
      <option value={option.key}>{option.label}</option>
    {/each}
  </select>
</SettingsRow>

<style>
  .pick {
    flex-shrink: 0;
    width: 100%;
    height: 40px;
    padding: 0 var(--space-2);
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
    color: var(--text-hi);
    font-size: 13px;
  }
</style>
