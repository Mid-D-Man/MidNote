// Round G1 — the freemium GATING pass: which plan a person is on and what each plan allows. No payment is set up yet, so nothing
// here sells anything; a plan is just a label the server holds for an account (supabase/midnote-009-plans.sql) that the app reads.
//
// Plain TypeScript, imports no store, so the rules can be read in one place and tested without the app. The numbers are the
// decisions from the freemium plan; change them HERE and nowhere else.
//
//   free     notes, todos and boards without limit; up to 5 folders; up to 20 tags (all lists together, built-in tags not counted);
//            sync only when the person taps Sync now; one export format (plain text)
//   premium  no folder or tag limit; automatic sync; every export format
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
  /** May "Sync automatically" be on. Syncing by tapping Sync now is free for everyone. */
  autoSync: boolean;
  /** Export-as formats open to this plan. */
  exportFormats: readonly DocFormat[];
}

const ALL_EXPORT_FORMATS: readonly DocFormat[] = ["txt", "md", "docx", "pdf"];

export const LIMITS: Readonly<Record<PlanId, PlanLimits>> = {
  free: { folders: 5, tags: 20, autoSync: false, exportFormats: ["txt"] },
  premium: { folders: UNLIMITED, tags: UNLIMITED, autoSync: true, exportFormats: ALL_EXPORT_FORMATS },
  owner: { folders: UNLIMITED, tags: UNLIMITED, autoSync: true, exportFormats: ALL_EXPORT_FORMATS },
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

export type LimitKind = "folders" | "tags";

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
  return kind === "folders" ? `The free plan has up to ${limit} folders.` : `The free plan has up to ${limit} tags.`;
}
