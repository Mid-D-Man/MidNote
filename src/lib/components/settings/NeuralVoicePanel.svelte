<script lang="ts">
  // Settings -> Read aloud -> MidNote voice: agree to the voice's terms, download it, pick one of its voices, see how fast
  // this phone makes it, read its licence, remove it. Shows nothing where the app has no such controls (a browser, an
  // older Android build). State is written from handlers, onMount and its one-second poll only.
  import { onMount } from "svelte";
  import Button from "$lib/components/ui/Button/Button.svelte";
  import { breadcrumb } from "$lib/debug/log.svelte";
  import { previewTtsVoice, ttsSettings, updateTtsSettings } from "$lib/stores/readAloud.svelte";
  import { isNeuralVoice, neuralBridge, NEURAL_VOICES, parseNeuralStatus, speedLine, type NeuralStatus } from "$lib/utils/neuralVoice";
  import { acceptVoiceTerms, VOICE_RESTRICTIONS, voiceTermsAccepted } from "$lib/utils/voiceTerms";

  const bridge = neuralBridge();
  let status = $state<NeuralStatus | null>(null);
  let asking = $state(false);
  let removing = $state(false);
  let licence = $state<string | null>(null);
  let problem = $state<string | null>(null);

  const megabytes = (n: number) => `${Math.round(n / 1048576)} MB`;
  const percent = $derived(status && status.total > 0 ? Math.min(100, Math.round((status.done / status.total) * 100)) : 0);

  function refresh() {
    if (!bridge) return;
    try {
      status = parseNeuralStatus(bridge.neuralStatus()) ?? status;
    } catch (e) {
      breadcrumb(`built-in voice: status failed (${e instanceof Error ? e.message : String(e)})`);
    }
  }

  onMount(() => {
    if (!bridge) return;
    refresh();
    const timer = setInterval(() => {
      // nothing moves by itself in the other states
      if (status?.state === "downloading" || status?.state === "installing" || status?.state === "ready") refresh();
    }, 1000);
    return () => clearInterval(timer);
  });

  function download() {
    if (!bridge) return;
    if (!voiceTermsAccepted()) {
      asking = true;
      return;
    }
    problem = bridge.neuralDownload() || null;
    breadcrumb(`built-in voice: download ${problem ?? "started"}`);
    refresh();
  }

  function agree() {
    acceptVoiceTerms();
    asking = false;
    download();
  }

  function cancel() {
    bridge?.neuralCancel();
    refresh();
  }

  function remove() {
    bridge?.neuralRemove();
    removing = false;
    licence = null;
    if (isNeuralVoice(ttsSettings.voiceId)) updateTtsSettings({ voiceId: null });
    refresh();
  }

  async function showLicence() {
    if (licence !== null) {
      licence = null;
      return;
    }
    const parts = [bridge?.neuralLicense() ?? ""];
    for (const [title, file] of [
      ["sherpa-onnx (Apache License 2.0)", "/licenses/sherpa-onnx-APACHE-2.0.txt"],
      ["ONNX Runtime (MIT License)", "/licenses/onnxruntime-MIT.txt"],
    ]) {
      try {
        const r = await fetch(file);
        if (r.ok) parts.push(`${title}\n\n${await r.text()}`);
      } catch {
        parts.push(`${title}: the text could not be read.`);
      }
    }
    licence = parts.filter(Boolean).join("\n\n————————\n\n");
  }
</script>

