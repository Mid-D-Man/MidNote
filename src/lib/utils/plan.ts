// Round G6 — the TIERS: which plan a person is on and what each plan allows. Free, Gold and Platinum are permanent plans (one
// payment, yours to keep); there are no credit packs and no add-ons yet. No payment is set up yet either, so nothing here sells
// anything; a plan is just a label the server holds for an account (supabase/midnote-009-plans.sql, tiers in 013) that the app reads.
//
// Plain TypeScript, imports no store, so the rules can be read in one place and tested without the app. The numbers are the
// decisions from the freemium plan; change them HERE and nowhere else (and in the server SQL where it says so: scripts/check-plan-limits.mjs
// fails the build if the two disagree).
//
//   free      notes, todos and boards without limit; 5 folders; 20 tags (all lists together, built-in tags not counted); 10 pictures of
//             their own (backgrounds and icons together); sync only when the person taps Sync now; plain-text export; the standard AI
//             credit allowance; 500 items / 10 MB kept in the cloud
//   gold      25 folders; 100 tags; 50 pictures; automatic sync; plain text and Markdown export; 2x the AI credit allowance;
//             2000 items / 50 MB in the cloud
//   platinum  no folder or tag limit; 150 pictures; automatic sync; every export format; 4x the AI credit allowance; 5000 items /
//             150 MB in the cloud
//   owner     the developer's own account: everything Platinum has, without paying (set by hand in the database, never by the app)
//
// "Credit allowance": the daily cap and the monthly floor, per person. The shared daily pool every AI request also has to fit in is
// the same for everybody, so no plan can make the app spend more than the free budget allows.
//
// Always free, never gated: notes, todos and boards themselves, settings sync, backup and restore, the app lock, reading what is
// already there. A limit only ever stops a NEW thing being made: it never hides, locks or removes what a person already has
// (a free account that already has 8 folders keeps all 8 and can open, edit, rename, move and delete them).
import type { DocFormat } from "$lib/utils/export";

export type PlanId = "free" | "gold" | "platinum" | "owner";

/** The plans a person can BUY, cheapest first. (free is where everybody starts; owner is never sold.) */
export type PaidPlanId = "gold" | "platinum";
export const PAID_PLANS: readonly PaidPlanId[] = ["gold", "platinum"];

/** No limit. */
export const UNLIMITED = Number.POSITIVE_INFINITY;

export interface PlanLimits {
  /** How many folders a person can have (the built-in Examples folder is not counted). */
  folders: number;
  /** How many different tag names (notes, todos and boards together; built-in tags not counted). */
  tags: number;
  /** Pictures the person added themselves, on this phone: backgrounds and icons together (the app's built-in ones don't count). */
  pictures: number;
  /**
   * Pictures kept in the cloud. ENFORCED BY THE SERVER (midnote_push_media in supabase/midnote-013-tiers.sql); the numbers
   * here are only shown on the Plans screen. scripts/check-plan-limits.mjs fails the build if they differ from the SQL.
   */
  cloudPictures: { items: number; bytes: number };
  /**
   * What the cloud copy of notes, todos and boards may hold: items that are not deleted, and the space their content takes. Only
   * the CLOUD copy is limited: on the phone they are unlimited. ENFORCED BY THE SERVER (midnote_cloud_limits in
   * supabase/midnote-013-tiers.sql, read by midnote_push_entries); the numbers here are what the Plans screen shows and
   * scripts/check-plan-limits.mjs fails the build if they differ from the SQL. A limit only stops the cloud copy from GROWING.
   */
  cloudEntries: { items: number; bytes: number };
  /**
   * How many times the standard AI daily cap and monthly credit floor this plan gets, per person. ENFORCED BY THE SERVER
   * (midnote_ai_plan_limits in supabase/midnote-013-tiers.sql, read by midnote_ai_reserve); the number here is only shown on the
   * Plans screen. scripts/check-plan-limits.mjs fails the build if it differs from the SQL. Free is always 1.
   */
  aiCredits: number;
  /** May "Sync automatically" be on. Syncing by tapping Sync now is free for everyone. */
  autoSync: boolean;
  /** Export-as formats open to this plan. */
  exportFormats: readonly DocFormat[];
}

const ALL_EXPORT_FORMATS: readonly DocFormat[] = ["txt", "md", "docx", "pdf"];

const MB = 1048576;

