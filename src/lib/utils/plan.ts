// Round G1 — the freemium GATING pass: which plan a person is on and what each plan allows. No payment is set up yet, so nothing
// here sells anything; a plan is just a label the server holds for an account (supabase/midnote-009-plans.sql) that the app reads.
//
// Plain TypeScript, imports no store, so the rules can be read in one place and tested without the app. The numbers are the
// decisions from the freemium plan; change them HERE and nowhere else.
//
//   free     notes, todos and boards without limit; up to 5 folders; up to 20 tags (all lists together, built-in tags not counted);
//            up to 10 pictures of their own (backgrounds and icons together); sync only when the person taps Sync now;
//            one export format (plain text); the standard AI credit allowance; 500 items / 10 MB kept in the cloud
//   premium  no folder or tag limit; 100 pictures; automatic sync; every export format; 5000 items / 100 MB in the cloud; 3x the AI credit allowance (the daily cap and
//            the monthly floor, per person: the shared daily pool every AI request also has to fit in is the same for everybody)
//   owner    the developer's own account: everything premium has, without paying (set by hand in the database, never by the app)
//
// Always free, never gated: notes, todos and boards themselves, settings sync, backup and restore, the app lock, reading what is
// already there. A limit only ever stops a NEW thing being made: it never hides, locks or removes what a person already has
// (a free account that already has 8 folders keeps all 8 and can open, edit, rename, move and delete them).
import type { DocFormat } from "$lib/utils/export";

export type PlanId = "free" | "premium" | "owner";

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
   * Pictures kept in the cloud. ENFORCED BY THE SERVER (midnote_push_media in supabase/midnote-010-test-purchases.sql); the numbers
   * here are only shown on the Premium screen. scripts/check-plan-limits.mjs fails the build if they differ from the SQL.
   */
  cloudPictures: { items: number; bytes: number };
  /**
   * What the cloud copy of notes, todos and boards may hold: items that are not deleted, and the space their content takes. Only
   * the CLOUD copy is limited: on the phone they are unlimited. ENFORCED BY THE SERVER (midnote_cloud_limits in
   * supabase/midnote-012-cloud-limits.sql, read by midnote_push_entries); the numbers here are what the Premium screen shows and
   * scripts/check-plan-limits.mjs fails the build if they differ from the SQL. A limit only stops the cloud copy from GROWING.
   */
  cloudEntries: { items: number; bytes: number };
  /**
   * How many times the standard AI daily cap and monthly credit floor this plan gets, per person. ENFORCED BY THE SERVER
   * (midnote_ai_plan_limits in supabase/midnote-011-ai-plans.sql, read by midnote_ai_reserve); the number here is only shown on the
   * Premium screen. scripts/check-plan-limits.mjs fails the build if it differs from the SQL. Free is always 1.
   */
  aiCredits: number;
  /** May "Sync automatically" be on. Syncing by tapping Sync now is free for everyone. */
  autoSync: boolean;
  /** Export-as formats open to this plan. */
  exportFormats: readonly DocFormat[];
}

const ALL_EXPORT_FORMATS: readonly DocFormat[] = ["txt", "md", "docx", "pdf"];

export const LIMITS: Readonly<Record<PlanId, PlanLimits>> = {
  free: { folders: 5, tags: 20, pictures: 10, cloudPictures: { items: 10, bytes: 4194304 }, cloudEntries: { items: 500, bytes: 10485760 }, aiCredits: 1, autoSync: false, exportFormats: ["txt"] },
  premium: { folders: UNLIMITED, tags: UNLIMITED, pictures: 100, cloudPictures: { items: 100, bytes: 16777216 }, cloudEntries: { items: 5000, bytes: 104857600 }, aiCredits: 3, autoSync: true, exportFormats: ALL_EXPORT_FORMATS },
  owner: { folders: UNLIMITED, tags: UNLIMITED, pictures: 100, cloudPictures: { items: 100, bytes: 16777216 }, cloudEntries: { items: 5000, bytes: 104857600 }, aiCredits: 3, autoSync: true, exportFormats: ALL_EXPORT_FORMATS },
};

/** What the server said, as a plan. Anything that is not exactly a known plan name is "free": a typo or a new name from a newer
 *  server can never hand out premium by accident. */
export function parsePlan(raw: unknown): PlanId {
  return raw === "premium" || raw === "owner" ? raw : "free";
}

