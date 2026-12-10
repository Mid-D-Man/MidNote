// Round G1/G6 — the person's plan (Free, Gold, Platinum or Owner), as the rest of the app sees it, and the gates that use it. The rules
// (numbers, who gets what) are in utils/plan.ts; the server holds the plan in `midnote_plans` (supabase/midnote-009-plans.sql, tiers in
// 013), one row per account that is not on the free plan. Nothing here takes payment: a row is put there by hand (that is how the developer's own account is
// "owner", with no payment).
//
// What the app does with it:
//   - signed out, or no row, or anything unexpected  -> "free"
//   - the answer is kept on this phone with the account it belongs to, so a phone that is offline (or a server that is down for
//     a minute) keeps the plan it had; signing in as someone else never inherits it
//   - it is asked again at start, after signing in and when the app comes back to the front
// A limit only stops a NEW thing being made. Writes state only from handlers and callbacks, never from an $effect.
import { goto } from "$app/navigation";
import { accountClient } from "$lib/stores/account.svelte";
import { breadcrumb } from "$lib/debug/log.svelte";
import { pushToast } from "$lib/stores/toast.svelte";
import * as storage from "$lib/storage";
import { SAMPLE_IDS } from "$lib/utils/sampleEntries";
import { isSystemTag } from "$lib/utils/systemTags";
import { canAdd, canExport, limitMessage, limitsFor, nextPlan, parsePlan, planForAutoSync, planForFormat, planLabel, type LimitKind, type PlanId } from "$lib/utils/plan";
import type { DocFormat } from "$lib/utils/export";

const CACHE_KEY = "midnote:plan";
const MIN_REFRESH_GAP_MS = 60_000;

interface Cached {
  userId: string;
  plan: PlanId;
}

function readCache(): Cached | null {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(CACHE_KEY);
    if (!raw) return null;
    const o = JSON.parse(raw) as { v?: unknown; userId?: unknown; plan?: unknown };
    if (o.v !== 1 || typeof o.userId !== "string" || !o.userId) return null;
    return { userId: o.userId, plan: parsePlan(o.plan) };
  } catch {
    return null;
  }
}

function writeCache(c: Cached | null): void {
  try {
    if (c === null || c.plan === "free") localStorage.removeItem(CACHE_KEY);
    else localStorage.setItem(CACHE_KEY, JSON.stringify({ v: 1, userId: c.userId, plan: c.plan }));
  } catch {
    /* storage blocked: the plan holds until the app closes */
  }
}

function signedInId(): string | null {
  try {
    return accountClient()?.current()?.user.id ?? null;
  } catch {
    return null;
  }
}

/** The plan in force right now. `plan` is reactive. */
export const planState = $state<{ plan: PlanId }>({ plan: "free" });

function applyCached(): void {
  const id = signedInId();
  const c = readCache();
  planState.plan = id && c && c.userId === id ? c.plan : "free";
}

let lastRefreshAt = 0;
let refreshing: Promise<void> | null = null;

/** Ask the server which plan this account is on. Never throws; a failed ask leaves the plan as it was. */
export function refreshPlan(): Promise<void> {
  if (refreshing) return refreshing;
  const client = accountClient();
  const id = signedInId();
  if (!client || !id) {
    planState.plan = "free";
    return Promise.resolve();
  }
  lastRefreshAt = Date.now();
  refreshing = (async () => {
    try {
      const res = await client.request("rest/v1/midnote_plans?select=plan&limit=1", { method: "GET" });
      if (signedInId() !== id) return; // signed out or switched account while asking
      if (res.status === 404) {
        // the table isn't there (SQL not run yet): everyone is on the free plan, and that is how it stays until it is
        breadcrumb("plan: the plans table isn't set up on the server");
        planState.plan = "free";
        writeCache(null);
        return;
      }
      if (res.status < 200 || res.status >= 300) {
        breadcrumb(`plan: the server answered ${res.status}; keeping ${planState.plan}`);
        return;
      }
      const rows = JSON.parse(await res.text()) as unknown;
      const first = Array.isArray(rows) ? (rows[0] as { plan?: unknown } | undefined) : undefined;
      const plan = parsePlan(first?.plan);
      planState.plan = plan;
      writeCache({ userId: id, plan });
      breadcrumb(`plan: ${plan}`);
    } catch {
      /* offline or unreadable: keep what we have */
    } finally {
      refreshing = null;
    }
  })();
  return refreshing;
}

let started = false;

