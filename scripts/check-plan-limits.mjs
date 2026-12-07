#!/usr/bin/env node
// Round G2/G3/G4 — the plan limits live in TWO places that must agree: LIMITS in src/lib/utils/plan.ts (what the Premium screen shows)
// and the server's own SQL (what is actually enforced):
//   * cloud pictures      midnote_push_media          in supabase/midnote-010-test-purchases.sql
//   * AI credit multiple  midnote_ai_plan_limits rows in supabase/midnote-011-ai-plans.sql
//   * cloud entries       midnote_cloud_limits        in supabase/midnote-012-cloud-limits.sql (items and bytes)
// A screen that promises 100 pictures while the server stops at 40 is the kind of drift nobody notices until a person hits it. This
// reads both and fails if the numbers differ.   node scripts/check-plan-limits.mjs
import { readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
const ts = readFileSync(path.join(root, "src/lib/utils/plan.ts"), "utf8");
const sql = readFileSync(path.join(root, "supabase/midnote-010-test-purchases.sql"), "utf8");
const sqlAi = readFileSync(path.join(root, "supabase/midnote-011-ai-plans.sql"), "utf8");
const sqlCloud = readFileSync(path.join(root, "supabase/midnote-012-cloud-limits.sql"), "utf8");

function fromTs(plan) {
  const m = new RegExp(`${plan}:\\s*\\{[^}]*?cloudPictures:\\s*\\{\\s*items:\\s*(\\d+),\\s*bytes:\\s*(\\d+)\\s*\\}`).exec(ts);
  if (!m) throw new Error(`could not find cloudPictures for "${plan}" in plan.ts`);
  return { items: Number(m[1]), bytes: Number(m[2]) };
}

function aiFromTs(plan) {
  const m = new RegExp(`^\\s*${plan}:\\s*\\{[^\\n]*?aiCredits:\\s*(\\d+)\\b`, "m").exec(ts);
  if (!m) throw new Error(`could not find aiCredits for "${plan}" in plan.ts`);
  return Number(m[1]);
}

function entriesFromTs(plan) {
  const m = new RegExp(`^\\s*${plan}:\\s*\\{[^\\n]*?cloudEntries:\\s*\\{\\s*items:\\s*(\\d+),\\s*bytes:\\s*(\\d+)\\s*\\}`, "m").exec(ts);
  if (!m) throw new Error(`could not find cloudEntries for "${plan}" in plan.ts`);
  return { items: Number(m[1]), bytes: Number(m[2]) };
}

let bad = 0;

// ---- cloud pictures. The SQL: `if v_plan in ('premium', 'owner') then max_items := A; max_bytes := B; else max_items := C; max_bytes := D; end if;`
const s = /if v_plan in \('premium', 'owner'\) then\s*max_items := (\d+);\s*max_bytes := (\d+);\s*else\s*max_items := (\d+);\s*max_bytes := (\d+);/.exec(sql);
if (!s) {
  console.error("FAIL: could not find the plan-aware limits in midnote_push_media (supabase/midnote-010-test-purchases.sql). Did its shape change?");
  process.exit(1);
}
const server = { premium: { items: Number(s[1]), bytes: Number(s[2]) }, free: { items: Number(s[3]), bytes: Number(s[4]) } };

for (const [plan, want] of [["free", server.free], ["premium", server.premium], ["owner", server.premium]]) {
  const have = fromTs(plan);
  const ok = have.items === want.items && have.bytes === want.bytes;
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${plan.padEnd(8)} plan.ts ${have.items} pictures / ${have.bytes} bytes   server ${want.items} pictures / ${want.bytes} bytes`);
}

// ---- AI credits. The SQL: `insert into public.midnote_ai_plan_limits (plan, multiplier) values ('free', 1), ('premium', 3), ('owner', 3)`
const ins = /insert into public\.midnote_ai_plan_limits \(plan, multiplier\) values([^;]*?)\bon conflict/is.exec(sqlAi);
if (!ins) {
  console.error("FAIL: could not find the plan multipliers in supabase/midnote-011-ai-plans.sql (insert into public.midnote_ai_plan_limits ...). Did its shape change?");
  process.exit(1);
}
const aiServer = {};
for (const m of ins[1].matchAll(/\('(\w+)',\s*(\d+)\)/g)) aiServer[m[1]] = Number(m[2]);
for (const plan of ["free", "premium", "owner"]) {
  const have = aiFromTs(plan);
  const want = aiServer[plan];
  const ok = have === want;
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${plan.padEnd(8)} plan.ts AI credits x${have}   server x${want}`);
}
// ---- cloud entries. The SQL: `select case when p_plan in ('premium', 'owner') then 5000 else 500 end, case when p_plan in ('premium', 'owner') then 104857600::bigint else 10485760::bigint end`
const ce = /case when p_plan in \('premium', 'owner'\) then (\d+) else (\d+) end,\s*case when p_plan in \('premium', 'owner'\) then (\d+)::bigint else (\d+)::bigint end/.exec(sqlCloud);
if (!ce) {
  console.error("FAIL: could not find the limits in midnote_cloud_limits (supabase/midnote-012-cloud-limits.sql). Did its shape change?");
  process.exit(1);
}
const entriesServer = { premium: { items: Number(ce[1]), bytes: Number(ce[3]) }, free: { items: Number(ce[2]), bytes: Number(ce[4]) } };
for (const [plan, want] of [["free", entriesServer.free], ["premium", entriesServer.premium], ["owner", entriesServer.premium]]) {
  const have = entriesFromTs(plan);
  const ok = have.items === want.items && have.bytes === want.bytes;
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${plan.padEnd(8)} plan.ts ${have.items} cloud items / ${have.bytes} bytes   server ${want.items} cloud items / ${want.bytes} bytes`);
}

if (aiFromTs("free") !== 1) {
  bad++;
  console.log("FAIL  free      AI credits must be x1: free is exactly today's numbers");
}

if (bad) {
  console.error(`\n${bad} check(s) differ between plan.ts and the server SQL: make them the same (and re-run the SQL if you changed it).`);
  process.exit(1);
}
console.log("\nThe Premium screen's cloud picture, cloud item and AI numbers match the server's.");
