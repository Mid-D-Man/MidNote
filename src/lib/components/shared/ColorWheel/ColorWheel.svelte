<script lang="ts">
  // The colour wheel inside the theme picker (Round AO). A classic HSV disc: the angle is the hue, the distance from the middle is
  // the saturation, a Brightness slider is the value, and the colour can also be typed as hex. Nothing is applied until
  // "Use this colour" (or a recent colour) is tapped, so dragging never saves anything. The maths is in utils/colorWheel.ts.
  //
  // Pointer events on the wheel (touch-action: none keeps the page still); arrow keys move the marker for keyboard use. A finger
  // dragging on the wheel must not be read as "swipe the sheet away", so the wheel stops its touches from reaching the Sheet.
  import { untrack } from "svelte";
  import { hexToHsv, hsToPoint, hsvToHex, normalizeHex, pointToHs, type Hsv } from "$lib/utils/colorWheel";

  let {
    value,
    recent = [],
    onPick,
  }: {
    /** The colour the wheel starts on, as #rrggbb. */
    value: string;
    /** Colours used lately, newest first. */
    recent?: string[];
    onPick: (hex: string) => void;
  } = $props();

  const SIZE = 200;
  const R = SIZE / 2;

  const start = untrack(() => hexToHsv(value) ?? { h: 210, s: 0.8, v: 0.9 });
  let hsv = $state<Hsv>(start);
  let chosen = $state(untrack(() => normalizeHex(value) ?? hsvToHex(start)));
  let hexText = $state(untrack(() => normalizeHex(value) ?? hsvToHex(start)));
  let wheel = $state<HTMLButtonElement | null>(null);
  let dragging = false;

  const marker = $derived(hsToPoint(hsv.h, hsv.s, R));
  const trackStyle = $derived(`background: linear-gradient(to right, #000000, ${hsvToHex({ h: hsv.h, s: hsv.s, v: 1 })})`);

  function setHsv(next: Hsv) {
    hsv = next;
    chosen = hsvToHex(next);
    hexText = chosen;
  }

  function fromPointer(e: PointerEvent) {
    if (!wheel) return;
    const r = wheel.getBoundingClientRect();
    if (r.width === 0) return;
    const scale = SIZE / r.width; // the wheel may be drawn smaller than SIZE on a narrow screen
    const { h, s } = pointToHs((e.clientX - (r.left + r.width / 2)) * scale, (e.clientY - (r.top + r.height / 2)) * scale, R);
    setHsv({ ...hsv, h, s });
  }

  function down(e: PointerEvent) {
    dragging = true;
    try {
      wheel?.setPointerCapture(e.pointerId);
    } catch {
      /* capture is only a nicety */
    }
    fromPointer(e);
  }
  function move(e: PointerEvent) {
    if (dragging) fromPointer(e);
  }
  function up(e: PointerEvent) {
    dragging = false;
    try {
      wheel?.releasePointerCapture(e.pointerId);
    } catch {
      /* already released */
    }
  }

  function key(e: KeyboardEvent) {
    const step = e.shiftKey ? 15 : 5;
    if (e.key === "ArrowLeft") setHsv({ ...hsv, h: (hsv.h - step + 360) % 360 });
    else if (e.key === "ArrowRight") setHsv({ ...hsv, h: (hsv.h + step) % 360 });
    else if (e.key === "ArrowUp") setHsv({ ...hsv, s: Math.min(1, hsv.s + step / 100) });
    else if (e.key === "ArrowDown") setHsv({ ...hsv, s: Math.max(0, hsv.s - step / 100) });
    else return;
    e.preventDefault();
  }

  function onBrightness(e: Event) {
    setHsv({ ...hsv, v: Number((e.currentTarget as HTMLInputElement).value) / 100 });
  }

  function onHex(e: Event) {
    const text = (e.currentTarget as HTMLInputElement).value;
    hexText = text;
    const n = normalizeHex(text);
    const h = n ? hexToHsv(n) : null;
    if (n && h) {
      hsv = h;
      chosen = n;
    }
  }

  // Touches on the wheel belong to the wheel: the Sheet listens for touches on its own element to let a swipe close it.
  $effect(() => {
    const el = wheel;
    if (!el) return;
    const stop = (e: Event) => e.stopPropagation();
    el.addEventListener("touchstart", stop, { passive: true });
    el.addEventListener("touchmove", stop, { passive: true });
    return () => {
      el.removeEventListener("touchstart", stop);
      el.removeEventListener("touchmove", stop);
    };
  });
</script>

