// Round G4 — what the account holds in the cloud, as the server reports it (midnote_cloud_usage, supabase/midnote-012-cloud-limits.sql).
// Pure, so it can be tested: it only turns the server's answer into something safe to show.
import { parsePlan, type PlanId } from "$lib/utils/plan";

export interface CloudUsage {
  plan: PlanId;
  /** notes, todos, boards and the like that are not deleted */
  items: { used: number; max: number };
  /** the space their content takes (measured the way the server's limit is) */
  bytes: { used: number; max: number };
  /** pictures kept in the cloud: how many and how much space */
  pictures: { used: number; bytes: number };
}

function whole(v: unknown): number | null {
  return typeof v === "number" && Number.isFinite(v) && v >= 0 ? Math.floor(v) : null;
}

/** null when the answer is not what the server promises (an old server, an error body): the screen then shows nothing wrong. */
export function parseCloudUsage(raw: unknown): CloudUsage | null {
  if (!raw || typeof raw !== "object") return null;
  const o = raw as Record<string, { used?: unknown; max?: unknown; bytes?: unknown } | undefined>;
  const iu = whole(o.items?.used);
  const im = whole(o.items?.max);
  const bu = whole(o.bytes?.used);
  const bm = whole(o.bytes?.max);
  const pu = whole(o.pictures?.used);
  const pb = whole(o.pictures?.bytes);
  if (iu === null || im === null || bu === null || bm === null || pu === null || pb === null) return null;
  if (im === 0 || bm === 0) return null; // a limit of nothing would draw a meaningless bar
  return { plan: parsePlan((raw as { plan?: unknown }).plan), items: { used: iu, max: im }, bytes: { used: bu, max: bm }, pictures: { used: pu, bytes: pb } };
}
