#!/usr/bin/env node
// Round G2/G3/G4/G6 — the plan limits live in TWO places that must agree: LIMITS in src/lib/utils/plan.ts (what the Plans screen shows)
// and the server's own SQL (what is actually enforced). Since the tiers round (Free / Gold / Platinum / Owner) all of it is in ONE file:
//   supabase/midnote-013-tiers.sql
//   * cloud pictures      midnote_push_media          (items and bytes per plan)
//   * AI credit multiple  midnote_ai_plan_limits rows (free 1, gold, platinum, owner)
//   * cloud entries       midnote_cloud_limits        (items and bytes per plan)
//   * the plan names the midnote_plans / midnote_ai_plan_limits constraints accept
// A screen that promises 150 pictures while the server stops at 40 is the kind of drift nobody notices until a person hits it. This
// loads plan.ts (the real file, not a copy of its numbers) and fails if the numbers differ.   node scripts/check-plan-limits.mjs
import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";
import ts from "typescript";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");
// The SQL is run by hand in the Supabase editor and is delivered as its own file, so it may or may not be committed in supabase/. When it
// is there its numbers are compared with plan.ts; when it is not, that comparison is skipped LOUDLY (never silently) and the checks that
// only need plan.ts still run. Put midnote-013-tiers.sql in supabase/ to get the full comparison.
const sqlPath = path.join(root, "supabase/midnote-013-tiers.sql");
const sql = existsSync(sqlPath) ? readFileSync(sqlPath, "utf8") : null;

// plan.ts has no runtime imports (the one import is a type), so it can be loaded as it is once the types are stripped
const planTs = readFileSync(path.join(root, "src/lib/utils/plan.ts"), "utf8");
const js = ts.transpileModule(planTs, { compilerOptions: { module: ts.ModuleKind.ESNext, target: ts.ScriptTarget.ES2022 } }).outputText;
const { LIMITS, PAID_PLANS } = await import(`data:text/javascript;base64,${Buffer.from(js).toString("base64")}`);

const PLANS = ["free", "gold", "platinum", "owner"];
let bad = 0;
function report(ok, text) {
  if (!ok) bad++;
  console.log(`${ok ? "ok  " : "FAIL"}  ${text}`);
}
function must(re, what) {
  const m = re.exec(sql);
  if (!m) {
    console.error(`FAIL: could not find ${what} in supabase/midnote-013-tiers.sql. Did its shape change?`);
    process.exit(1);
  }
  return m;
}