export function limitsFor(plan: PlanId): PlanLimits {
  return LIMITS[plan];
}

export function planLabel(plan: PlanId): string {
  return plan === "owner" ? "Owner" : plan === "premium" ? "Premium" : "Free";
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

/** What to tell a person who hit a limit (short: the "why" lives in the terms and the privacy policy, not in the app). */
export function limitMessage(kind: LimitKind, limit: number): string {
  return `The free plan has up to ${limit} ${kind}.`;
}

// ---------------------------------------------------------------------------------------------------- the Premium screen's table
// Built from LIMITS, so what the screen promises can never drift from what the app enforces.

const FORMAT_NAMES: Record<DocFormat, string> = { txt: "Plain text", md: "Markdown", docx: "Word", pdf: "PDF" };

function count(n: number): string {
  return n === UNLIMITED ? "No limit" : String(n);
}

function megabytes(bytes: number): string {
  return `${Math.round(bytes / 1048576)} MB`;
}

/** An amount of space for a person: "107 KB", "1.4 MB", "10 MB". */
export function spaceText(bytes: number): string {
  const n = Math.max(0, Math.round(bytes));
  if (n < 1024) return `${n} B`;
  if (n < 1048576) return `${Math.round(n / 1024)} KB`;
  const mb = n / 1048576;
  return `${mb < 10 ? Math.round(mb * 10) / 10 : Math.round(mb)} MB`;
}

/** "1.4 MB of 10 MB". */
export function spaceUsageText(used: number, limit: number): string {
  return `${spaceText(used)} of ${spaceText(limit)}`;
}

function aiCreditsText(times: number): string {
  return times <= 1 ? "Standard" : `${times}× as many`;
}

export interface ComparisonRow {
  label: string;
  free: string;
  premium: string;
}

export function comparisonRows(): ComparisonRow[] {
  const f = LIMITS.free;
  const p = LIMITS.premium;
  return [
    { label: "Notes, todos and boards", free: "No limit", premium: "No limit" },
    { label: "Folders", free: count(f.folders), premium: count(p.folders) },
    { label: "Tags", free: count(f.tags), premium: count(p.tags) },
    { label: "Your own pictures", free: count(f.pictures), premium: count(p.pictures) },
    { label: "Items in the cloud", free: count(f.cloudEntries.items), premium: count(p.cloudEntries.items) },
    { label: "Cloud space", free: megabytes(f.cloudEntries.bytes), premium: megabytes(p.cloudEntries.bytes) },
    { label: "Pictures in the cloud", free: `${f.cloudPictures.items} · ${megabytes(f.cloudPictures.bytes)}`, premium: `${p.cloudPictures.items} · ${megabytes(p.cloudPictures.bytes)}` },
    { label: "AI credits", free: aiCreditsText(f.aiCredits), premium: aiCreditsText(p.aiCredits) },
    { label: "Sync", free: "Sync now", premium: "Automatic" },
    { label: "Export as", free: f.exportFormats.map((x) => FORMAT_NAMES[x]).join(", "), premium: p.exportFormats.map((x) => FORMAT_NAMES[x]).join(", ") },
  ];
}

/** What is always free, whatever the plan (shown under the table). */
export const ALWAYS_FREE = "Always free: your notes, settings sync, backup and restore, and the app lock.";

/** "3 of 5", or just "3" when there is no limit. */
/** What Premium adds, in a few short lines for the paywall: built from LIMITS so it cannot promise what the app does not enforce. */
export interface Highlight {
  icon: "folders" | "cloud" | "ai" | "export";
  text: string;
}

export function premiumHighlights(): Highlight[] {
  const p = LIMITS.premium;
  const n = (v: number) => v.toLocaleString("en");
  return [
    { icon: "folders", text: p.folders === UNLIMITED && p.tags === UNLIMITED ? "Unlimited folders and tags" : `${n(p.folders)} folders and ${n(p.tags)} tags` },
    { icon: "cloud", text: `${n(p.cloudEntries.items)} items in the cloud, synced automatically` },
    { icon: "ai", text: p.aiCredits > 1 ? `${p.aiCredits}× the AI credits` : "The standard AI credits" },
    { icon: "export", text: "Every export format" },
  ];
}

export function usageText(used: number, limit: number): string {
  return limit === UNLIMITED ? String(used) : `${used} of ${limit}`;
}
