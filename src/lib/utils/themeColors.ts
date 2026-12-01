// Round AO — the colours picked on the wheel lately, kept per phone (localStorage, never synced). Never throws.
import { addRecent, normalizeRecent } from "$lib/utils/colorWheel";

export const RECENT_COLORS_KEY = "midnote:recent-theme-colors";

export function loadRecentColors(): string[] {
  try {
    const raw = localStorage.getItem(RECENT_COLORS_KEY);
    return raw ? normalizeRecent(JSON.parse(raw)) : [];
  } catch {
    return [];
  }
}

/** Remember a colour that was just used; returns the new list. */
export function rememberColor(hex: string): string[] {
  const next = addRecent(loadRecentColors(), hex);
  try {
    localStorage.setItem(RECENT_COLORS_KEY, JSON.stringify(next));
  } catch {
    /* storage full or blocked: the list just isn't kept */
  }
  return next;
}