if (sql) {
  // ---- cloud pictures. The SQL: `if v_plan in ('platinum', 'owner') then max_items := A; max_bytes := B; elsif v_plan = 'gold' then ... else ... end if;`
  const pic = must(
    /if v_plan in \('platinum', 'owner'\) then\s*max_items := (\d+);\s*max_bytes := (\d+);\s*elsif v_plan = 'gold' then\s*max_items := (\d+);\s*max_bytes := (\d+);\s*else\s*max_items := (\d+);\s*max_bytes := (\d+);/,
    "the plan-aware limits in midnote_push_media",
  );
  const picServer = {
    platinum: { items: Number(pic[1]), bytes: Number(pic[2]) },
    gold: { items: Number(pic[3]), bytes: Number(pic[4]) },
    free: { items: Number(pic[5]), bytes: Number(pic[6]) },
  };
  picServer.owner = picServer.platinum;
  for (const plan of PLANS) {
    const have = LIMITS[plan].cloudPictures;
    const want = picServer[plan];
    report(have.items === want.items && have.bytes === want.bytes, `${plan.padEnd(9)} plan.ts ${have.items} pictures / ${have.bytes} bytes   server ${want.items} pictures / ${want.bytes} bytes`);
  }

  // ---- AI credits. The SQL: `insert into public.midnote_ai_plan_limits (plan, multiplier) values ('free', 1), ('gold', 2), ...  on conflict`
  const ins = must(/insert into public\.midnote_ai_plan_limits \(plan, multiplier\) values([^;]*?)\bon conflict/is, "the plan multipliers (insert into public.midnote_ai_plan_limits ...)");
  const aiServer = {};
  for (const m of ins[1].matchAll(/\('(\w+)',\s*(\d+)\)/g)) aiServer[m[1]] = Number(m[2]);
  for (const plan of PLANS) {
    report(LIMITS[plan].aiCredits === aiServer[plan], `${plan.padEnd(9)} plan.ts AI credits x${LIMITS[plan].aiCredits}   server x${aiServer[plan]}`);
  }
  // the owner's multiplier is also moved by hand when it was still the old default: it must end up the same as the SQL's insert above
  report(/update public\.midnote_ai_plan_limits set multiplier = (\d+)[^;]*where plan = 'owner'/i.exec(sql)?.[1] === String(aiServer.owner), "owner   the 'move the old owner x3' update lands on the same number as the insert");

  // ---- cloud entries. The SQL: `select case when p_plan in ('platinum', 'owner') then A when p_plan = 'gold' then B else C end, case ... then D::bigint when ... then E::bigint else F::bigint end`
  const ce = must(
    /case when p_plan in \('platinum', 'owner'\) then (\d+) when p_plan = 'gold' then (\d+) else (\d+) end,\s*case when p_plan in \('platinum', 'owner'\) then (\d+)::bigint when p_plan = 'gold' then (\d+)::bigint else (\d+)::bigint end/,
    "the limits in midnote_cloud_limits",
  );
  const entriesServer = {
    platinum: { items: Number(ce[1]), bytes: Number(ce[4]) },
    gold: { items: Number(ce[2]), bytes: Number(ce[5]) },
    free: { items: Number(ce[3]), bytes: Number(ce[6]) },
  };
  entriesServer.owner = entriesServer.platinum;
  for (const plan of PLANS) {
    const have = LIMITS[plan].cloudEntries;
    const want = entriesServer[plan];
    report(have.items === want.items && have.bytes === want.bytes, `${plan.padEnd(9)} plan.ts ${have.items} cloud items / ${have.bytes} bytes   server ${want.items} cloud items / ${want.bytes} bytes`);
  }

  // ---- the plan names the server accepts are the plans the app knows
  const names = must(/add constraint midnote_plans_plan check \(plan in \(([^)]*)\)\)/, "the plan names in midnote_plans_plan");
  const serverNames = [...names[1].matchAll(/'(\w+)'/g)].map((m) => m[1]).sort();
  report(JSON.stringify(serverNames) === JSON.stringify([...PLANS].sort()), `plan names   plan.ts ${[...PLANS].sort().join(", ")}   server ${serverNames.join(", ")}`);
} else {
  console.log("note  supabase/midnote-013-tiers.sql is not in this checkout: the plan.ts <-> server SQL comparison was SKIPPED (commit the file to supabase/ to turn it on)");
}

// ---- what must stay true whatever the numbers are
report(LIMITS.free.aiCredits === 1, "free      AI credits must be x1: free is exactly today's numbers");
const rising = ["free", ...PAID_PLANS];
let growing = true;
for (let i = 1; i < rising.length; i++) {
  const a = LIMITS[rising[i - 1]];
  const b = LIMITS[rising[i]];
  if (!(b.folders >= a.folders && b.tags >= a.tags && b.pictures >= a.pictures && b.cloudEntries.items >= a.cloudEntries.items && b.cloudEntries.bytes >= a.cloudEntries.bytes && b.cloudPictures.items >= a.cloudPictures.items && b.cloudPictures.bytes >= a.cloudPictures.bytes && b.aiCredits >= a.aiCredits)) growing = false;
}
report(growing, "every plan has at least what the plan below it has");
report(JSON.stringify(LIMITS.owner) === JSON.stringify(LIMITS.platinum), "owner     has exactly what Platinum has");
const rowSafety = 10000; // midnote_entries_before_write (012) stops an account at 10000 rows, deleted markers included
report(Math.max(...PLANS.map((p) => LIMITS[p].cloudEntries.items)) < rowSafety, `no plan keeps ${rowSafety} items or more in the cloud (the server's row safety net is ${rowSafety})`);

if (bad) {
  console.error(`\n${bad} check(s) differ between plan.ts and the server SQL: make them the same (and re-run the SQL if you changed it).`);
  process.exit(1);
}
console.log(sql ? "\nThe Plans screen's cloud picture, cloud item and AI numbers match the server's." : "\nplan.ts is consistent with itself. The server SQL was not compared (file not in this checkout).");