const FORMAT_NAMES: Record<DocFormat, string> = { txt: "Plain text", md: "Markdown", docx: "Word", pdf: "PDF" };

const PLATINUM_LIMITS: PlanLimits = {
  folders: UNLIMITED,
  tags: UNLIMITED,
  pictures: 150,
  cloudPictures: { items: 150, bytes: 25165824 },
  cloudEntries: { items: 5000, bytes: 157286400 },
  aiCredits: 4,
  autoSync: true,
  exportFormats: ALL_EXPORT_FORMATS,
};

// scripts/check-plan-limits.mjs loads this file and compares every number below with the server SQL.
export const LIMITS: Readonly<Record<PlanId, PlanLimits>> = {
  free: { folders: 5, tags: 20, pictures: 10, cloudPictures: { items: 10, bytes: 4194304 }, cloudEntries: { items: 500, bytes: 10485760 }, aiCredits: 1, autoSync: false, exportFormats: ["txt"] },
  gold: { folders: 25, tags: 100, pictures: 50, cloudPictures: { items: 50, bytes: 8388608 }, cloudEntries: { items: 2000, bytes: 52428800 }, aiCredits: 2, autoSync: true, exportFormats: ["txt", "md"] },
  platinum: PLATINUM_LIMITS,
  owner: PLATINUM_LIMITS,
};

/** What the server said, as a plan. Anything that is not exactly a known plan name is "free": a typo or a new name from a newer
 *  server can never hand out a paid plan by accident. ("premium" is the old name of what is now Gold: an account the server still
 *  holds under it keeps working until the server's tiers update has been run.) */
export function parsePlan(raw: unknown): PlanId {
  if (raw === "gold" || raw === "platinum" || raw === "owner") return raw;
  return raw === "premium" ? "gold" : "free";
}

export function limitsFor(plan: PlanId): PlanLimits {
  return LIMITS[plan];
}

const LABELS: Record<PlanId, string> = { free: "Free", gold: "Gold", platinum: "Platinum", owner: "Owner" };

export function planLabel(plan: PlanId): string {
  return LABELS[plan];
}

/** True for a plan someone pays for (or owns): everything but free. */
export function isPaid(plan: PlanId): boolean {
  return plan !== "free";
}

/** The next plan up, when there is one to sell: free -> gold -> platinum. Platinum and owner have nothing above them. */
export function nextPlan(plan: PlanId): PaidPlanId | null {
  return plan === "free" ? "gold" : plan === "gold" ? "platinum" : null;
}

export type LimitKind = "folders" | "tags" | "pictures";

/** May one more `kind` be made when `count` exist? `limit` is what stopped it. */
export function canAdd(plan: PlanId, kind: LimitKind, count: number): { ok: true } | { ok: false; limit: number } {
  const limit = LIMITS[plan][kind];
  return count < limit ? { ok: true } : { ok: false, limit };
}

export function canExport(plan: PlanId, format: DocFormat): boolean {
  return LIMITS[plan].exportFormats.includes(format);
}

/** The cheapest plan that has this export format (null when none does). */
export function planForFormat(format: DocFormat): PaidPlanId | null {
  return PAID_PLANS.find((p) => LIMITS[p].exportFormats.includes(format)) ?? null;
}

/** What to say when a plan can't export a format: "Word document needs Platinum" and what the plan CAN export. */
export function exportRefusal(plan: PlanId, format: DocFormat, formatLabel: string): { title: string; description: string } {
  const needs = planForFormat(format);
  const have = LIMITS[plan].exportFormats.map((x) => FORMAT_NAMES[x]);
  const list = have.length <= 1 ? (have[0] ?? "Nothing") : `${have.slice(0, -1).join(", ")} and ${have[have.length - 1]}`;
  return {
    title: needs ? `${formatLabel} needs ${planLabel(needs)}` : `${formatLabel} isn't available`,
    description: plan === "free" ? "Plain text export is free." : `Your plan exports ${list}.`,
  };
}

/** The cheapest plan that has automatic sync. */
export function planForAutoSync(): PaidPlanId | null {
  return PAID_PLANS.find((p) => LIMITS[p].autoSync) ?? null;
}

/**
 * What to tell a person who hit a limit, with what the next plan up offers: "The free plan has up to 5 folders. Gold has up to 25."
 * (Short: the "why" lives in the terms and the privacy policy, not in the app.) A plan with nothing above it says only its own limit.
 */