<div class="wheel-panel">
  <button
    type="button"
    class="wheel"
    bind:this={wheel}
    aria-label="Colour wheel"
    onpointerdown={down}
    onpointermove={move}
    onpointerup={up}
    onpointercancel={up}
    onkeydown={key}
  >
    <span class="disc hue"></span>
    <span class="disc dark" style={`opacity:${1 - hsv.v}`}></span>
    <span class="marker" style={`left:${R + marker.x}px; top:${R + marker.y}px; background:${chosen}`}></span>
  </button>

  <label class="slider-row">
    <span class="slider-label">Brightness</span>
    <input class="brightness" type="range" min="0" max="100" step="1" value={Math.round(hsv.v * 100)} oninput={onBrightness} aria-label="Brightness" style={trackStyle} />
  </label>

  <div class="hex-row">
    <span class="preview" style={`background:${chosen}`} aria-hidden="true"></span>
    <input class="hex" type="text" value={hexText} oninput={onHex} aria-label="Hex colour" maxlength="7" spellcheck="false" autocapitalize="off" autocomplete="off" />
    <button type="button" class="use" aria-label="Use this colour" onclick={() => onPick(chosen)}>Use this colour</button>
  </div>

  {#if recent.length > 0}
    <div class="recent-label">Recent</div>
    <div class="recent">
      {#each recent as c (c)}
        <button type="button" class="recent-swatch" style={`background:${c}`} aria-label={`Recent colour ${c}`} title={c} onclick={() => onPick(c)}></button>
      {/each}
    </div>
  {/if}
</div>

<style>
  .wheel-panel {
    display: flex;
    flex-direction: column;
    align-items: center;
    gap: var(--space-3);
    padding: var(--space-2) 0 var(--space-3);
  }
  .wheel {
    position: relative;
    width: 200px;
    height: 200px;
    max-width: 100%;
    aspect-ratio: 1;
    padding: 0;
    border: none;
    border-radius: 50%;
    background: none;
    box-shadow: 0 0 0 2px var(--hairline);
    touch-action: none;
    cursor: crosshair;
    flex-shrink: 0;
  }
  .wheel:focus-visible {
    outline: 2px solid var(--accent);
    outline-offset: 3px;
  }
  .disc {
    position: absolute;
    inset: 0;
    border-radius: 50%;
    pointer-events: none;
  }
  .hue {
    background:
      radial-gradient(circle closest-side, #ffffff, rgba(255, 255, 255, 0)),
      conic-gradient(from 0deg, #ff0000, #ffff00, #00ff00, #00ffff, #0000ff, #ff00ff, #ff0000);
  }
  .dark {
    background: #000000;
  }
  .marker {
    position: absolute;
    width: 20px;
    height: 20px;
    margin: -10px 0 0 -10px;
    border-radius: 50%;
    border: 3px solid #ffffff;
    box-shadow: 0 0 0 1.5px rgba(0, 0, 0, 0.55);
    pointer-events: none;
  }
  .slider-row {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    width: 100%;
  }
  .slider-label {
    font-size: 12px;
    color: var(--text-lo);
    flex-shrink: 0;
  }
  .brightness {
    flex: 1;
    min-width: 0;
    height: 14px;
    border-radius: 7px;
    appearance: none;
    -webkit-appearance: none;
    outline: none;
    border: 1px solid var(--hairline);
  }
  .brightness::-webkit-slider-thumb {
    -webkit-appearance: none;
    width: 22px;
    height: 22px;
    border-radius: 50%;
    background: #ffffff;
    border: 2px solid rgba(0, 0, 0, 0.55);
  }
  .brightness::-moz-range-thumb {
    width: 18px;
    height: 18px;
    border-radius: 50%;
    background: #ffffff;
    border: 2px solid rgba(0, 0, 0, 0.55);
  }
  .hex-row {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    width: 100%;
  }
  .preview {
    width: 32px;
    height: 32px;
    border-radius: 50%;
    border: 2px solid var(--hairline);
    flex-shrink: 0;
  }
  .hex {
    width: 84px;
    min-width: 0;
    padding: 6px 8px;
    font-size: 14px;
    font-family: var(--font-mono, monospace);
    color: var(--text-hi);
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-sm, 6px);
  }
  .use {
    flex: 1;
    min-width: 0;
    padding: 8px 10px;
    font-size: 13px;
    font-weight: 600;
    color: var(--bg);
    background: var(--accent);
    border: none;
    border-radius: var(--radius-sm, 6px);
    cursor: pointer;
  }
  .recent-label {
    align-self: flex-start;
    font-size: 11px;
    font-weight: 600;
    color: var(--text-lo);
    text-transform: uppercase;
    letter-spacing: 0.04em;
  }
  .recent {
    display: flex;
    flex-wrap: wrap;
    gap: var(--space-2);
    align-self: flex-start;
  }
  .recent-swatch {
    width: 30px;
    height: 30px;
    border-radius: 50%;
    border: 2px solid var(--hairline);
    padding: 0;
    cursor: pointer;
  }
</style>