{#if bridge && status}
  <section class="neural">
    <h3 class="section-label">MidNote voice</h3>
    {#if status.state === "unsupported"}
      <p class="note">This build has no built-in voice.</p>
    {:else if asking}
      <p class="note strong">By downloading you agree not to use this voice:</p>
      <ol class="terms">
        {#each VOICE_RESTRICTIONS as rule, i (i)}
          <li>{rule}</li>
        {/each}
      </ol>
      <p class="note">Voice model: Supertonic 3 by Supertone, BigScience Open RAIL-M licence. The voices are computer generated.</p>
      <div class="row">
        <Button aria-label="I agree" onclick={agree}>I agree</Button>
        <Button variant="outline" aria-label="Do not agree" onclick={() => (asking = false)}>Cancel</Button>
      </div>
    {:else if status.state === "downloading"}
      <p class="note">Downloading… {status.total > 0 ? `${megabytes(status.done)} of ${megabytes(status.total)}` : ""}</p>
      <progress max="100" value={percent} aria-label="Voice download"></progress>
      <Button variant="outline" aria-label="Cancel download" onclick={cancel}>Cancel</Button>
    {:else if status.state === "installing"}
      <p class="note">Checking and unpacking…</p>
      <progress max="100" value={percent} aria-label="Voice install"></progress>
    {:else if status.state === "ready"}
      <div class="voices" role="group" aria-label="MidNote voices">
        {#each NEURAL_VOICES as v (v.id)}
          <button type="button" class="voice" class:active={ttsSettings.voiceId === v.id} aria-pressed={ttsSettings.voiceId === v.id} aria-label={`MidNote voice ${v.name}`} onclick={() => updateTtsSettings({ voiceId: v.id })}>
            {v.name}
          </button>
        {/each}
      </div>
      <p class="note">English. Works offline.</p>
      <Button variant="outline" aria-label="Play MidNote sample" disabled={!isNeuralVoice(ttsSettings.voiceId)} onclick={() => void previewTtsVoice()}>Play sample</Button>
      {#if status.stats}<p class="note" data-testid="voice-speed">{speedLine(status.stats)}</p>{/if}
      <div class="row">
        <Button variant="outline" aria-label="Voice licences" onclick={() => void showLicence()}>{licence === null ? "Licences" : "Hide licences"}</Button>
        {#if removing}
          <Button variant="outline" aria-label="Confirm remove voice" onclick={remove}>Remove</Button>
          <Button variant="outline" aria-label="Keep voice" onclick={() => (removing = false)}>Keep</Button>
        {:else}
          <Button variant="outline" aria-label="Remove voice" onclick={() => (removing = true)}>Remove voice</Button>
        {/if}
      </div>
      {#if licence !== null}<pre class="licence">{licence}</pre>{/if}
    {:else}
      <p class="note">Natural-sounding voices that work offline. About 120 MB to download.</p>
      {#if status.message}<p class="note error">{status.message}</p>{/if}
      <Button variant="outline" aria-label="Download MidNote voice" onclick={download}>Download</Button>
    {/if}
    {#if problem}<p class="note error">{problem}</p>{/if}
  </section>
{/if}

<style>
  .neural {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
  }
  .section-label {
    margin: 0;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-lo);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .note {
    margin: 0;
    font-size: 12px;
    color: var(--text-faint);
  }
  .note.strong {
    color: var(--text-hi);
  }
  .note.error {
    color: var(--danger);
  }
  .terms {
    margin: 0;
    padding: var(--space-2) var(--space-3) var(--space-2) 1.8em;
    max-height: 220px;
    overflow-y: auto;
    font-size: 12px;
    color: var(--text-hi);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
  }
  .row {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
  }
  progress {
    width: 100%;
    accent-color: var(--accent);
  }
  .voices {
    display: grid;
    grid-template-columns: repeat(2, 1fr);
    grid-auto-flow: column;
    grid-template-rows: repeat(5, auto);
    gap: 2px;
  }
  .voice {
    min-height: 44px;
    padding: 0 var(--space-3);
    text-align: left;
    background: var(--surface);
    border: 1px solid transparent;
    border-radius: var(--radius-sm);
    color: var(--text-hi);
    font-size: 14px;
    cursor: pointer;
  }
  .voice.active {
    background: var(--accent-wash);
    border-color: var(--accent);
    color: var(--accent);
  }
  .licence {
    margin: 0;
    padding: var(--space-3);
    max-height: 320px;
    overflow: auto;
    white-space: pre-wrap;
    font-size: 11px;
    color: var(--text-lo);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm);
  }
</style>
