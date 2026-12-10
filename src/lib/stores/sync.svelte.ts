// Round C — sync, as the rest of the app sees it.
//
// A thin runes wrapper around online/syncEngine.ts (which holds all the rules) and
// online/syncRemote.ts (the server calls). This file owns the WHEN:
//   - always: when the person taps the cloud button / "Sync now"
//   - only with "Sync automatically" switched ON (Settings -> Account, OFF by default, so sync is
//     manual unless the person opts in):
//       - when the app opens (once storage is ready) and when it comes back to the foreground
//       - shortly after the person signs in
//       - about 20 seconds after the last edit, so a burst of typing is one push
// Automatic attempts back off with jitter after a failure; a tap always tries. There is no
// polling. Writes `syncStatus` only from handlers, timers and callbacks, never from an $effect.
// Even with auto sync off, deleting something forever is still RECORDED (so the next manual sync
// can tell the server); only the starting of a sync is manual.
import * as storage from "$lib/storage";
import type { Entry } from "$lib/types/entry";
import { accountClient } from "$lib/stores/account.svelte";
import { refresh as refreshEntries } from "$lib/stores/entries.svelte";
import { sync as syncTags } from "$lib/stores/tags.svelte";
import { pushToast } from "$lib/stores/toast.svelte";
import { breadcrumb } from "$lib/debug/log.svelte";
import { cancelReminderSilently, syncReminderSilently } from "$lib/utils/reminders";
import { countPending, emptyState, nextAutoTime, parseState, runSync, type SyncDeps, type SyncResult, type SyncState } from "$lib/online/syncEngine";
import { RestSyncRemote } from "$lib/online/syncRemote";
import { onSettingsApplied, settingsNote, settingsSyncPrefs, syncSettings } from "$lib/stores/settingsSync.svelte";
import { beginGlobalBusy, endGlobalBusy, setGlobalBusyLabel, setGlobalBusyProgress } from "$lib/stores/globalBusy.svelte";
import { stampSetting } from "$lib/utils/settingsStamps";
import { onSettingChanged } from "$lib/utils/settingsChanged";
import { autoSyncAllowed, explainAutoSync, planState, refreshPlan, seePlans } from "$lib/stores/plan.svelte";
import { nextPlan } from "$lib/utils/plan";
import { syncMedia } from "$lib/stores/mediaSync.svelte";
import { describeMedia } from "$lib/utils/mediaSync";
import { describeResult, describeRestore } from "$lib/online/syncMessages";

const STATE_KEY = "midnote:sync-state";
const AUTO_KEY = "midnote:sync-auto";
const CHANGE_DEBOUNCE_MS = 20_000;
const MIN_AUTO_GAP_MS = 60_000;
const SIGN_IN_DELAY_MS = 1_500;

export const syncStatus = $state({
  running: false,
  lastSyncAt: null as string | null,
  /** What the last run came to; "none" before any. */
  outcome: "none" as "none" | "ok" | "partial" | "failed" | "account-mismatch",
  title: null as string | null,
  message: null as string | null,
  /** This phone's notes belong to another account: waiting for the person to choose. */
  mismatch: false,
  /** Changes made here that haven't gone up yet. */
  waiting: 0,
  /** Just signed in on a phone that has never synced: ask whether to bring the account's notes down. */
  offerRestore: false,
  /** How the settings step of the last run went, when there is something to say ("" otherwise). */
  settingsNote: "",
});

/** The person's choice: sync by itself (on open, on return, after edits) or only when asked. Off by default. */
export const syncPrefs = $state({ auto: false });

function loadAuto(): boolean {
  try {
    return typeof localStorage !== "undefined" && localStorage.getItem(AUTO_KEY) === "on";
  } catch {
    return false;
  }
}

/**
 * Is automatic sync actually running? The person's choice AND a plan that has it (Round G1: the free plan syncs when the person
 * taps Sync now). The choice itself is kept as made, so a paid account that lapses and comes back finds it as it left it.
 * Reactive: it reads the stored choice and the plan.
 */
export function autoSyncOn(): boolean {
  return syncPrefs.auto && autoSyncAllowed();
}

/** Switch automatic sync on or off. Switching it on runs one sync now (when signed in); off drops anything waiting.
 *  Returns false when it was refused (the free plan can't switch it on); the person is told and nothing changes. */
