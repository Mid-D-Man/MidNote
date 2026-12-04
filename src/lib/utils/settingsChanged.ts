// Round G1 — "a synced setting (or a tag) was just changed on this phone".
//
// Settings and the tag list used to travel only inside a notes sync run, and with "Sync automatically" off (the default) nothing
// started one when a setting changed: switching automatic sync OFF, or changing text size, theme, ruled lines, a tag... stayed on
// the phone until someone happened to tap Sync now. The stamp helpers (settingsStamps.ts, tagStamps.ts) call notifySettingChanged()
// at the one place such a change is recorded; the sync store listens (stores/sync.svelte.ts) and sends the change a few seconds later.
//
// Plain TypeScript, imports nothing from the app (both stamp files stay import-loop-free), and a listener that throws never breaks
// the setter that called it.
const listeners: Array<(key: string) => void> = [];

/** Call `fn` with the key of every change recorded from now on. Returns a function that stops listening. */
export function onSettingChanged(fn: (key: string) => void): () => void {
  listeners.push(fn);
  return () => {
    const i = listeners.indexOf(fn);
    if (i >= 0) listeners.splice(i, 1);
  };
}

export function notifySettingChanged(key: string): void {
  for (const fn of listeners.slice()) {
    try {
      fn(key);
    } catch {
      /* a listener's failure must never undo or hide the change itself */
    }
  }
}
