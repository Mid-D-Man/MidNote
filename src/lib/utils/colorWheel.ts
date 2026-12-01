// Round AO — the maths of the colour wheel in the theme picker. PURE (no DOM, no Svelte), so it is tested in Node and the
// component only has to read pointer positions.
//
// The wheel is the classic HSV disc: the angle round the centre is the hue (0 = the top, going clockwise), the distance from
// the centre is the saturation (0 at the middle = white, 1 at the rim), and a separate slider is the brightness (value).
export interface Hsv {
  /** 0 to 360 (360 wraps to 0) */
  h: number;
  /** 0 to 1 */
  s: number;
  /** 0 to 1 */
  v: number;
}

const HEX6 = /^#[0-9a-f]{6}$/;
export const RECENT_COLORS_MAX = 8;

const clamp = (n: number, lo: number, hi: number) => (n < lo ? lo : n > hi ? hi : n);

/** "#abc", "abc", "#AABBCC", " aabbcc " -> "#aabbcc"; anything else -> null. */
export function normalizeHex(text: unknown): string | null {
  if (typeof text !== "string") return null;
  let t = text.trim().toLowerCase();
  if (t.startsWith("#")) t = t.slice(1);
  if (/^[0-9a-f]{3}$/.test(t)) t = t.split("").map((c) => c + c).join("");
  return /^[0-9a-f]{6}$/.test(t) ? `#${t}` : null;
}

export function hsvToHex({ h, s, v }: Hsv): string {
  const hh = ((h % 360) + 360) % 360;
  const ss = clamp(s, 0, 1);
  const vv = clamp(v, 0, 1);
  const c = vv * ss;
  const x = c * (1 - Math.abs(((hh / 60) % 2) - 1));
  const m = vv - c;
  let r = 0;
  let g = 0;
  let b = 0;
  if (hh < 60) [r, g, b] = [c, x, 0];
  else if (hh < 120) [r, g, b] = [x, c, 0];
  else if (hh < 180) [r, g, b] = [0, c, x];
  else if (hh < 240) [r, g, b] = [0, x, c];
  else if (hh < 300) [r, g, b] = [x, 0, c];
  else [r, g, b] = [c, 0, x];
  const to = (n: number) => Math.round((n + m) * 255).toString(16).padStart(2, "0");
  return `#${to(r)}${to(g)}${to(b)}`;
}

export function hexToHsv(hex: string): Hsv | null {
  const n = normalizeHex(hex);
  if (!n) return null;
  const r = parseInt(n.slice(1, 3), 16) / 255;
  const g = parseInt(n.slice(3, 5), 16) / 255;
  const b = parseInt(n.slice(5, 7), 16) / 255;
  const max = Math.max(r, g, b);
  const min = Math.min(r, g, b);
  const d = max - min;
  let h = 0;
  if (d > 0) {
    if (max === r) h = 60 * (((g - b) / d) % 6);
    else if (max === g) h = 60 * ((b - r) / d + 2);
    else h = 60 * ((r - g) / d + 4);
  }
  return { h: (h + 360) % 360, s: max === 0 ? 0 : d / max, v: max };
}

/** A point relative to the wheel's centre (x right, y DOWN, in pixels) -> hue and saturation. Outside the rim = the rim. */
export function pointToHs(dx: number, dy: number, radius: number): { h: number; s: number } {
  const r = radius > 0 ? radius : 1;
  const deg = (Math.atan2(dx, -dy) * 180) / Math.PI; // clockwise from the top
  return { h: ((deg % 360) + 360) % 360, s: clamp(Math.hypot(dx, dy) / r, 0, 1) };
}

/** The inverse of pointToHs: where the marker sits (relative to the centre, y down). */
export function hsToPoint(h: number, s: number, radius: number): { x: number; y: number } {
  const a = (h * Math.PI) / 180;
  const d = clamp(s, 0, 1) * radius;
  return { x: d * Math.sin(a), y: -d * Math.cos(a) };
}

/** The saved recent colours, checked: at most RECENT_COLORS_MAX valid hex colours, newest first, each once. */
export function normalizeRecent(raw: unknown): string[] {
  if (!Array.isArray(raw)) return [];
  const out: string[] = [];
  for (const item of raw) {
    const h = normalizeHex(item);
    if (h && !out.includes(h)) out.push(h);
    if (out.length >= RECENT_COLORS_MAX) break;
  }
  return out;
}

/** A colour was used: it goes first, once. */
export function addRecent(list: string[], hex: string): string[] {
  const h = normalizeHex(hex);
  if (!h) return normalizeRecent(list);
  return normalizeRecent([h, ...list.filter((x) => x !== h)]);
}

/** Is this the name of a wheel colour in a ThemeRef ({ kind: "preset", name: "#rrggbb" })? */
export function isHexThemeName(name: unknown): name is string {
  return typeof name === "string" && HEX6.test(name);
}