export function setAutoSync(on: boolean): boolean {
  if (on && !autoSyncAllowed()) {
    breadcrumb("sync: automatic sync refused (needs a paid plan)");
    explainAutoSync();
    return false;
  }
  syncPrefs.auto = on;
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(AUTO_KEY, on ? "on" : "off");
  } catch {
    /* blocked or full: the choice holds until the app closes */
  }
  stampSetting(AUTO_KEY); // settings sync (Round AP): the choice follows the account, so the newest change must be known
  breadcrumb(`sync: automatic sync ${on ? "on" : "off"}`);
  if (!on) {
    stopSyncTimers();
    return true;
  }
  if (signedInUser() && !running) void syncNow({ auto: true, force: true });
  return true;
}

export type SyncOutcome = { status: "signed-out" | "skipped" | SyncResult["status"]; result?: SyncResult };

let state: SyncState = emptyState();
let applying = false;
let running: Promise<SyncOutcome> | null = null;
let failures = 0;
let nextAutoAt = 0;
let lastAttemptAt = 0;
let changeTimer: ReturnType<typeof setTimeout> | null = null;
let signInTimer: ReturnType<typeof setTimeout> | null = null;
let hooked = false;
let started = false;
let lastSeenUser: string | null = null;
/** The run in flight should end with a toast (someone tapped for it, now or when it started). */
let toastWhenDone = false;

function loadState(): SyncState {
  try {
    const raw = typeof localStorage === "undefined" ? null : localStorage.getItem(STATE_KEY);
    return raw ? parseState(JSON.parse(raw)) : emptyState();
  } catch {
    return emptyState();
  }
}

function saveState(s: SyncState): void {
  try {
    if (typeof localStorage !== "undefined") localStorage.setItem(STATE_KEY, JSON.stringify(s));
  } catch {
    /* storage full or blocked: the next run starts from what it can read */
  }
}

/** Counts what is waiting (cheap: one pass over the entries). */
export function refreshWaiting(): void {
  try {
    syncStatus.waiting = countPending(storage.loadEntries(), state);
  } catch {
    syncStatus.waiting = 0;
  }
}

/**
 * Round G5: the number on the cloud button. What is waiting to go up, worked out from the entries the screen already holds (so it
 * follows every edit, add and delete) with the same rule the push uses. Until sync has started (its saved state is not loaded yet)
 * it is whatever the last count said, so the badge never flashes a number that is not true.
 */
export function pendingFor(list: Entry[]): number {
  return started ? countPending(list, state) : syncStatus.waiting;
}

function signedInUser(): string | null {
  return accountClient()?.current()?.user.id ?? null;
}

function scheduleAuto(ms: number): void {
  if (changeTimer) clearTimeout(changeTimer);
  changeTimer = setTimeout(() => {
    changeTimer = null;
    void syncNow({ auto: true });
  }, ms);
}

// Round G1: a synced setting (or a tag) that was just changed here goes up a few seconds later, on its own. Before this, settings
// only travelled inside a notes sync run, and with automatic sync off (the default) nothing started one: turning automatic sync
// OFF, changing text size, a theme or a tag stayed on this phone until someone tapped Sync now. Only the small settings call is
// made (never the notes), and only while signed in and "Sync my settings" is on. Signed out, or another account's phone: the
// change stays stamped and goes with the first sync that is allowed.
const SETTINGS_PUSH_DELAY_MS = 3_000;
/** A restore's overlay stays at least this long overall, and its finished frame ("Restore complete", full bar) at least RESTORE_DONE_HOLD_MS,
 *  so even a tiny restore is seen as a sequence and not a flash. */
const RESTORE_MIN_SHOWN_MS = 900;
const RESTORE_DONE_HOLD_MS = 500;
let settingsTimer: ReturnType<typeof setTimeout> | null = null;

function scheduleSettingsPush(): void {
  if (!settingsSyncPrefs.on) return;
  if (!signedInUser()) return;
  if (settingsTimer) clearTimeout(settingsTimer);
  settingsTimer = setTimeout(() => {
    settingsTimer = null;
    void pushSettingsNow();
  }, SETTINGS_PUSH_DELAY_MS);
}

async function pushSettingsNow(): Promise<void> {
  const client = accountClient();
  const session = client?.current() ?? null;
  if (!client || !session) return;
  // Never merge into another account's settings on this phone's say-so: wait for the person's choice (same rule as notes).
  if (state.userId && state.userId !== session.user.id) return;
  // A notes sync that is running carries the settings step itself, but it may have passed that step before this change: let it
  // finish, then send. Sending twice is harmless (the newer change wins setting by setting).
  if (running) {
    try {
      await running;
    } catch {
      /* its own failure is reported by that run */
    }
  }
  const now = accountClient()?.current();
  if (!now || now.user.id !== session.user.id || !settingsSyncPrefs.on) return;
  breadcrumb("sync: sending a changed setting");
  await syncSettings(new RestSyncRemote((path, init) => client.request(path, init)));
}

