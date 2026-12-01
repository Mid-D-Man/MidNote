// Round AN — the pictures (uploaded themes and icons) deleted on THIS phone whose delete the cloud may not know yet.
// One localStorage value, per phone, never synced: { "<picture id>": "theme" | "icon" }. utils/mediaSync.ts tells the cloud on the
// next sync and then clears the ids. Never throws (storage can be blocked); the rules for what is kept are normalizeDeleted's.
import { SAFE_MEDIA_ID, normalizeDeleted, type MediaKind } from "$lib/utils/mediaSync";

export const MEDIA_DELETED_KEY = "midnote:media-deleted";

export function loadDeleted(): Record<string, MediaKind> {
  try {
    const raw = localStorage.getItem(MEDIA_DELETED_KEY);
    return raw ? normalizeDeleted(JSON.parse(raw)) : {};
  } catch {
    return {};
  }
}

function save(map: Record<string, MediaKind>): void {
  try {
    if (Object.keys(map).length === 0) localStorage.removeItem(MEDIA_DELETED_KEY);
    else localStorage.setItem(MEDIA_DELETED_KEY, JSON.stringify(map));
  } catch {
    /* storage full or blocked: the cloud copy of this picture simply stays until the next delete */
  }
}

/** A picture was deleted here. */
export function markPictureDeleted(kind: MediaKind, id: string): void {
  if (!SAFE_MEDIA_ID.test(id)) return;
  const map = loadDeleted();
  delete map[id]; // re-added at the end, so the newest deletes are the ones kept if the list is ever cut
  map[id] = kind;
  save(normalizeDeleted(map));
}

/** The cloud knows about these deletes now (or had nothing to delete). */
export function clearDeleted(ids: string[]): void {
  const map = loadDeleted();
  let changed = false;
  for (const id of ids) {
    if (Object.prototype.hasOwnProperty.call(map, id)) {
      delete map[id];
      changed = true;
    }
  }
  if (changed) save(map);
}
