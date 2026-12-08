<script lang="ts">
  // Settings -> Premium (Round G2). Where a person sees which plan they are on, how much of each limit they have used, what Premium
  // adds, and gets it.
  //
  // How "getting it" works is not this screen's business: it asks the purchase provider (stores/purchase.svelte.ts). Today that is the
  // TEST provider, which switches the account to Premium with NO payment (and only in a build made with test purchases, and only
  // while the server's own test switch is on). A build without it shows "Not available yet". When real payment exists a provider that
  // takes it replaces the test one; this screen does not change.
  //
  // The table comes from the same numbers the app enforces (utils/plan.ts), so what it promises can't drift.
  import Button from "$lib/components/ui/Button/Button.svelte";
  import ConfirmDialog from "$lib/components/ui/ConfirmDialog/ConfirmDialog.svelte";
  import AuthDialog, { type AuthMode } from "$lib/components/layout/AuthDialog/AuthDialog.svelte";
  import PlanPicker from "$lib/components/settings/PlanPicker.svelte";
  import { onMount } from "svelte";
  import { account } from "$lib/stores/account.svelte";
  import { planState, currentPlanLabel, countFolders, countTags } from "$lib/stores/plan.svelte";
  import { countPictures } from "$lib/stores/pictureLimit.svelte";
  import { cloudUsageState, currentCloudUsage, refreshCloudUsage } from "$lib/stores/cloudUsage.svelte";
  import { syncStatus } from "$lib/stores/sync.svelte";
  import { formatWhen } from "$lib/online/syncMessages";
  import { purchase, buyPremium, cancelPremium, currentProvider } from "$lib/stores/purchase.svelte";
  import { ALWAYS_FREE, UNLIMITED, comparisonRows, limitsFor, premiumHighlights, spaceUsageText, usageText } from "$lib/utils/plan";
  import { BILLING_HIGHLIGHT, billingCaption, billingCards, detectCurrency, type BillingId } from "$lib/utils/pricing";

  let confirmBuy = $state(false);
  let confirmCancel = $state(false);
  let dialogOpen = $state(false);
  let dialogMode = $state<AuthMode>("signin");

  // The paywall: three options, the one in the middle pre-selected. Prices are shown only where Premium can actually be got (a build
  // without a purchase provider shows none); the currency follows the phone (naira for Nigeria, dollars otherwise).
  let billing = $state<BillingId>(BILLING_HIGHLIGHT);
  const locale = typeof navigator !== "undefined" && navigator.language ? navigator.language : "en";
  const timeZone = (() => {
    try {
      return Intl.DateTimeFormat().resolvedOptions().timeZone;
    } catch {
      return undefined;
    }
  })();
  const cards = billingCards(detectCurrency(locale, timeZone), locale);
  const highlights = premiumHighlights();

  const plan = $derived(planState.plan);
  const provider = $derived(currentProvider());
  const limits = $derived(limitsFor(plan));
  const rows = comparisonRows();

  // signed in, on the free plan, and a way to buy exists in this build
  const canChoose = $derived(account.signedIn && plan === "free" && provider.id !== "none");

  const headline = $derived(plan === "owner" ? "Owner account" : plan === "premium" ? "You're on Premium" : "You're on the free plan");
  const subline = $derived(
    plan === "owner"
      ? "Everything is on. Nothing to buy."
      : plan === "premium"
        ? "Every limit below is lifted."
        : "Premium lifts the limits below and adds automatic sync and more export formats.",
  );

  interface Meter {
    id: string;
    label: string;
    used: number;
    limit: number;
    /** shown as an amount of space ("1.4 MB of 10 MB") rather than a count */
    space?: boolean;
  }

  // The three things with a limit on this phone, and how much of each is used. A limit of "no limit" shows the count only.
  const usage: Meter[] = $derived([
    { id: "folders", label: "Folders", used: countFolders(), limit: limits.folders },
    { id: "tags", label: "Tags", used: countTags(), limit: limits.tags },
    { id: "pictures", label: "Your own pictures", used: countPictures(), limit: limits.pictures },
  ]);

  // What the cloud copy holds, as the server counts it (asked when this screen opens, and after a plan change here).
  const cloud = $derived(account.signedIn ? currentCloudUsage() : null);
  const cloudMeters: Meter[] = $derived(
    cloud
      ? [
          { id: "cloud-items", label: "Items in the cloud", used: cloud.items.used, limit: cloud.items.max },
          { id: "cloud-space", label: "Cloud space", used: cloud.bytes.used, limit: cloud.bytes.max, space: true },
          { id: "cloud-pictures", label: "Pictures in the cloud", used: cloud.pictures.used, limit: limitsFor(cloud.plan).cloudPictures.items },
          { id: "cloud-picture-space", label: "Picture space", used: cloud.pictures.bytes, limit: limitsFor(cloud.plan).cloudPictures.bytes, space: true },
        ]
      : [],
  );
  const cloudFull = $derived(cloud !== null && (cloud.items.used >= cloud.items.max || cloud.bytes.used >= cloud.bytes.max));

  onMount(() => {
    if (account.signedIn) void refreshCloudUsage();
  });

  // a plan change here changes the limits: look again once it has gone through
  function buy(): void {
    void buyPremium(billing).finally(() => void refreshCloudUsage());
  }
  function cancel(): void {
    void cancelPremium().finally(() => void refreshCloudUsage());
  }
