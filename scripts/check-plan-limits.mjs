#!/usr/bin/env node
// Round G2 — the cloud picture limits live in TWO places that must agree: LIMITS in src/lib/utils/plan.ts (what the Premium screen
// shows) and midnote_push_media in supabase/midnote-010-test-purchases.sql (what the server enforces). A screen that promises 100
// pictures while the server stops at 40 is the kind of drift nobody notices until a person hits it. This reads both and fails if the
// numbers differ.   node scripts/check-plan-limits.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ts = readFileSync(path.join(root, "src/lib/utils/plan.ts"), "utf8");
const sql = readFileSync(path.join(root, "supabase/midnote-010-test-purchases.sql"), "utf8");

function fromTs(plan) {
  const m = new RegExp(`${plan}:\\s*\\{[^}]*?cloudPictures:\\s*\\{\\s*items:\\s*(\\d+),\\s*bytes:\\s*(\\d+)\\s*\\}`).exec(ts);
  if (!m) throw new Error(`could not find cloudPictures for "${plan}" in plan.ts`);
  return { items: Number(m[1]), bytes: Number(m[2]) };
}

// the SQL: `if v_plan in ('premium', 'owner') then max_items := A; max_bytes := B; else max_items := C; max_bytes := D; end if;`
const s = /if v_plan in \('premium', 'owner'\) then\s*max_items := (\d+);\s*max_bytes := (\d+);\s*else\s*max_items := (\d+);\s*max_bytes := (\d+);/.exec(sql);
if (!s) {
  console.error("FAIL: could not find the plan-aware limits in midnote_push_media (supabase/midnote-010-test-purchases.sql). Did its shape change?");
  process.exit(1);
}
const server = { premium: { items: Number(s[1]), bytes: Number(s[2]) }, free: { items: Number(s[3]), bytes: Number(s[4]) } };

let bad = 0;
for (const [plan, want] of [["free", server.free], ["premium", server.premium], ["owner", server.premium]]) {
  const have = fromTs(plan);
  const ok = have.items === want.items && have.bytes === want.bytes;
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${plan.padEnd(8)} plan.ts ${have.items} pictures / ${have.bytes} bytes   server ${want.items} pictures / ${want.bytes} bytes`);
}
if (bad) {
  console.error(`\n${bad} plan(s) differ between plan.ts and the server SQL: make them the same (and re-run the SQL if you changed it).`);
  process.exit(1);
}
console.log("\nThe Premium screen's cloud picture numbers match the server's.");