/** Call once at startup (after initAccount). */
export function initPlan(): void {
  if (started) return;
  started = true;
  applyCached();
  accountClient()?.onChange(() => {
    applyCached();
    if (signedInId()) void refreshPlan();
  });
  if (typeof document !== "undefined") {
    document.addEventListener("visibilitychange", () => {
      if (document.visibilityState === "visible" && signedInId() && Date.now() - lastRefreshAt > MIN_REFRESH_GAP_MS) void refreshPlan();
    });
  }
  if (signedInId()) void refreshPlan();
}

/** A purchase just changed the plan (the server told us): use it now, and keep it for next time. The next refresh confirms it. */
export function applyServerPlan(plan: PlanId): void {
  planState.plan = plan;
  const id = signedInId();
  writeCache(id ? { userId: id, plan } : null);
}

/** The button on a limit message: "See plans" opens the Plans screen (its route is still /settings/premium). */
export const seePlans = { label: "See plans", run: () => void goto("/settings/premium") };

// ---------------------------------------------------------------------------------------------------- what the plan is, for the screens

export function currentPlan(): PlanId {
  return planState.plan;
}

/** "Free", "Gold", "Platinum" or "Owner" (Settings -> Account). Reactive. */
export function currentPlanLabel(): string {
  return planLabel(planState.plan);
}

// ---------------------------------------------------------------------------------------------------- the gates
// Each says yes/no AND tells the person why when it says no, so no screen has to word it. Existing things are never touched.

/** Live folders, not counting the built-in Examples folder. */
export function countFolders(): number {
  let n = 0;
  for (const e of storage.loadEntries()) if (e.type === "folder" && !e.deletedAt && e.id !== SAMPLE_IDS.folderExamples) n++;
  return n;
}

/** Different tag names across the Notes, Todos and Boards lists, built-in tags not counted. */
export function countTags(): number {
  const known = storage.loadKnownTags();
  const names = new Set<string>();
  for (const list of [known.notes, known.todos, known.boards]) for (const t of list) if (!isSystemTag(t)) names.add(t);
  return names.size;
}

function refuse(kind: LimitKind, limit: number): { ok: false; message: string } {
  // says what this plan has, and what the next one up has (nothing more is said to a plan with nothing above it)
  const message = limitMessage(planState.plan, kind, limit);
  breadcrumb(`plan: ${kind} limit (${limit}) reached on the ${planState.plan} plan`);
  return { ok: false, message };
}

/** May one more folder be made? On no, `message` says why (the caller shows it where it already shows folder problems). */
export function checkNewFolder(): { ok: true } | { ok: false; message: string } {
  const r = canAdd(planState.plan, "folders", countFolders());
  return r.ok ? { ok: true } : refuse("folders", r.limit);
}

/**
 * May this tag be made? A tag that already exists in ANY list, or a built-in one, is never "new", so reusing a name is always
 * fine. When it is new and the limit is reached: false, and the person is told.
 */
export function allowNewTag(tag: string): boolean {
  if (isSystemTag(tag)) return true;
  const known = storage.loadKnownTags();
  if (known.notes.includes(tag) || known.todos.includes(tag) || known.boards.includes(tag)) return true;
  const r = canAdd(planState.plan, "tags", countTags());
  if (r.ok) return true;
  pushToast({ title: "Tag limit reached", description: refuse("tags", r.limit).message, ...(nextPlan(planState.plan) ? { action: seePlans } : {}), durationMs: 6000 });
  return false;
}

/** May one more picture be added when `count` are there? On no, `message` says why. */
export function checkNewPictureCount(count: number): { ok: true } | { ok: false; message: string } {
  const r = canAdd(planState.plan, "pictures", count);
  return r.ok ? { ok: true } : refuse("pictures", r.limit);
}

/** May "Sync automatically" be on for this plan? (Sync now is free for everyone.) */
export function autoSyncAllowed(): boolean {
  return limitsFor(planState.plan).autoSync;
}

/** Said when someone tries to switch automatic sync on without the plan for it. */
export function explainAutoSync(): void {
  const needs = planForAutoSync();
  pushToast({ title: needs ? `Automatic sync needs ${planLabel(needs)}` : "Automatic sync isn't available", description: "Sync now works on the free plan.", action: seePlans, durationMs: 6000 });
}

export function exportAllowed(format: DocFormat): boolean {
  return canExport(planState.plan, format);
}

/** The plan name a format needs, for a row's badge and its message ("Gold" for Markdown, "Platinum" for Word and PDF). Reactive-free. */
export function exportPlanLabel(format: DocFormat): string {
  const needs = planForFormat(format);
  return needs ? planLabel(needs) : "a plan";
}
