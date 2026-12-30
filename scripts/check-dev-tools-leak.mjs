#!/usr/bin/env node
// Rounds G1 + G2 — proves what the two build switches (src/lib/build-info.ts) did to the FINISHED build in build/:
//   DEV_TOOLS     VITE_DEV_TOOLS=on   the debug panel, Settings -> Developer, the log capture
//   PAYMENTS_TEST VITE_PAYMENTS=test  the test purchase (Gold or Platinum with no payment) and its server call
//
//   node scripts/check-dev-tools-leak.mjs off                  the build was made WITHOUT the dev-tools switch (payments: also off)
//   node scripts/check-dev-tools-leak.mjs on                   made WITH VITE_DEV_TOOLS=on (payments: off)
//   node scripts/check-dev-tools-leak.mjs dev=on payments=on   say each one: dev=on|off  payments=on|off (either may be left out = off)
//
// For a switch that is OFF none of its strings may be in the build (fails and lists what leaked). For a switch that is ON all of them
// must be (so a "no leaks" result can never be a check that finds nothing anywhere). If a string is ever reworded the "on" run fails
// first, which is the cue to update MARKERS below.
import { existsSync, readdirSync, readFileSync, statSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const modes = { dev: "off", payments: "off" };
for (const arg of process.argv.slice(2)) {
  const m = /^(?:(dev|payments)=)?(on|off)$/.exec(arg);
  if (!m) {
    console.error("usage: node scripts/check-dev-tools-leak.mjs [on|off] [dev=on|off] [payments=on|off]");
    process.exit(2);
  }
  modes[m[1] ?? "dev"] = m[2];
}

const BUILD_DIR = path.join(path.dirname(fileURLToPath(import.meta.url)), "..", "build");
if (!existsSync(BUILD_DIR)) {
  console.error(`No build/ directory at ${BUILD_DIR}: run \`npm run build\` first.`);
  process.exit(2);
}

const GROUPS = {
  dev: [
    "No logs captured yet", // DebugPanel.svelte
    "Debug log", // DebugPanel.svelte
    "Show debug panel", // Settings -> Developer switch
    "midnote:debug-panel-visible", // the stored choice
    "Debug capture installed", // log.svelte.ts installGlobalCapture
    "Alarms the phone holds", // ReminderDiagnostics.svelte
  ],
  payments: [
    "midnote_test_set_plan", // the server call that switches the plan with no payment (utils/purchase.ts)
    "Test mode: no payment is taken", // the test provider's notice
  ],
};
const MARKERS = [...GROUPS.dev, ...GROUPS.payments];
const groupOf = (marker) => (GROUPS.dev.includes(marker) ? "dev" : "payments");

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

let leaked = 0;
let missing = 0;
for (const [marker, where] of found) {
  const group = groupOf(marker);
  const present = where.length > 0;
  const ok = modes[group] === "on" ? present : !present;
  if (!ok) (present ? leaked++ : missing++);
  console.log(`${ok ? "ok  " : "FAIL"}  [${group}=${modes[group]}]  ${JSON.stringify(marker)}  ${present ? `in ${where.join(", ")}` : "not in the build"}`);
}

if (leaked > 0 || missing > 0) {
  if (leaked > 0) console.error(`\n${leaked} string(s) leaked into a build made with that switch OFF (VITE_DEV_TOOLS / VITE_PAYMENTS).`);
  if (missing > 0) console.error(`\n${missing} string(s) missing from a build made with that switch ON (was a string reworded? update MARKERS).`);
  process.exit(1);
}
console.log(`\nDeveloper tools are ${modes.dev === "on" ? "all present" : "completely absent"} and test purchases are ${modes.payments === "on" ? "all present" : "completely absent"} in this build, as intended.`);
