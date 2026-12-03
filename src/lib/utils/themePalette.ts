// Bundled preset palette — themes.mdix's theme_preset(name) is only ever
// a name pointer; nothing about a preset's actual color lives in
// DixScript ("resolves by name against assets bundled in the app itself"
// per that file's own header comment). This is where that resolution
// actually happens. Solid colors only for now, per direct request —
// gradients/images-as-presets are a later addition, not this one.
//
// "none" is a real preset name (matches the schema seed data's
// Themes.theme_preset("none")), not a null/undefined theme — see
// entry.ts's NO_THEME. It resolves to `color: null`, meaning "don't
// override the surface's default background at all."
import type { CustomIcon, CustomTheme, IconRef, ThemeRef } from "$lib/types/entry";
import { builtinIconImage, builtinThemeImage } from "$lib/utils/builtinImages";
import { isHexThemeName } from "$lib/utils/colorWheel";

export interface ThemePreset {
  name: string;
  label: string;
  // Hex color, or null for "none" (no override — card/editor keeps its
  // normal --surface background).
  color: string | null;
}

export const THEME_PRESETS: ThemePreset[] = [
  { name: "none", label: "None", color: null },
  { name: "sunset", label: "Sunset", color: "#f97316" },
  { name: "ocean", label: "Ocean", color: "#0ea5e9" },
  { name: "forest", label: "Forest", color: "#22c55e" },
  { name: "berry", label: "Berry", color: "#ec4899" },
  { name: "sun", label: "Sun", color: "#eab308" },
  { name: "lavender", label: "Lavender", color: "#a78bfa" },
  { name: "slate", label: "Slate", color: "#64748b" },
];

// A preset NAME is either one of the names above or, since the colour wheel (Round AO), a colour written "#rrggbb": the
// ThemeRef is still { kind: "preset", name }, so no entry field, sync, backup or index changed for it.
export function getPresetColor(name: string): string | null {
  if (isHexThemeName(name)) return name.toLowerCase();
  return THEME_PRESETS.find((p) => p.name === name)?.color ?? null;
}

// Per-entry icon badge — a small glyph OR small uploaded image shown
// next to a note/todo's title on its card (see requested_redesign's
// "icon_per_entry"). Presets are a plain curated emoji set: emoji
// render natively and consistently across the Android system WebView
// with zero bundled assets, so there's no reason for most icons to be
// an uploaded image at all. Custom uploads exist alongside them for
// anything a preset can't cover — see storage.ts's storeCustomIconImage
// for the size cap/downscale/crop, kept much smaller than a theme
// image's since this is never more than a tiny badge (NoteCard/the todo
// row render it at 22px). This preset list is a starting curation, not
// a hard schema — add/remove entries here freely, nothing else needs to
// change to support it.
export interface IconPreset {
  name: string;
  label: string;
  // Emoji glyph, or null for "none" (matches THEME_PRESETS's "none"
  // shape — a real preset entry, not a missing/undefined icon).
  glyph: string | null;
}

export const ICON_PRESETS: IconPreset[] = [
  { name: "none", label: "None", glyph: null },
  { name: "idea", label: "Idea", glyph: "💡" },
  { name: "important", label: "Important", glyph: "⭐" },
  { name: "urgent", label: "Urgent", glyph: "🔥" },
  { name: "work", label: "Work", glyph: "💼" },
  { name: "personal", label: "Personal", glyph: "❤️" },
  { name: "home", label: "Home", glyph: "🏠" },
  { name: "study", label: "Study", glyph: "🎓" },
  { name: "shopping", label: "Shopping", glyph: "🛒" },
  { name: "money", label: "Money", glyph: "💰" },
  { name: "health", label: "Health", glyph: "🩺" },
  { name: "travel", label: "Travel", glyph: "✈️" },
  { name: "goal", label: "Goal", glyph: "🎯" },
  { name: "celebrate", label: "Celebrate", glyph: "🎉" },
];

// What a card's icon badge should actually render, resolved from an
// IconRef + the custom-icon registry — same "one small pure function,
// not three slightly-different copies" reasoning as resolveTheme below.
// Note there's no "none" branch analogous to ThemeRef's NO_THEME
// sentinel: absence is just `icon === null` directly (IconPicker's own
// "None" swatch already calls onChange(null), not a preset named
// "none" — see that component).
export type ResolvedIcon = { kind: "none" } | { kind: "preset"; glyph: string } | { kind: "custom"; dataUrl: string };

export function resolveIcon(icon: IconRef | null | undefined, customIcons: CustomIcon[]): ResolvedIcon {
  if (!icon) return { kind: "none" };
  if (icon.kind === "custom") {
    const found = customIcons.find((c) => c.id === icon.customIconId);
    // Referenced custom icon was deleted out from under this entry —
    // fall back to no icon rather than throwing or showing a broken image.
    if (found) return { kind: "custom", dataUrl: found.data };
    const built = builtinIconImage(icon.customIconId);
    return built ? { kind: "custom", dataUrl: built.src } : { kind: "none" };
  }
  const glyph = ICON_PRESETS.find((p) => p.name === icon.name)?.glyph;
  return glyph ? { kind: "preset", glyph } : { kind: "none" };
}

