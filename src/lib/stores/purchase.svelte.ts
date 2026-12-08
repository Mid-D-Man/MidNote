// Round G2 — the Premium screen's purchase state. Which provider is in use (the test one with no payment, or none), and the two
// things the screen can do: get Premium, and go back to Free. The rules and the server talk are in utils/purchase.ts; this only holds
// the "working" flag and tells the person how it went. Writes state only from handlers, never from an $effect.
import { PAYMENTS_TEST } from "$lib/build-info";
import { accountClient } from "$lib/stores/account.svelte";
import { applyServerPlan, refreshPlan } from "$lib/stores/plan.svelte";
import { pushToast } from "$lib/stores/toast.svelte";
import { breadcrumb } from "$lib/debug/log.svelte";
import type { BillingId } from "$lib/utils/pricing";
import { createTestProvider, noPurchaseProvider, purchaseMessage, type PurchaseProvider, type PurchaseResult } from "$lib/utils/purchase";

export const purchase = $state<{ busy: boolean }>({ busy: false });

/** The provider for this build. A build without test purchases has none, and the test code is not in it at all. */
export function currentProvider(): PurchaseProvider {
  if (!PAYMENTS_TEST) return noPurchaseProvider;
  const client = accountClient();
  if (!client) return noPurchaseProvider;
  return createTestProvider((path, init) => client.request(path, init));
}

async function run(kind: "buy" | "cancel", billing?: BillingId): Promise<boolean> {
  if (purchase.busy) return false;
  const provider = currentProvider();
  purchase.busy = true;
  breadcrumb(`premium: ${kind} (${provider.id}${billing ? `, ${billing}` : ""})`);
  let result: PurchaseResult;
  try {
    result = kind === "buy" ? await provider.buy(billing) : await provider.cancel();
  } finally {
    purchase.busy = false;
  }
  if (result.ok && result.plan) {
    applyServerPlan(result.plan);
    pushToast(kind === "buy" ? { title: "You're on Premium", description: "Every limit is lifted." } : { title: "Back on the free plan", description: "What you made stays. Limits apply to new things." });
    void refreshPlan(); // the server's row is the truth: this confirms it
    return true;
  }
  if (result.plan === "owner") applyServerPlan("owner");
  breadcrumb(`premium: ${kind} failed (${result.error ?? "unknown"})`);
  pushToast({ title: kind === "buy" ? "Couldn't get Premium" : "Couldn't switch plan", description: purchaseMessage(result.error), variant: "destructive" });
  return false;
}

export const buyPremium = (billing?: BillingId) => run("buy", billing);
export const cancelPremium = () => run("cancel");
