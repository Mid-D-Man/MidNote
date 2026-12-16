<script lang="ts">
  import Button from "$lib/components/ui/Button/Button.svelte";
  import Sheet from "$lib/components/ui/Sheet/Sheet.svelte";
  import BurgerIcon from "$lib/components/ui/BurgerIcon/BurgerIcon.svelte";
  import Spinner from "$lib/components/ui/Spinner/Spinner.svelte";
  import AuthDialog, { type AuthMode } from "$lib/components/layout/AuthDialog/AuthDialog.svelte";
  import SettingsSheet from "$lib/components/layout/SettingsSheet/SettingsSheet.svelte";
  import TrashSheet from "$lib/components/layout/TrashSheet/TrashSheet.svelte";
  import { goto } from "$app/navigation";
  import { onDestroy } from "svelte";
  import { pendingFor, syncNow, syncStatus } from "$lib/stores/sync.svelte";
  import { account } from "$lib/stores/account.svelte";
  import { entries } from "$lib/stores/entries.svelte";
  import { planState } from "$lib/stores/plan.svelte";
  import { appHeaderTheme } from "$lib/stores/settings.svelte";
  import { resolveTheme, hexToRgba, getImageTextColorVars } from "$lib/utils/themePalette";
  import { customThemes } from "$lib/stores/customThemes.svelte";

  let menuOpen = $state(false);
  let authOpen = $state(false);
  let authMode = $state<AuthMode>("signin");

  function openAuth(mode: AuthMode) {
    menuOpen = false;
    authMode = account.emailFlows ? mode : "signin";
    authOpen = true;
  }
  let settingsOpen = $state(false);
  let trashOpen = $state(false);

  // This <header> — hamburger, "MidNote" wordmark, sync icon — is what
  // the landing-page "Header" theme slot actually means (confirmed
  // against a real annotated screenshot: this bar specifically, not the
  // Notes/Todos tab row below it, which is genuinely part of "Body"
  // now — see +page.svelte's pageBodyStyle comment). Self-contained,
  // same pattern as NoteEditorHeader/TodoHeader's own headerStyle:
  // this component owns its own theme resolution rather than the
  // parent computing and passing down a style string.
  const resolvedHeaderTheme = $derived(resolveTheme(appHeaderTheme.value, customThemes));
  const headerStyle = $derived(
    resolvedHeaderTheme.kind === "color"
      ? `background: ${hexToRgba(resolvedHeaderTheme.color, 0.16)};`
      : resolvedHeaderTheme.kind === "image"
        ? // BUGFIX: this was written in the same round that fixed the
          // header/body mapping (before the colorthief contrast system
          // existed) and never got backfilled — the h1/icon buttons
          // below had no dynamic contrast handling at all until now,
          // same class of gap as NoteEditorHeader/TodoHeader's identical
          // fix.
          `background-image: linear-gradient(rgba(4,6,16,0.35), rgba(4,6,16,0.35)), url(${resolvedHeaderTheme.dataUrl}); background-size: cover; background-position: center; ${getImageTextColorVars(resolvedHeaderTheme.textColor)}`
        : "",
  );

  // The red number on the cloud button: changes made here that have not gone up yet. Only when signed in (signed out nothing can
  // go up), never above 99. It follows every edit because it is worked out from the entries themselves.
  const waiting = $derived.by(() => {
    void syncStatus.waiting; // a finished run and the first count at start-up both land here
    void syncStatus.lastSyncAt;
    return account.signedIn ? pendingFor(entries) : 0;
  });
  const waitingText = $derived(waiting > 99 ? "99+" : String(waiting));

  // Tapping the logo answers with a wave across the bar from where the finger was, and a glow on the mark.
  let headerEl = $state<HTMLElement | null>(null);
  let wave = $state<{ id: number; x: number } | null>(null);
  let waveTimer: ReturnType<typeof setTimeout> | null = null;
  function pingLogo(e: MouseEvent) {
    const box = headerEl?.getBoundingClientRect();
    wave = { id: (wave?.id ?? 0) + 1, x: box ? Math.max(0, e.clientX - box.left) : 40 };
    if (waveTimer) clearTimeout(waveTimer);
    waveTimer = setTimeout(() => {
      wave = null;
      waveTimer = null;
    }, 1100);
  }
  onDestroy(() => {
    if (waveTimer) clearTimeout(waveTimer);
  });

  // The cloud button. Signed out it opens sign-in; signed in it syncs now and says how it went.
  function handleSync() {
    if (!account.signedIn) {
      openAuth("signin");
      return;
    }
    void syncNow({ toast: true });
  }