// Drives readable text/tag styling over an image theme, from resolveTheme's
// single "#ffffff"/"#000000" textColor call. Centralized here rather than
// duplicated in NoteCard, the todo row, and the editor headers — every
// image-themed surface derives its light/dark text hierarchy from exactly
// the same opacity levels this way, one set of numbers instead of several
// slowly drifting copies. Returns a CSS custom-property declaration
// string; consumers apply it via their own inline `style` and reference
// the variables from their own CSS (see NoteCard.svelte's
// .has-image-theme rules for the reference usage).
export function getImageTextColorVars(textColor: string): string {
  const isLight = textColor !== "#000000";
  const rgb = isLight ? "255,255,255" : "0,0,0";
  return (
    `--theme-text-hi: rgba(${rgb},0.95); ` +
    `--theme-text-mid: rgba(${rgb},0.78); ` +
    `--theme-text-lo: rgba(${rgb},0.6); ` +
    `--theme-tag-bg: rgba(${rgb},${isLight ? "0.16" : "0.12"}); ` +
    `--theme-tag-text: rgba(${rgb},${isLight ? "0.92" : "0.85"});`
  );
}

// Round AQ — a low-opacity layer laid over a page BACKGROUND image so what sits on it (search, tags, cards) stays readable. It is the
// same dark navy the app header already puts over its image (rgba(4,6,16,.35)), and the opposite, white, for art that wants dark
// text (textColor "#000000"), so it never fights the text colour getImageTextColorVars picks. Returned as a one-colour
// linear-gradient() so it can be the first of two background-image layers: `${imageScrim(c)}, url(...)`.
export const BODY_SCRIM_ALPHA = 0.35;
export function imageScrim(textColor: string, alpha: number = BODY_SCRIM_ALPHA): string {
  const rgb = textColor === "#000000" ? "255,255,255" : "4,6,16";
  const color = `rgba(${rgb},${alpha})`;
  return `linear-gradient(${color}, ${color})`;
}

// Plain #rrggbb -> rgba(...) with a given alpha. Used for the wash
// behind a themed card's text rather than painting the full preset
// color flat across the card — a full-strength preset color behind
// dark-on-light or light-on-dark text would fight readability, a light
// wash of it doesn't. Written by hand instead of relying on CSS
// color-mix() — Tauri on Android renders through the OS's system
// WebView, whose Chromium version trails what a desktop browser ships,
// so this stays on a plain rgba() string every WebView version supports.
export function hexToRgba(hex: string, alpha: number): string {
  const clean = hex.replace("#", "");
  const r = parseInt(clean.substring(0, 2), 16);
  const g = parseInt(clean.substring(2, 4), 16);
  const b = parseInt(clean.substring(4, 6), 16);
  return `rgba(${r}, ${g}, ${b}, ${alpha})`;
}

// What a card/editor should actually paint, resolved from a ThemeRef +
// the custom-theme registry. Kept as one small pure function so
// NoteCard, the todo list row, and the editor header can all resolve
// the exact same way instead of three slightly-different copies of this
// logic drifting apart.
//
// "image" always carries a textColor — either the real one computed at
// upload time (see CustomTheme.textColor's comment for why it can't be
// computed here instead), or "#ffffff" as a fallback for any custom
// theme uploaded before that field existed. That fallback deliberately
// matches what every image-themed surface already assumed unconditionally
// before this existed (NoteCard's old .has-image-theme always forced
// light text) — old uploads keep looking exactly as they already do;
// only new ones get an actually-earned answer instead of a guess.
export type ResolvedTheme = { kind: "none" } | { kind: "color"; color: string } | { kind: "image"; dataUrl: string; textColor: string };

export function resolveTheme(theme: ThemeRef | null | undefined, customThemes: CustomTheme[]): ResolvedTheme {
  if (!theme) return { kind: "none" };
  if (theme.kind === "custom") {
    const found = theme.customThemeId ? customThemes.find((c) => c.id === theme.customThemeId) : undefined;
    // Referenced custom theme was deleted out from under this entry —
    // fall back to no theme rather than throwing or showing a broken
    // image icon.
    if (found) return { kind: "image", dataUrl: found.data, textColor: found.textColor ?? "#ffffff" };
    // One of the pictures that ship with the app (utils/builtinImages.ts): `dataUrl` is then a path inside the app, which
    // every caller puts into url(...) exactly like an upload's data URL.
    const built = builtinThemeImage(theme.customThemeId);
    return built ? { kind: "image", dataUrl: built.src, textColor: built.textColor } : { kind: "none" };
  }
  const color = getPresetColor(theme.name ?? "none");
  return color ? { kind: "color", color } : { kind: "none" };
}