export function limitMessage(plan: PlanId, kind: LimitKind, limit: number): string {
  const own = `The ${plan === "free" || plan === "owner" ? plan : planLabel(plan)} plan has up to ${limit} ${kind}.`;
  const next = nextPlan(plan);
  if (!next) return own;
  const more = LIMITS[next][kind];
  return `${own} ${planLabel(next)} ${more === UNLIMITED ? "has no limit" : `has up to ${more}`}.`;
}

// ---------------------------------------------------------------------------------------------------- the Plans screen's table
// Built from LIMITS, so what the screen promises can never drift from what the app enforces.

function count(n: number): string {
  return n === UNLIMITED ? "No limit" : n.toLocaleString("en");
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / MB)} MB`;
}

/** An amount of space for a person: "107 KB", "1.4 MB", "10 MB". */
export function spaceText(bytes: number): string {
  const n = Math.max(0, Math.round(bytes));
  if (n < 1024) return `${n} B`;
  if (n < MB) return `${Math.round(n / 1024)} KB`;
  const mb = n / MB;
  return `${mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)} MB`;
}

/** "1.4 MB of 10 MB". */
export function spaceUsageText(used: number, limit: number): string {
  return `${spaceText(used)} of ${spaceText(limit)}`;
}

function aiCreditsText(times: number): string {
  return times <= 1 ? "Standard" : `${times}× as many`;
}

function exportText(p: PlanLimits): string {
  return p.exportFormats.length === ALL_EXPORT_FORMATS.length ? "Every format" : p.exportFormats.map((x) => FORMAT_NAMES[x]).join(", ");
}

/** The three plans the table shows, left to right. (Owner is Platinum without paying: it has no column.) */
export const TABLE_PLANS = ["free", "gold", "platinum"] as const;
export type TablePlanId = (typeof TABLE_PLANS)[number];

export interface ComparisonRow {
  label: string;
  free: string;
  gold: string;
  platinum: string;
}

function row(label: string, text: (p: PlanLimits) => string): ComparisonRow {
  return { label, free: text(LIMITS.free), gold: text(LIMITS.gold), platinum: text(LIMITS.platinum) };
}

export function comparisonRows(): ComparisonRow[] {
  return [
    { label: "Notes, todos and boards", free: "No limit", gold: "No limit", platinum: "No limit" },
    row("Folders", (p) => count(p.folders)),
    row("Tags", (p) => count(p.tags)),
    row("Your own pictures", (p) => count(p.pictures)),
    row("Items in the cloud", (p) => count(p.cloudEntries.items)),
    row("Cloud space", (p) => megabytes(p.cloudEntries.bytes)),
    row("Pictures in the cloud", (p) => `${p.cloudPictures.items} · ${megabytes(p.cloudPictures.bytes)}`),
    row("AI credits", (p) => aiCreditsText(p.aiCredits)),
    row("Sync", (p) => (p.autoSync ? "Automatic" : "Sync now")),
    row("Export as", exportText),
  ];
}

/** What is always free, whatever the plan (shown under the table). */
export const ALWAYS_FREE = "Always free: your notes, settings sync, backup and restore, and the app lock.";

/** What a paid plan adds, in a few short lines for the paywall: built from LIMITS so it cannot promise what the app does not enforce. */
export interface Highlight {
  icon: "folders" | "cloud" | "ai" | "export";
  text: string;
}

export function planHighlights(plan: PaidPlanId): Highlight[] {
  const p = LIMITS[plan];
  const n = (v: number) => v.toLocaleString("en");
  return [
    { icon: "folders", text: p.folders === UNLIMITED && p.tags === UNLIMITED ? "Unlimited folders and tags" : `${n(p.folders)} folders and ${n(p.tags)} tags` },
    { icon: "cloud", text: `${n(p.cloudEntries.items)} items in the cloud${p.autoSync ? ", synced automatically" : ""}` },
    { icon: "ai", text: p.aiCredits > 1 ? `${p.aiCredits}× the AI credits` : "The standard AI credits" },
    { icon: "export", text: p.exportFormats.length === ALL_EXPORT_FORMATS.length ? "Every export format" : `Export as ${p.exportFormats.map((x) => FORMAT_NAMES[x]).join(" and ")}` },
  ];
}

/** "3 of 5", or just "3" when there is no limit. */
export function usageText(used: number, limit: number): string {
  return limit === UNLIMITED ? String(used) : `${used} of ${limit}`;
}
