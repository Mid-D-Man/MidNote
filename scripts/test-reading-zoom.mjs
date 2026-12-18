#!/usr/bin/env node
// Reading view sizes: the text-size rules (utils/textZoom.ts) and the two-finger pinch (utils/pinchZoom.ts). jsdom has no touch layout,
// so the gestures are tested here with stand-in touch events:
//   * two fingers that both start OFF a code block size the text; both ON a code block size the code; one on and one off does nothing
//   * the size follows the fingers, is clamped to the limits, and is remembered (onEnd) once, when the fingers lift
//   * a third finger cancels the pinch
//   node scripts/test-reading-zoom.mjs
import path from "node:path";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const lib = path.join(root, "src/lib");

const bundled = await build({
  stdin: {
    contents: `export * from "$lib/utils/pinchZoom"; export * from "$lib/utils/textZoom"; export * from "$lib/utils/codeZoom";`,
    resolveDir: root,
    sourcefile: "entry.ts",
    loader: "ts",
  },
  bundle: true,
  format: "esm",
  platform: "node",
  write: false,
  alias: { $lib: lib },
  logLevel: "silent",
});
const code = bundled.outputFiles[0].text;
const m = await import(`data:text/javascript;base64,${Buffer.from(code).toString("base64")}`);

let bad = 0;
function check(ok, text) {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${text}`);
}
const eq = (a, b) => Object.is(a, b);

// ------------------------------------------------------------------ the text-size rules
check(eq(m.TEXT_ZOOM_MIN, 0.7) && eq(m.TEXT_ZOOM_MAX, 2) && eq(m.TEXT_ZOOM_DEFAULT, 1), "limits are 70% .. 200%, normal is 100%");
check(eq(m.clampTextZoom(0.1), 0.7) && eq(m.clampTextZoom(9), 2) && eq(m.clampTextZoom(1.234), 1.23), "clamp: below the minimum, above the maximum, rounded to 2 decimals");
check(eq(m.clampTextZoom(Number.NaN), 1) && eq(m.clampTextZoom("1.5"), 1) && eq(m.clampTextZoom(undefined), 1), "clamp: not a number is the normal size");
check(eq(m.parseTextZoom(null), 1) && eq(m.parseTextZoom(""), 1) && eq(m.parseTextZoom("abc"), 1) && eq(m.parseTextZoom("1.5"), 1.5) && eq(m.parseTextZoom("50"), 2), "parse: nothing or junk is normal, a number is clamped");
check(eq(m.stepTextZoom(1, 1), 1.15) && eq(m.stepTextZoom(1, -1), 0.85), "step: one tap moves to the next size");
check(eq(m.stepTextZoom(2, 1), 2) && eq(m.stepTextZoom(0.7, -1), 0.7), "step: stops at the limits");
check(eq(m.stepTextZoom(1.2, 1), 1.3) && eq(m.stepTextZoom(1.2, -1), 1.15), "step: from between two sizes (after a pinch) goes to the next one in that direction");
check(eq(m.pinchTextZoom(1, 100, 150), 1.5) && eq(m.pinchTextZoom(1, 100, 1000), 2) && eq(m.pinchTextZoom(1, 100, 1), 0.7), "pinch maths: scaled by the distance, clamped to the limits");
check(eq(m.pinchTextZoom(1.3, 0, 50), 1.3) && eq(m.pinchTextZoom(1.3, 50, 0), 1.3), "pinch maths: a zero distance leaves the size alone");
check(m.textZoomPercent(1.15) === "115%", "percent label");

// ------------------------------------------------------------------ the gestures, with stand-in touches
function fakeNode() {
  const h = {};
  return {
    addEventListener: (t, fn) => (h[t] = fn),
    removeEventListener: (t) => delete h[t],
    fire(t, touches) {
      let prevented = false;
      h[t]?.({ touches, cancelable: true, preventDefault: () => (prevented = true) });
      return prevented;
    },
  };
}
const point = (x, y, onCode) => ({ clientX: x, clientY: y, target: { closest: (sel) => (sel === ".code-block" && onCode ? {} : null) } });
function rig(action, start) {
  const node = fakeNode();
  const log = { zooms: [], ends: 0 };
  let current = start;
  action(node, { get: () => current, onZoom: (z) => ((current = z), log.zooms.push(z)), onEnd: () => log.ends++ });
  return { node, log };
}
const pair = (gap, a, b) => [point(0, 0, a), point(gap, 0, b)];

{
  const { node, log } = rig(m.pinchOnText, 1);
  node.fire("touchstart", pair(100, false, false));
  const prevented = node.fire("touchmove", pair(150, false, false));
  node.fire("touchmove", pair(1000, false, false));
  node.fire("touchmove", pair(1, false, false));
  node.fire("touchend", []);
  check(prevented, "text pinch: moving two fingers is a zoom, not a scroll");
  check(log.zooms[0] === 1.5 && log.zooms[1] === 2 && log.zooms[2] === 0.7, `text pinch: follows the fingers and stays inside 70% .. 200% (${log.zooms.join(", ")})`);
  check(log.ends === 1, "text pinch: remembered once, when the fingers lift");
}
{
  const { node, log } = rig(m.pinchOnText, 1);
  node.fire("touchstart", pair(100, true, false));
  const prevented = node.fire("touchmove", pair(200, true, false));
  node.fire("touchend", []);
  check(log.zooms.length === 0 && !prevented && log.ends === 0, "text pinch: one finger on code and one off it does nothing");
}
{
  const { node, log } = rig(m.pinchOnText, 1);
  node.fire("touchstart", pair(100, true, true));
  node.fire("touchmove", pair(200, true, true));
  check(log.zooms.length === 0, "text pinch: two fingers on a code block do NOT size the text");
}
{
  const { node, log } = rig(m.pinchOnCode, 1);
  node.fire("touchstart", pair(100, true, true));
  node.fire("touchmove", pair(200, true, true));
  node.fire("touchend", []);
  check(log.zooms[0] === 2 && log.ends === 1, "code pinch: two fingers on a code block size the code");
}
{
  const { node, log } = rig(m.pinchOnCode, 1);
  node.fire("touchstart", pair(100, false, false));
  node.fire("touchmove", pair(200, false, false));
  check(log.zooms.length === 0, "code pinch: two fingers off the code do NOT size the code");
}
{
  const { node, log } = rig(m.pinchOnText, 1);
  node.fire("touchstart", pair(100, false, false));
  node.fire("touchstart", [point(0, 0, false), point(100, 0, false), point(50, 50, false)]);
  node.fire("touchmove", pair(200, false, false));
  check(log.zooms.length === 0, "text pinch: a third finger cancels it");
}

console.log(bad === 0 ? "\nAll reading-size checks passed." : `\n${bad} check(s) FAILED.`);
process.exit(bad === 0 ? 0 : 1);
