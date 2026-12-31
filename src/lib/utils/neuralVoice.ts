// The built-in voice (Supertonic 3) as the page sees it: its pack on the phone (NeuralPack.kt), reached through
// window.MidNoteReader. A voice id "supertonic:N" handed to the reading service is spoken by it.
// Plain TypeScript, no runes: tested in Node.

export const NEURAL_PREFIX = "supertonic:";
/** Shorter pieces than for the phone's voices: nothing is heard until a whole piece has been made. */
export const NEURAL_PIECE_CHARS = 160;

/** Speakers 0-4 of the pack are female, 5-9 male. */
export const NEURAL_VOICES = Array.from({ length: 10 }, (_, i) => ({ id: `${NEURAL_PREFIX}${i}`, name: i < 5 ? `Female ${i + 1}` : `Male ${i - 4}` }));

export const isNeuralVoice = (id: string | null | undefined): boolean => typeof id === "string" && id.startsWith(NEURAL_PREFIX);

export type NeuralState = "unsupported" | "none" | "downloading" | "installing" | "ready" | "failed";
export type NeuralStats = { loadMs: number; synthMs: number; audioMs: number };
export type NeuralStatus = { state: NeuralState; done: number; total: number; message: string | null; stats: NeuralStats | null };

export interface NeuralBridge {
  neuralStatus(): string;
  neuralDownload(): string;
  neuralCancel(): void;
  neuralRemove(): void;
  neuralLicense(): string;
}

const STATES: readonly string[] = ["unsupported", "none", "downloading", "installing", "ready", "failed"];
const count = (n: unknown) => (typeof n === "number" && Number.isFinite(n) && n >= 0 ? n : 0);

export function parseNeuralStatus(raw: unknown): NeuralStatus | null {
  if (typeof raw !== "string") return null;
  let o: Record<string, unknown>;
  try {
    o = JSON.parse(raw);
  } catch {
    return null;
  }
  if (!o || typeof o !== "object" || typeof o.state !== "string" || !STATES.includes(o.state)) return null;
  const s = o.stats as Record<string, unknown> | null | undefined;
  return {
    state: o.state as NeuralState,
    done: count(o.done),
    total: count(o.total),
    message: typeof o.message === "string" ? o.message : null,
    stats: s && typeof s === "object" && count(s.audioMs) > 0 ? { loadMs: count(s.loadMs), synthMs: count(s.synthMs), audioMs: count(s.audioMs) } : null,
  };
}

/** The pack controls of this build, or null (a browser, desktop, an Android build from before the built-in voice). */
export function neuralBridge(): NeuralBridge | null {
  const b = ((globalThis as { __midnoteNativeReader?: unknown }).__midnoteNativeReader ?? (typeof window !== "undefined" ? window.MidNoteReader : undefined)) as
    | Record<string, unknown>
    | undefined;
  if (!b) return null;
  for (const m of ["neuralStatus", "neuralDownload", "neuralCancel", "neuralRemove", "neuralLicense"]) if (typeof b[m] !== "function") return null;
  return b as unknown as NeuralBridge;
}

export function readNeuralStatus(): NeuralStatus | null {
  const bridge = neuralBridge();
  if (!bridge) return null;
  try {
    return parseNeuralStatus(bridge.neuralStatus());
  } catch {
    return null;
  }
}

/** Says whether this phone keeps up: the time to make the last sentence against the time it takes to hear it. */
export function speedLine(s: NeuralStats): string {
  const secs = (ms: number) => `${(ms / 1000).toFixed(1)} s`;
  const slow = s.synthMs > s.audioMs ? " Slower than speech: expect pauses." : "";
  return `Last sentence: ${secs(s.audioMs)} of speech, made in ${secs(s.synthMs)}. Voice loaded in ${secs(s.loadMs)}.${slow}`;
}
