// Round G4 — how much the signed-in account keeps in the cloud, for Settings -> Premium ("In the cloud"). Asked only when that screen
// opens (and after a plan change there): nothing here runs at startup or during a sync.
// Writes state only from handlers and callbacks, never from an $effect.
import { accountClient } from "$lib/stores/account.svelte";
import { breadcrumb } from "$lib/debug/log.svelte";
import { parseCloudUsage, type CloudUsage } from "$lib/utils/cloudUsage";

export const cloudUsageState = $state<{ usage: CloudUsage | null; userId: string | null; loading: boolean; failed: boolean }>({
  usage: null,
  userId: null,
  loading: false,
  failed: false,
});

function signedInId(): string | null {
  try {
    return accountClient()?.current()?.user.id ?? null;
  } catch {
    return null;
  }
}

/** The numbers for the account that is signed in now, or null (signed out, not asked yet, or they belong to another account). */
export function currentCloudUsage(): CloudUsage | null {
  const id = signedInId();
  return id && cloudUsageState.userId === id ? cloudUsageState.usage : null;
}

let inFlight: Promise<void> | null = null;

/** Ask the server. Never throws. A failed ask keeps what was shown before (and says "can't check" only when there is nothing). */
export function refreshCloudUsage(): Promise<void> {
  if (inFlight) return inFlight;
  const client = accountClient();
  const id = signedInId();
  if (!client || !id) {
    cloudUsageState.usage = null;
    cloudUsageState.userId = null;
    cloudUsageState.failed = false;
    return Promise.resolve();
  }
  cloudUsageState.loading = true;
  inFlight = (async () => {
    try {
      const res = await client.request("rest/v1/rpc/midnote_cloud_usage", { method: "POST", body: "{}" });
      if (signedInId() !== id) return; // signed out or switched account while asking
      if (res.status < 200 || res.status >= 300) {
        breadcrumb(`cloud usage: the server answered ${res.status}`);
        if (cloudUsageState.userId !== id) cloudUsageState.failed = true;
        return;
      }
      const usage = parseCloudUsage(JSON.parse(await res.text()) as unknown);
      if (!usage) {
        breadcrumb("cloud usage: the answer was not what was expected");
        if (cloudUsageState.userId !== id) cloudUsageState.failed = true;
        return;
      }
      cloudUsageState.usage = usage;
      cloudUsageState.userId = id;
      cloudUsageState.failed = false;
    } catch {
      if (cloudUsageState.userId !== id) cloudUsageState.failed = true; // offline: keep what was there
    } finally {
      cloudUsageState.loading = false;
      inFlight = null;
    }
  })();
  return inFlight;
}
