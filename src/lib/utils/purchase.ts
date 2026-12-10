// Round G2/G6 — buying Gold or Platinum, as a PROVIDER the Plans screen talks to. The screen never knows how a purchase happens; it asks
// the provider to buy a plan, and shows what comes back. Today there is one real provider, the TEST one (no payment): it asks the server
// to put this account on that plan, which the server only does while its test switch is on (supabase/midnote-010-test-purchases.sql,
// the tiers in 013). When payment exists, a provider that takes it replaces the test one and nothing else in the app changes.
//
// Plain TypeScript. The one thing it needs from the app is a way to make a signed-in request to the server (`request`), handed in.
import type { PaidPlanId, PlanId } from "$lib/utils/plan";
import { parsePlan, planLabel } from "$lib/utils/plan";

export type PurchaseErrorCode =
  | "signed-out" //     nobody is signed in
  | "unavailable" //    this build / server has no way to buy
  | "test-mode-off" //  the server's test switch is off
  | "owner" //          the owner account is never changed from the app
  | "bad-plan" //       the server did not accept the plan name
  | "network" //        the server could not be reached
  | "server"; //        the server answered with something unexpected

export interface PurchaseResult {
  ok: boolean;
  /** The plan the account is on now (only when ok, or when the server told us, e.g. "owner"). */
  plan?: PlanId;
  error?: PurchaseErrorCode;
}

export interface PurchaseProvider {
  readonly id: "test" | "none";
  /** True when a person is charged. The test provider never charges. */
  readonly takesPayment: boolean;
  /** Short label for the screen, e.g. "Test mode: no payment is taken". null when there is nothing to say. */
  readonly notice: string | null;
  /** What the "Get Gold?" question says (a real provider says what will be charged). */
  confirmText(plan: PaidPlanId): string;
  /** Can the person go back to Free from the screen? (The test provider only.) */
  readonly canCancel: boolean;
  /** `plan` is the card the person chose on the paywall (Gold or Platinum). Permanent: one payment, no renewal. */
  buy(plan: PaidPlanId): Promise<PurchaseResult>;
  /** Back to the free plan. The test provider only: a real purchase is permanent and is not undone from the app. */
  cancel(): Promise<PurchaseResult>;
}

/** What to tell a person when a purchase did not go through. Brief; no technical words. */
export function purchaseMessage(error: PurchaseErrorCode | undefined): string {
  switch (error) {
    case "signed-out":
      return "Sign in first.";
    case "unavailable":
      return "Buying a plan isn't available yet.";
    case "test-mode-off":
      return "Test purchases are switched off.";
    case "owner":
      return "This is the owner account: everything is already on.";
    case "network":
      return "Couldn't reach the server. Check your connection and try again.";
    case "bad-plan":
    case "server":
    default:
      return "Something went wrong. Try again in a moment.";
  }
}

type Request = (path: string, init: { method?: string; body?: string }) => Promise<{ status: number; text(): Promise<string> }>;

/** The provider for builds with no way to buy: it says so and does nothing. */
export const noPurchaseProvider: PurchaseProvider = {
  id: "none",
  takesPayment: false,
  notice: null,
  confirmText: () => "",
  canCancel: false,
  buy: async () => ({ ok: false, error: "unavailable" }),
  cancel: async () => ({ ok: false, error: "unavailable" }),
};

/** Parse what midnote_test_set_plan answers. Anything that isn't exactly the documented shape is a "server" error. */
export function parseTestAnswer(status: number, body: string): PurchaseResult {
  if (status === 401 || status === 403) return { ok: false, error: "signed-out" };
  if (status === 404) return { ok: false, error: "unavailable" }; // the function isn't on the server (SQL 010 not run, or dropped)
  if (status < 200 || status >= 300) return { ok: false, error: "server" };
  try {
    const o = JSON.parse(body) as { ok?: unknown; plan?: unknown; error?: unknown };
    if (o.ok === true) return { ok: true, plan: parsePlan(o.plan) };
    if (o.error === "test-mode-off" || o.error === "owner" || o.error === "bad-plan") {
      return { ok: false, error: o.error, ...(o.error === "owner" ? { plan: "owner" as PlanId } : {}) };
    }
  } catch {
    /* falls through */
  }
  return { ok: false, error: "server" };
}

/** The test provider: no payment, the server decides whether it is allowed. */
export function createTestProvider(request: Request): PurchaseProvider {
  async function setPlan(plan: PaidPlanId | "free"): Promise<PurchaseResult> {
    try {
      const res = await request("rest/v1/rpc/midnote_test_set_plan", { method: "POST", body: JSON.stringify({ p_plan: plan }) });
      return parseTestAnswer(res.status, await res.text());
    } catch (err) {
      const code = (err as { code?: unknown } | null)?.code;
      return { ok: false, error: code === "signed-out" ? "signed-out" : "network" };
    }
  }
  return {
    id: "test",
    takesPayment: false,
    notice: "Test mode: no payment is taken.",
    confirmText: (plan) => `Test mode: no payment is taken. ${planLabel(plan)} is switched on for this account.`,
    canCancel: true,
    buy: (plan) => setPlan(plan),
    cancel: () => setPlan("free"),
  };
}
