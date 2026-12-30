<script lang="ts">
  // Developer readout for reminders: what MidNote thinks is due, against what the phone's notification plugin has saved.
  // Only reached from Settings -> Developer, so it is left out of regular builds.
  import { onMount } from "svelte";
  import SettingsRow from "$lib/components/settings/SettingsRow.svelte";
  import { entries } from "$lib/stores/entries.svelte";
  import {
    allReminderNotificationIds,
    buildReminderPayload,
    formatReminderWhen,
    getBackend,
    plannedTimes,
    type PendingAlarm,
  } from "$lib/utils/reminders";

  const TEST_ENTRY = { id: "midnote-test-reminder", type: "regular" as const, title: "Test reminder", encrypted: false, reminderAt: null, reminderRepeat: null };

  let permission = $state("…");
  let alarms = $state<PendingAlarm[]>([]);
  let problem = $state("");
  let testNote = $state("");

  const rows = $derived.by(() => {
    const held = new Set(alarms.map((a) => a.id));
    return entries
      .filter((e) => !e.deletedAt)
      .map((e) => ({ e, times: plannedTimes(e) }))
      .filter((r) => r.times.length > 0)
      .map(({ e, times }) => ({
        id: e.id,
        title: e.encrypted ? "Locked note" : e.title.trim() || "Untitled",
        due: formatReminderWhen(times[0].toISOString()),
        planned: times.length,
        held: allReminderNotificationIds(e.id).filter((n) => held.has(n)).length,
      }));
  });
  const overdue = $derived(alarms.filter((a) => a.at && Date.parse(a.at) < Date.now() - 60_000));
  const broken = $derived(alarms.filter((a) => a.broken).length);

  async function refresh() {
    const backend = getBackend();
    if (!backend.supported()) {
      permission = "not on this device";
      return;
    }
    try {
      problem = "";
      permission = await backend.permissionState();
      alarms = await backend.pending();
    } catch (err) {
      problem = `Couldn't read the alarm list: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  async function test() {
    const backend = getBackend();
    if (!backend.supported()) return;
    try {
      if ((await backend.requestPermission()) !== "granted") {
        testNote = "Notifications are off for MidNote.";
        return;
      }
      await backend.createChannel();
      const at = new Date(Date.now() + 60_000);
      await backend.schedule([buildReminderPayload(TEST_ENTRY, at)]);
      testNote = `Set for ${at.toLocaleTimeString()}. Close the app and wait.`;
      await refresh();
    } catch (err) {
      testNote = `Failed: ${err instanceof Error ? err.message : String(err)}`;
    }
  }

  onMount(() => void refresh());
</script>

<SettingsRow label="Test reminder in 1 minute" desc={testNote || "Sets one that isn't tied to any note."} aria-label="Test reminder in 1 minute" onclick={() => void test()} />
<SettingsRow label="Refresh reminders" desc={`Notifications: ${permission}`} aria-label="Refresh reminders" onclick={() => void refresh()} />

<div class="readout">
  {#if problem}<p>{problem}</p>{/if}
  <p>Alarms the phone holds: {alarms.length}</p>
  {#if broken}<p>{broken} saved in the old format (will not show)</p>{/if}
  {#each overdue as a (a.id)}
    <p>Never fired: {a.title} · {formatReminderWhen(a.at ?? "")}</p>
  {/each}
  {#each rows as r (r.id)}
    <p>{r.title} · next {r.due} · held {r.held} of {r.planned}</p>
  {:else}
    <p>No note has an upcoming reminder.</p>
  {/each}
</div>

<style>
  .readout {
    font-size: 12px;
    color: var(--text-lo);
    overflow-wrap: anywhere;
  }
  .readout p {
    margin: 0 0 var(--space-2);
  }
</style>