function onSaved(): void {
  if (applying) return;
  if (!autoSyncOn()) return;
  if (!signedInUser()) return;
  scheduleAuto(CHANGE_DEBOUNCE_MS);
}

function onPurged(id: string, type: string): void {
  if (applying) return;
  // Only something the server knows about needs telling; a note that never left the phone doesn't.
  if (state.marks[id]) {
    state.purges[id] = { at: new Date().toISOString(), type };
    delete state.marks[id];
    saveState(state);
  }
  if (autoSyncOn() && signedInUser()) scheduleAuto(CHANGE_DEBOUNCE_MS);
}

function onVisible(): void {
  if (typeof document === "undefined" || document.visibilityState !== "visible") return;
  if (!autoSyncOn()) return;
  if (!signedInUser() || running) return;
  if (Date.now() - lastAttemptAt < MIN_AUTO_GAP_MS) return;
  void syncNow({ auto: true });
}

/** Call once at startup BEFORE storage loads: reads the saved state and listens for changes,
 *  so even the boot-time trash clean-up is noticed. Idempotent; never throws. */
export function initSync(): void {
  if (hooked) return;
  hooked = true;
  state = loadState();
  syncPrefs.auto = loadAuto();
  onSettingChanged(() => scheduleSettingsPush());
  // "Sync automatically" is part of settings sync (Round AP): when the choice arrives from the cloud, follow it. It does not start a
  // sync of its own (one is going on), and switching it off drops what was waiting, like the switch does.
  onSettingsApplied((keys) => {
    if (!keys.includes(AUTO_KEY)) return;
    const was = syncPrefs.auto;
    syncPrefs.auto = loadAuto();
    breadcrumb(`sync: automatic sync ${syncPrefs.auto ? "on" : "off"} (from the cloud)`);
    if (was && !syncPrefs.auto) stopSyncTimers();
  });
  syncStatus.lastSyncAt = state.lastSyncAt;
  storage.onEntrySaved(onSaved);
  storage.onEntryPurged(onPurged);
  lastSeenUser = signedInUser();
  // Signing in (or into another account) starts a sync shortly after.
  accountClient()?.onChange(() => {
    const now = signedInUser();
    if (now === lastSeenUser) return;
    lastSeenUser = now;
    if (!now) return;
    // Round G1: whether automatic sync may run depends on the plan, and for an account this phone hasn't seen yet the plan is not
    // known until the server answers. It only matters when the person's choice is "on", so only then wait for the answer; with the
    // choice off this runs at once, as before.
    if (syncPrefs.auto) {
      void refreshPlan().then(() => {
        if (signedInUser() === now) afterSignIn(now);
      });
      return;
    }
    afterSignIn(now);
  });
}

function afterSignIn(now: string): void {
  if (!autoSyncOn()) {
    // Manual mode: nothing syncs by itself. But a phone that has NEVER synced, just signed in, is most likely a new
    // phone (or a reinstall): offer, once, to bring the account's notes down. One tap; nothing is sent up.
    if (state.userId === null && state.lastSyncAt === null) {
      if (signInTimer) clearTimeout(signInTimer);
      signInTimer = setTimeout(() => {
        signInTimer = null;
        if (signedInUser() === now && !running) syncStatus.offerRestore = true;
      }, SIGN_IN_DELAY_MS);
    }
    return;
  }
  if (signInTimer) clearTimeout(signInTimer);
  signInTimer = setTimeout(() => {
    signInTimer = null;
    void syncNow({ auto: true, force: true });
  }, SIGN_IN_DELAY_MS);
}

/** Call once after storage is ready: the first sync of the session, and foreground syncs. */
export function startSync(): void {
  if (started) return;
  started = true;
  if (typeof document !== "undefined") document.addEventListener("visibilitychange", onVisible);
  refreshWaiting();
  if (autoSyncOn() && signedInUser()) void syncNow({ auto: true, force: true });
}

function scopeOf(type: string): "notes" | "todos" | "boards" | null {
  return type === "regular" ? "notes" : type === "todo" ? "todos" : type === "board" ? "boards" : null;
}

