<script lang="ts">
  // Round AP — Settings -> Read aloud: the speed, and the voice. Only where the phone can read aloud (the Android app); the voice
  // row appears once Android's text-to-speech engine reports its voices (it may still be starting when this opens, so a few
  // tries), and lists the voices of the language of the voice in use, or of the phone. All languages, the pitch and a sample are on
  // Advanced settings -> Read aloud (the same settings). State is written from handlers and onMount only.
  import { onMount } from "svelte";
  import SettingsRow from "./SettingsRow.svelte";
  import SettingsSliderRow from "./SettingsSliderRow.svelte";
  import { ttsSettings, updateTtsSettings, loadTtsVoices, readAloudSupported } from "$lib/stores/readAloud.svelte";
  import { pickLanguage, voicesFor, RATE_RANGE } from "$lib/utils/speech";
  import type { TtsVoice } from "$lib/utils/ttsBackend";
  import { breadcrumb } from "$lib/debug/log.svelte";
  import { NEURAL_VOICES, readNeuralStatus } from "$lib/utils/neuralVoice";

  const supported = readAloudSupported();
  let voices = $state<TtsVoice[]>([]);
  let language = $state("all");
  let attempt = 0;

  const listed = $derived(voicesFor(voices, language));
  const builtIn = supported && readNeuralStatus()?.state === "ready";

  onMount(() => {
    if (!supported) return;
    const mine = ++attempt;
    void (async () => {
      for (let i = 0; i < 4; i++) {
        try {
          const r = await loadTtsVoices();
          if (mine !== attempt) return;
          if (r.voices.length > 0) {
            voices = r.voices;
            language = pickLanguage(r.voices, ttsSettings.voiceId, typeof navigator === "undefined" ? undefined : navigator.language);
            return;
          }
          if (r.ready) return; // the engine is up and has none: no voice row
        } catch (err) {
          breadcrumb(`settings: voice list failed (${err instanceof Error ? err.message : String(err)})`);
          if (mine !== attempt) return;
        }
        await new Promise((res) => setTimeout(res, 700));
        if (mine !== attempt) return;
      }
    })();
    return () => {
      attempt++;
    };
  });

  function handleVoice(e: Event) {
    const id = (e.currentTarget as HTMLSelectElement).value;
    breadcrumb(`settings: read aloud voice -> ${id === "" ? "default" : id}`);
    updateTtsSettings({ voiceId: id === "" ? null : id });
  }
</script>

{#if supported}
  <SettingsSliderRow
    label="Read aloud speed"
    valueText={`${ttsSettings.rate.toFixed(1)}×`}
    min={RATE_RANGE.min}
    max={RATE_RANGE.max}
    step={0.1}
    value={ttsSettings.rate}
    aria-label="Read aloud speed"
    onInput={(n) => updateTtsSettings({ rate: n })}
  />
  {#if voices.length > 0 || builtIn}
    <SettingsRow label="Read aloud voice" desc="More languages in Advanced settings." stacked>
      <select class="pick" aria-label="Read aloud voice" value={ttsSettings.voiceId ?? ""} onchange={handleVoice}>
        <option value="">Default voice</option>
        {#if builtIn}
          <optgroup label="MidNote voices">
            {#each NEURAL_VOICES as v (v.id)}
              <option value={v.id}>MidNote {v.name}</option>
            {/each}
          </optgroup>
        {/if}
        {#each listed as v (v.id)}
          <option value={v.id}>{v.name}</option>
        {/each}
      </select>
    </SettingsRow>
  {/if}
{/if}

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
