// Round AO — the pictures that come WITH the app: header themes, page backgrounds and icon badges, drawn once and shipped in
// static/assets/. They are not the person's uploads: they are never stored in the theme/icon registries, never synced, never
// in a backup and never count against any picture limit. A note, todo or board points at one the same way it points at an
// upload ({kind:"custom", customThemeId} / {kind:"custom", customIconId}) with an id that starts with "builtin-", and
// themePalette.ts's resolveTheme / resolveIcon look those ids up HERE. No new entry field, so nothing in sync, backup or the
// Rust index changes. (A phone running an older MidNote simply shows no theme for such a note.)
//
// THE ART IS PLACEHOLDER (made up, simple shapes). To use real art: save the file in static/assets/<folder>/ under the same
// name, or change that item's file name below (jpg / png / webp / svg all work). To add one: add a line to the list.
// textColor is the text colour that reads on that picture ("#ffffff" on dark art, "#000000" on light art).
export type BuiltinKind = "theme" | "background" | "icon";

export const BUILTIN_PREFIX = "builtin-";

export interface BuiltinImage {
  id: string;
  kind: BuiltinKind;
  label: string;
  /** Where the picture is served from (a path inside the app). */
  src: string;
  textColor: "#ffffff" | "#000000";
}

type Row = [slug: string, label: string, textColor: "#ffffff" | "#000000", file?: string];

function make(kind: BuiltinKind, folder: string, rows: Row[]): BuiltinImage[] {
  return rows.map(([slug, label, textColor, file]) => ({ id: `${BUILTIN_PREFIX}${kind}-${slug}`, kind, label, src: `/assets/${folder}/${file ?? `${slug}.svg`}`, textColor }));
}

/** Header themes: wide pictures behind the card and the top bar. */
export const BUILTIN_THEMES: BuiltinImage[] = make("theme", "themes", [
  ["dusk", "Dusk", "#ffffff"],
  ["mint", "Mint", "#000000"],
  ["midnight", "Midnight", "#ffffff"],
  ["paper", "Paper", "#000000"],
  ["waves", "Waves", "#ffffff"],
  ["sprinkle", "Sprinkle", "#000000"],
]);

/** Page backgrounds: tall pictures behind the body of a note or todo, and the landing page. */
export const BUILTIN_BACKGROUNDS: BuiltinImage[] = make("background", "backgrounds", [
  ["blueprint", "Blueprint", "#ffffff"],
  ["dots", "Dots", "#000000"],
  ["stripes", "Stripes", "#000000"],
  ["night-sky", "Night sky", "#ffffff", "night-sky.svg"],
  ["linen", "Linen", "#000000"],
  ["aurora", "Aurora", "#ffffff"],
]);

/** Icon badges (small, transparent). textColor is not used for icons. */
export const BUILTIN_ICONS: BuiltinImage[] = make("icon", "icons", [
  ["star", "Star", "#ffffff"],
  ["heart", "Heart", "#ffffff"],
  ["leaf", "Leaf", "#ffffff"],
  ["bolt", "Bolt", "#ffffff"],
  ["moon", "Moon", "#ffffff"],
  ["cloud", "Cloud", "#ffffff"],
  ["flame", "Flame", "#ffffff"],
  ["flag", "Flag", "#ffffff"],
  ["gem", "Gem", "#ffffff"],
  ["bookmark", "Bookmark", "#ffffff"],
  ["key", "Key", "#ffffff"],
  ["sun", "Sun", "#ffffff"],
]);

const BY_ID = new Map<string, BuiltinImage>();
for (const b of [...BUILTIN_THEMES, ...BUILTIN_BACKGROUNDS, ...BUILTIN_ICONS]) BY_ID.set(b.id, b);

export function isBuiltinId(id: unknown): boolean {
  return typeof id === "string" && BY_ID.has(id);
}

/** A built-in header theme or page background by id (what a ThemeRef points at), else null. */
export function builtinThemeImage(id: string | null | undefined): BuiltinImage | null {
  if (typeof id !== "string") return null;
  const b = BY_ID.get(id);
  return b && b.kind !== "icon" ? b : null;
}

/** A built-in icon by id (what an IconRef points at), else null. */
export function builtinIconImage(id: string | null | undefined): BuiltinImage | null {
  if (typeof id !== "string") return null;
  const b = BY_ID.get(id);
  return b && b.kind === "icon" ? b : null;
}