/** After entries arrived from the server: tags, reminders. Best effort, never throws. */
function afterPull(r: SyncResult): void {
  try {
    for (const id of r.appliedIds) {
      const e = storage.getEntry(id);
      if (!e) continue;
      const scope = scopeOf(e.type);
      if (scope) for (const tag of e.tags) storage.addKnownTag(scope, tag);
      if (e.reminderAt && !e.deletedAt) void syncReminderSilently(e).catch(() => {});
      else cancelReminderSilently(id);
    }
    for (const id of r.removedIds) cancelReminderSilently(id);
    refreshEntries();
    syncTags();
  } catch (err) {
    breadcrumb(`sync: after-pull housekeeping failed (${err instanceof Error ? err.message : "error"})`);
  }
}

export interface SyncNowOptions {
  /** Started by the app, not by a tap: honours the back-off, stays quiet. */
  auto?: boolean;
  /** An automatic start that must not wait for the back-off or the minimum gap. */
  force?: boolean;
  /** Take this phone's notes into the signed-in account (the person chose to). */
  adopt?: boolean;
  /** Tell the person how it went with a toast. */
  toast?: boolean;
  /** Only bring things down; send nothing (Restore from cloud). */
  pullOnly?: boolean;
  /** This is a Restore from cloud: it is worded as one. */
  restore?: boolean;
}

export function syncNow(opts: SyncNowOptions = {}): Promise<SyncOutcome> {
  if (running) {
    // A tap while the app's own sync is already running joins it, and still gets told how it went.
    if (opts.toast) toastWhenDone = true;
    return running;
  }
  const client = accountClient();
  const session = client?.current() ?? null;
  if (!client || !session) return Promise.resolve({ status: "signed-out" });
  // An automatic start only ever happens with the switch on (a timer set before it went off must not fire).
  if (opts.auto && !autoSyncOn()) return Promise.resolve({ status: "skipped" });
  if (opts.auto && !opts.force && Date.now() < nextAutoAt) return Promise.resolve({ status: "skipped" });
  if (opts.auto && state.userId && state.userId !== session.user.id && !opts.adopt) {
    // Never merge another account's notes automatically: wait for the person.
    syncStatus.mismatch = true;
    syncStatus.outcome = "account-mismatch";
    return Promise.resolve({ status: "account-mismatch" });
  }
  const userId = session.user.id;
  toastWhenDone = opts.toast === true;
  // Whatever was waiting out its pause is part of THIS run (it collects every change made so
  // far), so the pause is over. Edits made while it runs start a new one.
  if (changeTimer) {
    clearTimeout(changeTimer);
    changeTimer = null;
  }
  syncStatus.running = true;
  lastAttemptAt = Date.now();
  breadcrumb("sync: started");
  const deps: SyncDeps = {
    remote: new RestSyncRemote((path, init) => client.request(path, init)),
    local: {
      list: () => storage.loadEntries(),
      upsert: (entry) => {
        applying = true;
        try {
          return storage.upsertEntry(entry, { touch: false });
        } finally {
          applying = false;
        }
      },
      remove: (id) => {
        applying = true;
        try {
          storage.deleteEntry(id);
        } finally {
          applying = false;
        }
      },
    },
    normalize: storage.normalizeEntry,
    saveState,
    now: () => Date.now(),
    userId,
    shouldStop: () => signedInUser() !== userId,
    // Restore from cloud (Round G1): the whole-screen overlay, with a bar that follows the rows as they come down.
    ...(opts.restore
      ? {
          onProgress: (p: { done: number; total: number | null }) => {
            lastRestoreDone = p.done;
            setGlobalBusyLabel("Restoring your notes…");
            setGlobalBusyProgress(p);
          },
        }
      : {}),
  };
  let lastRestoreDone = 0;
  const restoreShownAt = Date.now();
  if (opts.restore) {
    beginGlobalBusy("Contacting the cloud…");
    setGlobalBusyProgress({ done: 0, total: null });
  }
  running = (async (): Promise<SyncOutcome> => {
    let result: SyncResult;
    try {
      result = await runSync(deps, state, { adopt: opts.adopt, pullOnly: opts.pullOnly });
    } catch (e) {
      // runSync reports its own failures; this is a bug in it. Say so, don't hang the button.
      result = { status: "failed", pushed: 0, pushedPurges: 0, pulled: 0, removed: 0, unchanged: 0, skipped: 0, heldBack: 0, rejected: [], quota: false, changedLocal: false, appliedIds: [], removedIds: [], error: { kind: "server", message: e instanceof Error ? e.message.slice(0, 80) : "error" } };
    }
    if (result.changedLocal) afterPull(result);
    // The settings step: one more request after the notes step, with its own switch. It never changes how the notes
    // run is reported; a note about it is added only when there is one (settings arrived, or it is not set up).
    let note = "";
    if ((result.status === "ok" || result.status === "partial") && !deps.shouldStop?.()) {
      if (opts.restore) {
        setGlobalBusyLabel("Restoring your settings…");
        setGlobalBusyProgress({ done: 0, total: null });
      }
      note = settingsNote(await syncSettings(deps.remote as RestSyncRemote, { pullOnly: opts.pullOnly }));
      if (opts.restore) {
        setGlobalBusyLabel("Restoring your pictures…");
        setGlobalBusyProgress({ done: 0, total: null });
      }
      // The pictures step: the uploaded themes and icons, with its own switch. Same rule: it only adds a few words.
      const pictures = describeMedia(await syncMedia(deps.remote as RestSyncRemote, { pullOnly: opts.pullOnly }));
      if (pictures) note = `${note} ${pictures}`.trim();
    }
    syncStatus.settingsNote = note;
    // A finished restore shows a full bar for a moment (a small one would flash past otherwise); a failed one just closes.
    if (opts.restore && (result.status === "ok" || result.status === "partial")) {
      setGlobalBusyLabel("Restore complete");
      setGlobalBusyProgress({ done: lastRestoreDone, total: lastRestoreDone });
      const left = Math.max(RESTORE_DONE_HOLD_MS, RESTORE_MIN_SHOWN_MS - (Date.now() - restoreShownAt));
      await new Promise<void>((resolve) => setTimeout(resolve, left));
    }
    const d0 = opts.restore ? describeRestore(result) : describeResult(result);
    const d = note ? { ...d0, description: `${d0.description} ${note}`.trim() } : d0;
    syncStatus.title = d.title;
    syncStatus.message = d.description;
    syncStatus.mismatch = result.status === "account-mismatch";
    syncStatus.outcome = result.status;
    if (result.status === "ok" || result.status === "partial") {
      failures = 0;
      nextAutoAt = 0;
      syncStatus.lastSyncAt = state.lastSyncAt;
    } else if (result.status === "failed") {
      failures++;
      const kind = result.error?.kind;
      // Signed out: nothing to retry until a sign-in. Everything else backs off with jitter.
      nextAutoAt = nextAutoTime(kind, failures, Date.now(), Math.random);
      breadcrumb(`sync: failed (${kind}) next try in ${Math.round((nextAutoAt - Date.now()) / 1000)}s`);
    }
    refreshWaiting();
    // Round G4: a free account whose cloud is full is shown where more room is
    const cloudFull = result.quota || (result.status === "failed" && result.error?.kind === "quota");
    if (toastWhenDone) pushToast({ title: d.title, description: d.description, ...(cloudFull && nextPlan(planState.plan) ? { action: seePlans, durationMs: 6000 } : {}) });
    breadcrumb(`sync: ${result.status} sent ${result.pushed}+${result.pushedPurges} got ${result.pulled}+${result.removed}`);
    return { status: result.status, result };
  })().finally(() => {
    running = null;
    syncStatus.running = false;
    if (opts.restore) endGlobalBusy();
  });
  return running;
}

