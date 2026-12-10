// Build identity — injected at build time via Vite env vars set by
// build-android.yml, so the app itself can answer "what code is this,
// actually" without needing to cross-reference GitHub Actions runs by
// hand. Falls back to "dev" values when built locally (vite dev / a
// build not run through the CI workflow), so this never breaks local
// development.
export const BUILD_SHA: string = import.meta.env.VITE_BUILD_SHA || "dev";
export const BUILD_TIME: string = import.meta.env.VITE_BUILD_TIME || "unbuilt";

// Developer tools switch (Round G1). ON means this build carries the on-device debug panel, its Settings -> Developer page and
// the log capture behind them; OFF (the default for any build that is not asked for them) leaves all of that out, so a regular
// user build has no debug panel and no way to turn one on. The code stays in the repo: it is simply never reachable, and the
// bundler drops it (scripts/check-dev-tools-leak.mjs proves that on the finished build).
//   - `vite dev` (local work): always ON.
//   - a built app: ON only when VITE_DEV_TOOLS is exactly "on". build-andriod.yml sets it from its "dev_tools" tick-box,
//     ci-baby.yml sets it for the smoke build. Anything else (unset, "off", "true", a typo) is OFF, so a typo can never switch it on.
// Kept as ONE plain comparison on purpose: the bundler can only drop the unreachable code when it can see the answer at build time.
export const DEV_TOOLS: boolean = import.meta.env.DEV || import.meta.env.VITE_DEV_TOOLS === "on";

// Test purchases switch (Round G2). ON means this build's Plans screen can "buy" Gold or Platinum with NO payment (the test provider in
// utils/purchase.ts, backed by midnote_test_set_plan on the server, which has its own off switch). OFF (the default for a build that
// is not asked for it) has no way to buy at all, and the test code is left out of the build.
//   - `vite dev`: always ON.
//   - a built app: ON only when VITE_PAYMENTS is exactly "test" (build-andriod.yml's "test_payments" tick-box; ci-baby.yml for smoke).
// One plain comparison, so the bundler can see the answer at build time and drop what is unreachable (checked by scripts/check-dev-tools-leak.mjs).
export const PAYMENTS_TEST: boolean = import.meta.env.DEV || import.meta.env.VITE_PAYMENTS === "test";