</script>

{#snippet featureIcon(name: string)}
  <svg viewBox="0 0 24 24" width="18" height="18" fill="none" stroke="currentColor" stroke-width="2" stroke-linecap="round" stroke-linejoin="round">
    {#if name === "folders"}
      <path d="M3 7a2 2 0 0 1 2-2h4l2 2h8a2 2 0 0 1 2 2v8a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2z" />
    {:else if name === "cloud"}
      <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
    {:else if name === "ai"}
      <path d="M12 3l1.9 5.1L19 10l-5.1 1.9L12 17l-1.9-5.1L5 10l5.1-1.9z" />
    {:else}
      <path d="M12 4v11m0 0l-4-4m4 4l4-4M5 20h14" />
    {/if}
  </svg>
{/snippet}

{#snippet meter(u: Meter)}
  {@const finite = u.limit !== UNLIMITED}
  {@const full = finite && u.used >= u.limit}
  <div class="meter" data-usage={u.id}>
    <div class="meter-top">
      <span class="meter-label">{u.label}</span>
      <span class="meter-value" class:full>{u.space ? spaceUsageText(u.used, u.limit) : usageText(u.used, u.limit)}</span>
    </div>
    {#if finite}
      <div
        class="bar"
        class:full
        role="progressbar"
        aria-label={u.label}
        aria-valuemin="0"
        aria-valuemax={u.limit}
        aria-valuenow={Math.min(u.used, u.limit)}
      >
        <div class="fill" style:width={`${Math.min(100, Math.round((u.used / u.limit) * 100))}%`}></div>
      </div>
    {/if}
  </div>
{/snippet}

<div class="premium">
  <section class="hero" class:paywall={plan === "free"} aria-label="Your plan">
    <span class="orb orb-a" aria-hidden="true"></span>
    <span class="orb orb-b" aria-hidden="true"></span>
    <span class="badge" class:on={plan !== "free"}>
      <svg class="sparkle" viewBox="0 0 24 24" width="12" height="12" fill="currentColor" aria-hidden="true"><path d="M12 2l1.9 5.6L19.5 9.5l-5.6 1.9L12 17l-1.9-5.6L4.5 9.5l5.6-1.9zM19 15l.9 2.6 2.6.9-2.6.9L19 22l-.9-2.6-2.6-.9 2.6-.9z" /></svg>
      {currentPlanLabel()}
    </span>
    <h2 class="headline">{headline}</h2>
    <p class="sub">{subline}</p>

    {#if plan === "free"}
      <ul class="features" aria-label="What Premium adds">
        {#each highlights as h (h.icon)}
          <li>
            <span class="chip" aria-hidden="true">{@render featureIcon(h.icon)}</span>
            <span>{h.text}</span>
          </li>
        {/each}
      </ul>
    {/if}

    {#if canChoose}
      <PlanPicker {cards} bind:selected={billing} disabled={purchase.busy} />
      <p class="caption" role="status">{billingCaption(billing)}</p>
    {/if}

    {#if plan === "owner"}
      <!-- nothing to do: the owner account is never changed from the app -->
    {:else if !account.signedIn}
      <Button
        class="cta-btn"
        aria-label="Sign in to get Premium"
        onclick={() => {
          dialogMode = "signin";
          dialogOpen = true;
        }}>Sign in to get Premium</Button
      >
    {:else if plan === "premium"}
      {#if provider.canCancel}
        <Button variant="outline" class="cta-btn" aria-label="Switch back to Free" disabled={purchase.busy} onclick={() => (confirmCancel = true)}>Switch back to Free</Button>
      {/if}
    {:else if provider.id === "none"}
      <Button class="cta-btn" aria-label="Get Premium" disabled>Not available yet</Button>
    {:else}
      <Button class="cta-btn" aria-label="Get Premium" disabled={purchase.busy} onclick={() => (confirmBuy = true)}>{purchase.busy ? "Working…" : "Get Premium"}</Button>
    {/if}

    {#if provider.notice && account.signedIn && plan !== "owner"}
      <p class="test" role="note">{provider.notice}</p>
    {/if}
  </section>

  <section class="card" aria-label="Your usage">
    <h3 class="title">Your usage</h3>
    {#each usage as u (u.id)}
      {@render meter(u)}
    {/each}
  </section>

  {#if account.signedIn}
    <section class="card" aria-label="Your cloud usage">
      <h3 class="title">In the cloud</h3>
      {#if cloud}
        {#each cloudMeters as u (u.id)}
          {@render meter(u)}
        {/each}
        {#if cloudFull}
          <p class="fine" role="status">Your cloud is full. New items stay on this phone until there is room.</p>
        {/if}
        <p class="fine">{syncStatus.lastSyncAt ? `Last synced ${formatWhen(syncStatus.lastSyncAt)}.` : "Not synced yet."} Notes on this phone have no limit.</p>
      {:else if cloudUsageState.failed}
        <p class="fine">Can't check right now.</p>
      {:else}
        <p class="fine">Checking…</p>
      {/if}
    </section>
  {/if}

  <section class="card" aria-label="Free and Premium compared">
    <h3 class="title">What each plan has</h3>
    <div class="table-wrap">
      <table>
        <thead>
          <tr>
            <th scope="col"><span class="sr">What</span></th>
            <th scope="col" class:current={plan === "free"}>Free</th>
            <th scope="col" class:current={plan !== "free"}>Premium</th>
          </tr>
        </thead>
        <tbody>
          {#each rows as r (r.label)}
            <tr>
              <th scope="row">{r.label}</th>
              <td class:current={plan === "free"}>{r.free}</td>
              <td class:current={plan !== "free"}>{r.premium}</td>
            </tr>
          {/each}
        </tbody>
      </table>
    </div>
    <p class="always">{ALWAYS_FREE}</p>
  </section>
</div>

<ConfirmDialog
  bind:open={confirmBuy}
  title="Get Premium?"
  description={provider.confirmText}
  confirmLabel="Get Premium"
  onconfirm={buy}
/>
<ConfirmDialog
  bind:open={confirmCancel}
  title="Switch back to Free?"
  description="What you made stays. The free limits apply to new folders, tags and pictures, and to what you keep in the cloud."
  confirmLabel="Switch to Free"
  danger
  onconfirm={cancel}
/>
<AuthDialog bind:open={dialogOpen} bind:mode={dialogMode} />

<style>
  .premium {
    display: flex;
    flex-direction: column;
    gap: var(--space-4);
  }
  .hero {
    position: relative;
    overflow: hidden;
    display: flex;
    flex-direction: column;
    align-items: flex-start;
    gap: var(--space-2);
    padding: var(--space-4);
    background: var(--surface-raised);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-md);
  }
  /* the paywall look: ruled notebook lines fading out downward, and two soft glows, under everything else */
  .hero.paywall::before {
    content: "";
    position: absolute;
    inset: 0;
    background: repeating-linear-gradient(0deg, transparent 0 25px, var(--hairline) 25px 26px);
    opacity: 0.6;
    -webkit-mask-image: linear-gradient(180deg, #000 0%, transparent 80%);
    mask-image: linear-gradient(180deg, #000 0%, transparent 80%);
    pointer-events: none;
  }
  .hero.paywall {
    background:
      radial-gradient(120% 70% at 100% 0%, var(--accent-wash), transparent 62%),
      radial-gradient(90% 60% at 0% 100%, var(--accent-2-wash), transparent 62%),
      var(--surface-raised);
  }
  .orb {
    position: absolute;
    border-radius: 50%;
    filter: blur(34px);
    pointer-events: none;
    display: none;
  }
  .hero.paywall .orb {
    display: block;
  }
  .orb-a {
    width: 190px;
    height: 190px;
    right: -60px;
    top: -70px;
    background: radial-gradient(circle, var(--accent) 0%, transparent 70%);
    opacity: 0.28;
  }
  .orb-b {
    width: 160px;
    height: 160px;
    left: -50px;
    bottom: -60px;
    background: radial-gradient(circle, var(--accent-2) 0%, transparent 70%);
    opacity: 0.22;
  }
  .hero > :global(*:not(.orb)) {
    position: relative;
    z-index: 1;
  }
  .hero :global(.cta-btn) {
    width: 100%;
  }
  .features {
    list-style: none;
    margin: var(--space-2) 0 var(--space-1);
    padding: 0;
    display: flex;
    flex-direction: column;
    gap: 10px;
    width: 100%;
  }
  .features li {
    display: flex;
    align-items: center;
    gap: var(--space-3);
    font-family: var(--font-sans);
    font-size: 14px;
    color: var(--text-hi);
  }
  .chip {
    flex: none;
    display: grid;
    place-items: center;
    width: 32px;
    height: 32px;
    border-radius: 10px;
    color: var(--accent);
    background: var(--surface);
    border: 1px solid var(--hairline);
  }
  .caption {
    margin: 0 0 var(--space-1);
    width: 100%;
    text-align: center;
    font-family: var(--font-sans);
    font-size: 12px;
    color: var(--text-lo);
  }
  .sparkle {
    margin-right: 2px;
    vertical-align: -1px;
  }
  .hero.paywall .badge {
    border: none;
    color: #fff;
    background: linear-gradient(135deg, var(--accent), #6f8cff);
  }
  .badge {
    padding: 2px 10px;
    border-radius: 999px;
    border: 1px solid var(--hairline);
    color: var(--text-lo);
    font-family: var(--font-sans);
    font-size: 12px;
    font-weight: 600;
    letter-spacing: 0.02em;
  }
  .badge.on {
    border-color: var(--accent-2);
    background: var(--accent-2-wash);
    color: var(--accent-2);
  }
  .headline {
    margin: var(--space-1) 0 0;
    font-family: var(--font-sans);
    font-size: 20px;
    font-weight: 700;
    color: var(--text-hi);
  }
  .sub {
    margin: 0 0 var(--space-2);
    font-family: var(--font-sans);
    font-size: 14px;
    line-height: 1.45;
    color: var(--text-lo);
  }
  .test {
    margin: var(--space-1) 0 0;
    font-family: var(--font-sans);
    font-size: 12px;
    color: var(--text-faint);
  }
  .card {
    padding: var(--space-4);
    background: var(--surface);
    border: 1px solid var(--hairline);
    border-radius: var(--radius-md);
  }
  .title {
    margin: 0 0 var(--space-3);
    font-family: var(--font-sans);
    font-size: 14px;
    font-weight: 600;
    color: var(--text-hi);
  }
  .fine {
    margin: var(--space-2) 0 0;
    font-size: 13px;
    line-height: 1.45;
    color: var(--text-lo);
  }
  .meter + .meter {
    margin-top: var(--space-3);
  }
  .meter-top {
    display: flex;
    justify-content: space-between;
    align-items: baseline;
    gap: var(--space-3);
    margin-bottom: 6px;
    font-family: var(--font-sans);
    font-size: 14px;
  }
  .meter-label {
    color: var(--text-hi);
  }
  .meter-value {
    color: var(--text-lo);
    font-variant-numeric: tabular-nums;
  }
  .meter-value.full {
    color: var(--accent-2);
    font-weight: 600;
  }
  .bar {
    height: 6px;
    border-radius: 999px;
    overflow: hidden;
    background: var(--hairline);
  }
  .fill {
    height: 100%;
    border-radius: 999px;
    background: var(--accent);
    transition: width 0.25s ease-out;
  }
  .bar.full .fill {
    background: var(--accent-2);
  }
  .table-wrap {
    overflow-x: auto;
  }
  table {
    width: 100%;
    border-collapse: collapse;
    font-family: var(--font-sans);
    font-size: 13px;
  }
  th,
  td {
    padding: 8px 6px;
    text-align: left;
    border-bottom: 1px solid var(--hairline);
    color: var(--text-lo);
    vertical-align: top;
  }
  tbody th {
    font-weight: 500;
    color: var(--text-hi);
  }
  thead th {
    font-weight: 600;
    color: var(--text-lo);
  }
  thead th.current,
  td.current {
    color: var(--text-hi);
    background: var(--accent-wash);
  }
  tbody tr:last-child th,
  tbody tr:last-child td {
    border-bottom: none;
  }
  .always {
    margin: var(--space-3) 0 0;
    font-family: var(--font-sans);
    font-size: 12px;
    line-height: 1.45;
    color: var(--text-faint);
  }
  .sr {
    position: absolute;
    width: 1px;
    height: 1px;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
  }
  @media (prefers-reduced-motion: reduce) {
    .fill {
      transition: none;
    }
  }
</style>
