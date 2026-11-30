// Auto save: while an editor is open it saves what was typed every few seconds, so a crash or a flat battery does not lose it. The
// editors also save when they are left, put in the background, or a page is switched; that does not change and does not depend on this.
// The Auto save switch (quick Settings, on by default) only controls the timed save.

/** How often the editors look for something to save while they are open. */
export const AUTOSAVE_MS = 3000;

/**
 * Is there something to save now? Only when Auto save is on, the entry is not open on a session unlock of a LOCKED entry (saving that
 * would write its readable text to the phone while it is open), and it differs from what was saved last.
 */
export function autosaveDue(o: { enabled: boolean; relocking: boolean; saved: string | null; now: string }): boolean {
  if (!o.enabled || o.relocking) return false;
  if (o.now === "") return false; // unreadable: do not write guesses
  return o.saved !== o.now;
}