</script>

<header class="app-header" style={headerStyle} bind:this={headerEl}>
  {#if wave}
    {#key wave.id}
      <span class="wave" aria-hidden="true" style:--wx="{wave.x}px"></span>
      <span class="ring" aria-hidden="true" style:--wx="{wave.x}px"></span>
    {/key}
  {/if}

  <Button variant="ghost" size="icon" aria-label="Open menu" onclick={() => (menuOpen = true)}>
    <BurgerIcon open={menuOpen} />
  </Button>

  <h1>
    <button type="button" class="brand" aria-label="MidNote" onclick={pingLogo}>
      <img src="/midnote-logo.svg" alt="" class="logo-mark" class:glow={wave !== null} />
      MidNote
    </button>
  </h1>

  <div class="actions">
    <Button variant="ghost" size="icon" class="premium-btn" aria-label="Plans" onclick={() => void goto("/settings/premium")}>
      <svg viewBox="0 0 24 24" width="20" height="20" fill={planState.plan === "free" ? "none" : "currentColor"} stroke="currentColor" stroke-width="2" stroke-linejoin="round" stroke-linecap="round">
        <path d="M3 8l4.5 4L12 5l4.5 7L21 8l-2 11H5L3 8z" />
      </svg>
    </Button>

    <Button
      variant="ghost"
      size="icon"
      class="has-badge {syncStatus.running ? 'is-syncing' : ''}"
      aria-label="Cloud sync"
      aria-busy={syncStatus.running}
      aria-describedby={waiting > 0 ? "cloud-waiting" : undefined}
      onclick={handleSync}
    >
      <!-- While a sync runs the cloud turns into a spinner. A tap during the run still just joins it (see syncNow), so nothing is sent twice. -->
      {#if syncStatus.running}
        <Spinner />
      {:else}
        <svg viewBox="0 0 24 24" width="20" height="20" fill="none" stroke="currentColor" stroke-width="2">
          <path d="M18 10h-1.26A8 8 0 1 0 9 20h9a5 5 0 0 0 0-10z" />
        </svg>
      {/if}
      {#if waiting > 0}
        <span class="count" aria-hidden="true" data-count={waiting}>{waitingText}</span>
      {/if}
    </Button>
    {#if waiting > 0}
      <span id="cloud-waiting" class="sr-only">{waiting === 1 ? "1 change" : `${waiting} changes`} waiting to be sent</span>
    {/if}
  </div>
</header>

<!-- The menu's Back button is the burger icon turned into a cross, where the burger was (same height and spot as the burger in the bar above): tapping it closes the menu -->
<Sheet bind:open={menuOpen} side="left" title="Menu" onBack={() => (menuOpen = false)} matchAppHeader>
  {#snippet backIcon()}<BurgerIcon playIn />{/snippet}
  <nav class="menu-nav">
    <Button variant="ghost" onclick={() => { menuOpen = false; trashOpen = true; }}>
      Trash
    </Button>
    {#if account.signedIn}
      <Button variant="ghost" aria-label="Open account" onclick={() => { menuOpen = false; void goto("/settings/account"); }}>
        Account
      </Button>
    {:else}
      <Button variant="ghost" aria-label="Open login" onclick={() => openAuth("signin")}>
        Login
      </Button>
      {#if account.emailFlows}
        <Button variant="ghost" aria-label="Open sign up" onclick={() => openAuth("signup")}>
          Sign Up
        </Button>
      {/if}
    {/if}
    <Button variant="ghost" aria-label="Open settings" onclick={() => { menuOpen = false; settingsOpen = true; }}>
      Settings
    </Button>
  </nav>
</Sheet>

<AuthDialog bind:open={authOpen} bind:mode={authMode} />
<!-- Back returns to the Menu this was opened from. -->
<SettingsSheet bind:open={settingsOpen} onBack={() => { settingsOpen = false; menuOpen = true; }} />
<!-- Back returns to the Menu this was opened from. -->
<TrashSheet bind:open={trashOpen} onBack={() => { trashOpen = false; menuOpen = true; }} />

<style>
  .app-header {
    position: relative;
    overflow: hidden;
    height: var(--app-header-height);
    border-bottom: 1px solid var(--hairline);
    background: var(--surface);
    padding: 0 var(--space-4);
    display: flex;
    align-items: center;
    justify-content: space-between;
  }
  .actions {
    display: flex;
    align-items: center;
    gap: 2px;
  }
  .app-header :global(.premium-btn) {
    color: var(--accent-2);
  }
  .app-header :global(.has-badge) {
    position: relative;
    overflow: visible;
  }
  .app-header :global(.is-syncing) {
    cursor: progress;
  }
  /* the red ball: how many changes have not gone up yet (99+ at most) */
  .count {
    position: absolute;
    top: 2px;
    right: 0;
    min-width: 17px;
    height: 17px;
    padding: 0 4px;
    box-sizing: border-box;
    display: grid;
    place-items: center;
    border-radius: 999px;
    font-family: var(--font-sans);
    font-size: 10px;
    font-weight: 700;
    line-height: 1;
    font-variant-numeric: tabular-nums;
    color: #fff;
    background: #e5484d;
    border: 1.5px solid var(--surface);
    pointer-events: none;
  }
  .sr-only {
    position: absolute;
    width: 1px;
    height: 1px;
    margin: -1px;
    padding: 0;
    overflow: hidden;
    clip: rect(0 0 0 0);
    white-space: nowrap;
    border: 0;
  }
  /* the logo: a plain button, looking like it did */
  .brand {
    display: flex;
    align-items: center;
    gap: var(--space-2);
    padding: 4px 6px;
    margin: 0 -6px;
    font: inherit;
    color: inherit;
    background: none;
    border: none;
    border-radius: var(--radius-md);
    cursor: pointer;
    -webkit-tap-highlight-color: transparent;
  }
  .logo-mark.glow {
    animation: logo-glow 0.9s ease-out;
  }
  /* a wave of light from where the logo was tapped across the whole bar, and a ring behind it */
  .wave,
  .ring {
    position: absolute;
    left: var(--wx, 40px);
    top: 50%;
    width: 44px;
    height: 44px;
    margin: -22px 0 0 -22px;
    border-radius: 50%;
    pointer-events: none;
    transform: scale(0);
  }
  .wave {
    background: radial-gradient(circle, var(--accent) 0%, transparent 68%);
    animation: wave-out 0.95s ease-out forwards;
  }
  .ring {
    border: 2px solid var(--accent-2);
    animation: ring-out 0.8s ease-out 0.05s forwards;
  }
  @keyframes wave-out {
    0% {
      transform: scale(0);
      opacity: 0.55;
    }
    100% {
      transform: scale(26);
      opacity: 0;
    }
  }
  @keyframes ring-out {
    0% {
      transform: scale(0);
      opacity: 0.9;
    }
    100% {
      transform: scale(18);
      opacity: 0;
    }
  }
  @keyframes logo-glow {
    0% {
      box-shadow: 0 0 0 0 rgba(201, 162, 75, 0);
    }
    35% {
      box-shadow: 0 0 14px 6px rgba(201, 162, 75, 0.85);
    }
    100% {
      box-shadow: 0 0 0 0 rgba(201, 162, 75, 0);
    }
  }
  @media (prefers-reduced-motion: reduce) {
    .wave,
    .ring {
      display: none;
    }
    .logo-mark.glow {
      animation: none;
      box-shadow: 0 0 10px 3px rgba(201, 162, 75, 0.7);
    }
  }
  h1 {
    font-family: var(--font-display);
    font-size: 17px;
    /* Same fallback pattern as Button.svelte's .btn-ghost — see that
       file's comment. Falls back to the normal token when no header
       theme (or a non-image one) is active. */
    color: var(--theme-text-hi, var(--text-hi));
    margin: 0;
    display: flex;
    align-items: center;
    gap: var(--space-2);
  }
  /* The logo's own colors (black base, green/blue-violet accents) are
     baked into the SVG's fill attributes, not currentColor — they can't
     adapt to dark mode / a header theme the way the "MidNote" text next
     to it does. A small light backdrop keeps the (mostly black) mark
     visible against this app's dark-mode default (--surface is a
     near-black navy there — a black logo directly on it would all but
     disappear) without needing a second logo asset for now. */
  .logo-mark {
    width: 22px;
    height: 22px;
    padding: 2px;
    border-radius: var(--radius-sm);
    background: #ffffff;
    flex-shrink: 0;
  }
  .menu-nav {
    display: flex;
    flex-direction: column;
    gap: var(--space-2);
    margin-top: var(--space-4);
  }
</style>
