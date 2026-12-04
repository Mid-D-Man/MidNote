#!/usr/bin/env node
// Round G1 — proves what the developer-tools switch (src/lib/build-info.ts, DEV_TOOLS) did to the FINISHED build in build/.
//
//   node scripts/check-dev-tools-leak.mjs off   the build was made WITHOUT VITE_DEV_TOOLS=on: none of the debug panel
//                                               may be in it (fails and lists what leaked)
//   node scripts/check-dev-tools-leak.mjs on    the build was made WITH VITE_DEV_TOOLS=on: all of it must be there
//                                               (so a "no leaks" result above can never be a check that finds nothing anywhere)
//
// It looks for strings that only the debug panel, its Settings -> Developer page and its log capture contain. If one of those
// strings is ever reworded, the "on" run fails first, which is the cue to update MARKERS below.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const mode = process.argv[2];
if (mode !== "on" && mode !== "off") {
  console.error("usage: node scripts/check-dev-tools-leak.mjs on|off");
  process.exit(2);
}

const BUILD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "build");
if (!existsSync(BUILD_DIR)) {
  console.error(`No build/ directory at ${BUILD_DIR}: run \`npm run build\` first.`);
  process.exit(2);
}

const MARKERS = [
  "No logs captured yet", // DebugPanel.svelte
  "Debug log", // DebugPanel.svelte
  "Show debug panel", // Settings -> Developer switch
  "midnote:debug-panel-visible", // the stored choice
  "Debug capture installed", // log.svelte.ts installGlobalCapture
];

function* files(dir) {
  for (const name of readdirSync(dir)) {
    const full = path.join(dir, name);
    if (statSync(full).isDirectory()) yield* files(full);
    else if (/\.(js|mjs|html|css|json)$/.test(name)) yield full;
  }
}

const found = new Map(MARKERS.map((m) => [m, []]));
for (const file of files(BUILD_DIR)) {
  const text = readFileSync(file, "utf8");
  for (const m of MARKERS) if (text.includes(m)) found.get(m).push(path.relative(BUILD_DIR, file));
}

let bad = 0;
for (const [marker, where] of found) {
  const present = where.length > 0;
  const ok = mode === "on" ? present : !present;
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${JSON.stringify(marker)}  ${present ? `in ${where.join(", ")}` : "not in the build"}`);
}

if (bad > 0) {
  console.error(
    mode === "off"
      ? `\n${bad} developer-tools string(s) leaked into a build made without VITE_DEV_TOOLS=on.`
      : `\n${bad} developer-tools string(s) missing from a build made WITH VITE_DEV_TOOLS=on (was a string reworded? update MARKERS).`,
  );
  process.exit(1);
}
console.log(`\nDeveloper tools are ${mode === "on" ? "all present" : "completely absent"} in this build, as intended.`);