/**
 * Restore from cloud: read EVERYTHING the account has from the start (not only what is new since the last sync) and bring
 * down whatever is missing here or newer there. Nothing is sent, and nothing on this phone is deleted or replaced by an
 * older copy (the newer one always wins, as in a sync). Things deleted forever are gone for good: the server keeps only
 * the latest version of each item, so this cannot go back in time.
 */
export function restoreFromCloud(): Promise<SyncOutcome> {
  if (running) {
    toastWhenDone = true;
    return running;
  }
  const me = signedInUser();
  // Only this account's own record is reset: another account's marks are never touched (a mismatch is still the person's call).
  if (me && (state.userId === null || state.userId === me)) {
    state.cursor = null;
    saveState(state);
  }
  breadcrumb("sync: restore from cloud (full re-read, nothing sent)");
  syncStatus.offerRestore = false;
  return syncNow({ pullOnly: true, restore: true, toast: true });
}

/** The person chose to take this phone's notes into the account they're signed in to now. */
export function adoptThisAccount(): Promise<SyncOutcome> {
  return syncNow({ adopt: true, toast: true });
}

/** For tests and sign-out: forget the in-memory timers. */
export function stopSyncTimers(): void {
  if (changeTimer) clearTimeout(changeTimer);
  if (signInTimer) clearTimeout(signInTimer);
  changeTimer = null;
  signInTimer = null;
  // The pending settings push is deliberately NOT cleared here: turning automatic sync off calls this right after stamping the
  // change to that very switch, and clearing it would drop the one change that most needs to go up. A push that fires after
  // signing out finds no session and does nothing.
}
