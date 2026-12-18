// Reading view: how big the ordinary text (prose, headings, lists, quotes, tables) is drawn. One setting for the whole phone (a
// reading habit, not part of any note, and the note's own font size is never touched), changed with the A- / A+ buttons in the
// bottom bar or by pinching two fingers anywhere that is not a code block (a pinch on code sizes the code: utils/codeZoom.ts).
// Pure functions only, so every rule is testable with plain numbers; the remembered value is in stores/readingView.svelte.ts and
// the pinch gesture in pinchZoom.ts. The limits keep the text readable at the small end and on the screen at the large end.

/** The sizes A- / A+ move between. 1 is the note's own text size. */
export const TEXT_ZOOM_STEPS: readonly number[] = [0.7, 0.85, 1, 1.15, 1.3, 1.5, 1.75, 2];
export const TEXT_ZOOM_MIN = 0.7;
export const TEXT_ZOOM_MAX = 2;
export const TEXT_ZOOM_DEFAULT = 1;

/** Any number made safe: not a number -> normal size, otherwise kept between the smallest and largest size, to 2 decimals. */
export function clampTextZoom(value: unknown): number {
  const n = typeof value === "number" ? value : Number.NaN;
  if (!Number.isFinite(n)) return TEXT_ZOOM_DEFAULT;
  return Math.round(Math.min(TEXT_ZOOM_MAX, Math.max(TEXT_ZOOM_MIN, n)) * 100) / 100;
}

/** What was stored (text or nothing) as a size. Empty or unreadable -> normal size. */
export function parseTextZoom(raw: string | null | undefined): number {
  if (raw === null || raw === undefined || raw.trim() === "") return TEXT_ZOOM_DEFAULT;
  return clampTextZoom(Number(raw));
}

/** One A+ (dir 1) or A- (dir -1) tap: the next size above or below the current one, which may sit between two sizes after a pinch. */
export function stepTextZoom(current: number, dir: 1 | -1): number {
  const z = clampTextZoom(current);
  if (dir === 1) return TEXT_ZOOM_STEPS.find((s) => s > z + 0.001) ?? TEXT_ZOOM_MAX;
  return [...TEXT_ZOOM_STEPS].reverse().find((s) => s < z - 0.001) ?? TEXT_ZOOM_MIN;
}

/** The size while two fingers are moving: the size when they touched, scaled by how far apart they are now compared with then. */
export function pinchTextZoom(startZoom: number, startDistance: number, distance: number): number {
  if (!(startDistance > 0) || !(distance > 0)) return clampTextZoom(startZoom);
  return clampTextZoom(startZoom * (distance / startDistance));
}

export function textZoomPercent(zoom: number): string {
  return `${Math.round(clampTextZoom(zoom) * 100)}%`;
}
