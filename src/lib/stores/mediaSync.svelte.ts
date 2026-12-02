// Round AN — picture sync, as the rest of the app sees it. The rules are in utils/mediaSync.ts; this file wires them to this
// phone's uploaded themes and icons.
//
// A pictures sync is one more step of a notes sync (stores/sync.svelte.ts calls syncMedia() right after the settings step), so it
// follows the same switch: with "Sync automatically" off it runs when the person taps Sync now. It has its own switch,
// "Sync my pictures" in Settings -> Account, ON by default. Writes state only from handlers and callbacks, never from an $effect.
import { breadcrumb } from "$lib/debug/log.svelte";
import { customIcons, restoreCustomIcon } from "$lib/stores/customIcons.svelte";
import { customThemes, restoreCustomTheme } from "$lib/stores/customThemes.svelte";
import type { RestSyncRemote } from "$lib/online/syncRemote";
import { clearDeleted, loadDeleted } from "$lib/utils/mediaDeleted";
import { stampSetting } from "$lib/utils/settingsStamps";
import { runMediaSync, type LocalPicture, type MediaOutcome, type MediaRemote } from "$lib/utils/mediaSync";

const ON_KEY = "midnote:sync-media";

function loadOn(): boolean {
  if (typeof localStorage === "undefined") return true;
  try {
    return localStorage.getItem(ON_KEY) !== "off";
  } catch {
    return true;
  }
}

/** The person's choice. Default ON. */
export const mediaSyncPrefs = $state({ on: loadOn() });

export function setMediaSync(on: boolean): void {
  mediaSyncPrefs.on = on;
  try {
    if (on) localStorage.removeItem(ON_KEY);
    else localStorage.setItem(ON_KEY, "off");
  } catch {
    /* storage blocked: the choice holds until the app closes */
  }
  stampSetting(ON_KEY); // settings sync (Round AP): this is the newest change to it
}

/** Settings sync (Round AP): the choice may have arrived from the cloud: read it again from storage. */
export function reloadMediaSyncPref(): void {
  mediaSyncPrefs.on = loadOn();
}

export type MediaStep = MediaOutcome | { status: "off" };

function localPictures(): LocalPicture[] {
  const out: LocalPicture[] = [];
  for (const t of customThemes) out.push({ kind: "theme", id: t.id, data: t.data, width: t.width, height: t.height, textColor: t.textColor, createdAt: t.createdAt });
  for (const i of customIcons) out.push({ kind: "icon", id: i.id, data: i.data, createdAt: i.createdAt });
  return out;
}

/** Run the pictures step. Never throws; a problem here must not make a notes sync look failed. */
export async function syncMedia(remote: RestSyncRemote, opts: { pullOnly?: boolean } = {}): Promise<MediaStep> {
  if (!mediaSyncPrefs.on) return { status: "off" };
  const r: MediaRemote = { index: () => remote.mediaIndex(), fetch: (ids) => remote.mediaFetch(ids), push: (items) => remote.mediaPush(items) };
  let step: MediaOutcome;
  try {
    step = await runMediaSync(
      {
        remote: r,
        local: localPictures,
        deleted: loadDeleted,
        clearDeleted,
        add: async (p) => {
          if (p.kind === "theme") await restoreCustomTheme({ id: p.id, data: p.data, width: p.width ?? 0, height: p.height ?? 0, createdAt: p.createdAt, ...(p.textColor ? { textColor: p.textColor } : {}) });
          else await restoreCustomIcon({ id: p.id, data: p.data, createdAt: p.createdAt });
        },
      },
      opts
    );
  } catch (e) {
    step = { status: "failed", kind: "unexpected", message: e instanceof Error ? e.message.slice(0, 80) : "error" };
  }
  if (step.status === "ok") breadcrumb(`pictures sync: sent ${step.pushed}, took ${step.pulled}, ${step.full + step.tooBig} too big, ${step.unreadable} unreadable; cloud ${step.cloudCount} / ${step.cloudBytes} bytes`);
  else if (step.status === "unavailable") breadcrumb("pictures sync: not set up on the server");
  else breadcrumb(`pictures sync: failed (${step.kind}) ${step.message}`);
  return step;
}
