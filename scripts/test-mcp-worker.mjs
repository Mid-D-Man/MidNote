#!/usr/bin/env node
// Tests for the Claude connector Worker (workers/midnote-mcp), with NO network and NO database: Supabase is replaced by a small fake that
// answers the midnote_mcp_* functions. The Worker's own TypeScript is bundled the way wrangler would bundle it and run as it is.
//   node scripts/test-mcp-worker.mjs
// (The SQL itself is tested against a real Postgres by hand when supabase/midnote-014-mcp.sql changes: see workers/midnote-mcp/README.md.)
import { build } from "esbuild";
import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import path from "node:path";
import { fileURLToPath } from "node:url";

const root = path.join(path.dirname(fileURLToPath(import.meta.url)), "..");

async function load(entry) {
  const out = await build({ entryPoints: [path.join(root, entry)], bundle: true, format: "esm", platform: "neutral", write: false, logLevel: "silent" });
  return import(`data:text/javascript;base64,${Buffer.from(out.outputFiles[0].text).toString("base64")}`);
}

const { handle } = await load("workers/midnote-mcp/src/handler.ts");
const { htmlToText, textToHtml } = await load("workers/midnote-mcp/src/html.ts");
const { aiTextToHtml } = await load("src/lib/utils/aiNoteHtml.ts");

let passed = 0;
const failures = [];
async function test(name, fn) {
  try {
    await fn();
    passed++;
  } catch (e) {
    failures.push(`${name}\n      ${String(e.message).split("\n").slice(0, 6).join("\n      ")}`);
  }
}

// ------------------------------------------------------------------------------------------------ a fake Supabase
const KEY = "mids_" + "A".repeat(32);
const KEY_RO = "mids_" + "B".repeat(32);
const KEY_BAD = "mids_" + "C".repeat(32);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const KEYS = { [sha(KEY)]: ["read", "create"], [sha(KEY_RO)]: ["read"] };

const F1 = "00000000-0000-4000-8000-0000000000f1";
const entry = (o) => ({ id: "x", type: "regular", title: "T", tags: [], parentId: null, isPinned: false, encrypted: false, lastModified: "2026-11-20T21:15:26.156Z", ...o });
const DB = {
  overview: { ok: true, counts: { regular: 2, todo: 1, board: 1, folder: 1 }, trashed: 1, locked: 1, folders: [{ id: F1, title: "Characters", parentId: null }], tags: [{ name: "T.A.V.K", count: 3 }, { name: "work", count: 1 }] },
  list: { ok: true, total: 2, offset: 0, items: [{ id: "n1", type: "regular", title: "Ryunosuke Zero", tags: ["T.A.V.K"], parentId: F1, lastModified: "2026-11-20T21:15:26Z", isPinned: false, locked: false, snippet: "He fights with tact" }, { id: "n2", type: "regular", title: "Secret plan", tags: [], parentId: null, lastModified: "2026-12-03T09:00:00Z", isPinned: true, locked: true, snippet: null }] },
  get: {
    n1: { ok: true, found: true, id: "n1", type: "regular", lastModified: "2026-11-20T21:15:26Z", folderTitle: "Characters", entry: entry({ id: "n1", title: "Ryunosuke Zero", tags: ["T.A.V.K"], parentId: F1, content: "<div>He fights with <strong>tact</strong> &amp; patience.</div><div><br></div><div>Second line</div>", pages: [{ id: "p", name: null, content: "<div>Page two</div>" }] }) },
    t1: { ok: true, found: true, id: "t1", type: "todo", lastModified: "2026-12-01T09:00:00Z", folderTitle: null, entry: entry({ id: "t1", type: "todo", title: "Release plan", categories: ["Steps"], steps: [{ id: "s1", category: "Steps", title: "Write tests", content: "unit tests", done: true }, { id: "s2", category: "Steps", title: "Ship it", content: "", done: false }], annotations: [{ title: "Heads up", content: "beware the cache" }] }) },
    b1: { ok: true, found: true, id: "b1", type: "board", lastModified: "2026-12-02T09:00:00Z", folderTitle: null, entry: entry({ id: "b1", type: "board", title: "Story map", nodes: [{ id: "a", label: "Hero", body: "the main one" }, { id: "b", label: "Villain", body: null }], edges: [{ id: "e", source: "a", target: "b", label: "fights", directed: true }] }) },
    l1: { ok: true, found: true, id: "l1", type: "regular", lastModified: "2026-12-03T09:00:00Z", folderTitle: null, entry: entry({ id: "l1", title: "Secret plan", encrypted: true, content: "" }) },
  },
};

/** Builds a fake fetch. `state.calls` records every request; `state.createReply` / `state.down` steer the answers. */
function fakeSupabase() {
  const state = { calls: [], createReply: { ok: true }, down: false, revokeAfterAuth: false };
  const fetch = async (input, init) => {
    const body = JSON.parse(init.body);
    const fn = String(input).split("/rpc/")[1];
    state.calls.push({ url: String(input), fn, body, headers: init.headers });
    if (state.down) throw new TypeError("network down");
    const scopes = KEYS[body.p_hash];
    const json = (v) => new Response(JSON.stringify(v), { status: 200, headers: { "content-type": "application/json" } });
    if (fn === "midnote_mcp_auth") return json(scopes ? { ok: true, scopes } : { ok: false });
    if (!scopes || state.revokeAfterAuth) return json({ ok: false, error: "unauthorized" });
    if (fn === "midnote_mcp_overview") return json(DB.overview);
    if (fn === "midnote_mcp_list") return json(DB.list);
    if (fn === "midnote_mcp_get") return json(DB.get[body.p_id] ?? { ok: true, found: false });
    if (fn === "midnote_mcp_create") return json(state.createReply);
    return new Response("nope", { status: 404 });
  };
  return { fetch, state };
}

const ENV = { SUPABASE_URL: "https://x.supabase.co", SUPABASE_SECRET_KEY: "sb_secret_test" };
let n = 0;
const deps = (fetch) => ({ fetch, now: () => Date.UTC(2026, 11, 10, 12, 0, 0), uuid: () => `00000000-0000-4000-8000-${String(++n).padStart(12, "0")}` });

async function send(body, { key = KEY, headers = {}, env = ENV, method = "POST", path = "/mcp", sb = fakeSupabase(), raw } = {}) {
  const h = { "content-type": "application/json", accept: "application/json, text/event-stream", ...headers };
  if (key) h.authorization = `Bearer ${key}`;
  const res = await handle(new Request(`https://w.example${path}`, { method, headers: h, body: method === "POST" ? (raw ?? JSON.stringify(body)) : undefined }), env, deps(sb.fetch));
  const text = await res.text();
  let json = null;
  try {
    json = text ? JSON.parse(text) : null;
  } catch {}
  return { status: res.status, json, text, sb, headers: res.headers };
}

const legacy = (method, params = {}, id = 1, h = {}) => send({ jsonrpc: "2.0", id, method, params }, { headers: { "mcp-protocol-version": "2025-06-18", ...h } });
const META = { "io.modelcontextprotocol/protocolVersion": "2026-07-28", "io.modelcontextprotocol/clientInfo": { name: "t", version: "1" }, "io.modelcontextprotocol/clientCapabilities": {} };
const modern = (method, params = {}, o = {}) =>
  send({ jsonrpc: "2.0", id: 1, method, params: { ...params, _meta: META } }, { headers: { "mcp-protocol-version": "2026-07-28", "mcp-method": method, ...(o.name ? { "mcp-name": o.name } : {}), ...(o.headers ?? {}) }, ...(o.key ? { key: o.key } : {}) });
const callLegacy = (name, args, o = {}) => send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name, arguments: args } }, { headers: { "mcp-protocol-version": "2025-06-18" }, ...o });
const text = (r) => r.json.result.content[0].text;

// ------------------------------------------------------------------------------------------------ HTTP basics
await test("health: ok and configured, nothing else", async () => {
  const r = await send(null, { method: "GET", path: "/health", key: null });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json, { ok: true, configured: true });
  const r2 = await send(null, { method: "GET", path: "/health", key: null, env: {} });
  assert.deepEqual(r2.json, { ok: true, configured: false });
});
await test("GET and DELETE on /mcp are 405 (no stream, no sessions); OPTIONS 204; unknown path 404", async () => {
  assert.equal((await send(null, { method: "GET" })).status, 405);
  assert.equal((await send(null, { method: "DELETE" })).status, 405);
  assert.equal((await send(null, { method: "OPTIONS" })).status, 204);
  assert.equal((await send({}, { path: "/other" })).status, 404);
});
await test("no key, malformed key: 401 with WWW-Authenticate, and Supabase is never called", async () => {
  for (const key of [null, "mids_short", "Bearer", "x".repeat(40)]) {
    const r = await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { key });
    assert.equal(r.status, 401);
    assert.match(r.headers.get("www-authenticate") ?? "", /Bearer/);
    assert.equal(r.sb.state.calls.length, 0);
  }
});
await test("a well-shaped key Supabase refuses: 401", async () => {
  const r = await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { key: KEY_BAD });
  assert.equal(r.status, 401);
});
await test("X-API-Key works too", async () => {
  const r = await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { key: null, headers: { "x-api-key": KEY, "mcp-protocol-version": "2025-06-18" } });
  assert.equal(r.status, 200);
});
await test("only the HASH of the key reaches Supabase, with the secret key in apikey; the key never appears in a response", async () => {
  const r = await legacy("tools/list");
  for (const c of r.sb.state.calls) {
    assert.match(c.body.p_hash, /^[0-9a-f]{64}$/);
    assert.ok(!JSON.stringify(c).includes(KEY));
    assert.equal(c.headers.apikey, "sb_secret_test");
    assert.equal(c.headers.authorization, undefined);
  }
  for (const bad of [await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { key: KEY_BAD }), r]) assert.ok(!bad.text.includes(KEY) && !bad.text.includes(sha(KEY)));
});
await test("a legacy service_role JWT goes in Authorization too", async () => {
  const r = await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { env: { ...ENV, SUPABASE_SECRET_KEY: "eyJhbGciOi.fake.jwt" } });
  assert.equal(r.sb.state.calls[0].headers.authorization, "Bearer eyJhbGciOi.fake.jwt");
});
await test("kill switch and missing/wrong server config: 503", async () => {
  assert.equal((await send({}, { env: { ...ENV, MCP_ENABLED: "off" } })).status, 503);
  assert.equal((await send({}, { env: { SUPABASE_URL: "https://x.supabase.co" } })).status, 503);
  assert.equal((await send({}, { env: { ...ENV, SUPABASE_SECRET_KEY: "sb_publishable_abc" } })).status, 503);
  assert.equal((await send({}, { env: { ...ENV, SUPABASE_URL: "http://insecure.example" } })).status, 503);
});
await test("a foreign browser Origin is refused (403); claude.ai is allowed; no Origin is allowed", async () => {
  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { origin: "https://evil.example" } })).status, 403);
  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { origin: "https://claude.ai" } })).status, 200);
});
await test("bad JSON: 400 parse error; huge body: 413; empty batch: 400", async () => {
  const r = await send(null, { raw: "{nope" });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, -32700);
  assert.equal((await send(null, { raw: JSON.stringify({ x: "a".repeat(300_000) }) })).status, 413);
  assert.equal((await send([])).status, 400);
});
await test("Supabase down: 503 (nothing guessed, nothing written)", async () => {
  const sb = fakeSupabase();
  sb.state.down = true;
  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { sb })).status, 503);
});

// ------------------------------------------------------------------------------------------------ legacy protocol
await test("legacy initialize: echoes a known version, falls back to the newest legacy for an unknown one; no session id", async () => {
  const a = await legacy("initialize", { protocolVersion: "2025-03-26" });
  assert.equal(a.json.result.protocolVersion, "2025-03-26");
  assert.deepEqual(a.json.result.capabilities, { tools: { listChanged: false } });
  assert.equal(a.json.result.serverInfo.name, "midnote");
  assert.equal(a.headers.get("mcp-session-id"), null);
  const b = await legacy("initialize", { protocolVersion: "1999-01-01" });
  assert.equal(b.json.result.protocolVersion, "2025-11-25");
  const c = await send({ jsonrpc: "2.0", id: 1, method: "initialize", params: { protocolVersion: "2024-11-05" } }, {});
  assert.equal(c.json.result.protocolVersion, "2024-11-05");
});
await test("legacy notification: 202 with no body", async () => {
  const r = await send({ jsonrpc: "2.0", method: "notifications/initialized" });
  assert.equal(r.status, 202);
  assert.equal(r.text, "");
});
await test("legacy tools/list: all five for a read+create key, only the three readers for a read-only key", async () => {
  const full = await legacy("tools/list");
  assert.deepEqual(full.json.result.tools.map((t) => t.name), ["overview", "list_entries", "get_entry", "create_note", "create_todo"]);
  for (const t of full.json.result.tools) {
    assert.equal(t.inputSchema.type, "object");
    assert.equal(typeof t.annotations.readOnlyHint, "boolean");
    assert.ok(t.description.length > 20);
  }
  const ro = await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { key: KEY_RO, headers: { "mcp-protocol-version": "2025-06-18" } });
  assert.deepEqual(ro.json.result.tools.map((t) => t.name), ["overview", "list_entries", "get_entry"]);
  assert.equal(full.json.result.resultType, undefined);
});
await test("legacy: unknown method -32601, unknown tool -32602, missing name -32602, unknown protocol header 400", async () => {
  assert.equal((await legacy("resources/list")).json.error.code, -32601);
  assert.equal((await callLegacy("nope", {})).json.error.code, -32602);
  assert.equal((await send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: {} }, {})).json.error.code, -32602);
  const r = await send({ jsonrpc: "2.0", id: 1, method: "ping" }, { headers: { "mcp-protocol-version": "1999-01-01" } });
  assert.equal(r.status, 400);
});
await test("batches (2025-03-26 style): answered in one array; notifications inside are skipped", async () => {
  const r = await send([{ jsonrpc: "2.0", id: 1, method: "ping" }, { jsonrpc: "2.0", method: "notifications/initialized" }, { jsonrpc: "2.0", id: 2, method: "tools/list" }], { headers: { "mcp-protocol-version": "2025-03-26" } });
  assert.equal(r.status, 200);
  assert.deepEqual(r.json.map((x) => x.id), [1, 2]);
});

// ------------------------------------------------------------------------------------------------ modern protocol
await test("modern server/discover: versions, tools capability, instructions, caching hints", async () => {
  const r = await modern("server/discover");
  assert.equal(r.status, 200);
  const res = r.json.result;
  assert.equal(res.resultType, "complete");
  assert.equal(res.supportedVersions[0], "2026-07-28");
  assert.deepEqual(res.capabilities, { tools: {} });
  assert.equal(res._meta["io.modelcontextprotocol/serverInfo"].name, "midnote");
  assert.ok(res.instructions.includes("cloud copy"));
  assert.ok(res.ttlMs >= 0 && ["public", "private"].includes(res.cacheScope));
});
await test("modern tools/list is private and follows the key's scopes", async () => {
  const r = await modern("tools/list");
  assert.equal(r.json.result.resultType, "complete");
  assert.equal(r.json.result.cacheScope, "private");
  assert.equal(r.json.result.tools.length, 5);
  const ro = await modern("tools/list", {}, { key: KEY_RO });
  assert.equal(ro.json.result.tools.length, 3);
});
await test("modern tools/call: resultType complete and content text", async () => {
  const r = await modern("tools/call", { name: "overview", arguments: {} }, { name: "overview" });
  assert.equal(r.json.result.resultType, "complete");
  assert.equal(r.json.result.isError, false);
  assert.match(text(r), /Notes: 2, todos: 1, boards: 1, folders: 1/);
});
await test("modern header checks: version mismatch, wrong Mcp-Method, wrong/missing Mcp-Name, base64 Mcp-Name: 400 / -32020", async () => {
  const mismatch = await modern("tools/list", {}, { headers: { "mcp-protocol-version": "2025-06-18" } });
  assert.equal(mismatch.status, 400);
  assert.equal(mismatch.json.error.code, -32020);
  const wrongMethod = await modern("tools/list", {}, { headers: { "mcp-method": "tools/call" } });
  assert.equal(wrongMethod.json.error.code, -32020);
  const noName = await modern("tools/call", { name: "overview" });
  assert.equal(noName.status, 400);
  const wrongName = await modern("tools/call", { name: "overview" }, { name: "get_entry" });
  assert.equal(wrongName.json.error.code, -32020);
  const b64 = await modern("tools/call", { name: "overview", arguments: {} }, { name: `=?base64?${Buffer.from("overview").toString("base64")}?=` });
  assert.equal(b64.status, 200);
});
await test("modern: a version we do not have is 400 / -32022 listing what we do; unknown method is 404 / -32601", async () => {
  const body = { jsonrpc: "2.0", id: 1, method: "tools/list", params: { _meta: { ...META, "io.modelcontextprotocol/protocolVersion": "2027-01-01" } } };
  const r = await send(body, { headers: { "mcp-protocol-version": "2027-01-01", "mcp-method": "tools/list" } });
  assert.equal(r.status, 400);
  assert.equal(r.json.error.code, -32022);
  assert.ok(r.json.error.data.supported.includes("2026-07-28"));
  const u = await modern("resources/list");
  assert.equal(u.status, 404);
  assert.equal(u.json.error.code, -32601);
});
await test("a modern header on a request with no modern _meta is refused, not guessed at", async () => {
  const r = await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { headers: { "mcp-protocol-version": "2026-07-28" } });
  assert.equal(r.status, 400);
});

// ------------------------------------------------------------------------------------------------ the tools
await test("overview text", async () => {
  const t = text(await callLegacy("overview", {}));
  assert.match(t, /In the trash: 1\. Locked \(content hidden\): 1\./);
  assert.match(t, new RegExp(`${F1} — Characters`));
  assert.match(t, /T\.A\.V\.K × 3/);
});
await test("list_entries: passes filters to SQL as parameters, formats results", async () => {
  const r = await callLegacy("list_entries", { query: " tact ", type: "note", tag: "T.A.V.K", folder_id: F1, updated_since: "2026-12-01", limit: 5, offset: 2 });
  const call = r.sb.state.calls.find((c) => c.fn === "midnote_mcp_list").body;
  assert.equal(call.p_type, "regular");
  assert.equal(call.p_query, "tact");
  assert.equal(call.p_folder, F1);
  assert.equal(call.p_since, "2026-12-01T00:00:00.000Z");
  assert.equal(call.p_limit, 5);
  assert.equal(call.p_offset, 2);
  const t = text(r);
  assert.match(t, /^1–2 of 2:/);
  assert.match(t, /note "Ryunosuke Zero" \[T\.A\.V\.K\] — id n1/);
  assert.match(t, /🔒locked/);
  assert.match(t, /He fights with tact/);
});
await test("list_entries: bad arguments are tool errors the model can fix, not crashes", async () => {
  for (const args of [{ type: "banana" }, { limit: 0 }, { limit: 500 }, { limit: "3" }, { updated_since: "soon" }, { query: 5 }, { offset: -1 }]) {
    const r = await callLegacy("list_entries", args);
    assert.equal(r.status, 200);
    assert.equal(r.json.result.isError, true, JSON.stringify(args));
    assert.equal(r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_list").length, 0);
  }
});
await test("get_entry: a note with HTML, a second page and a folder", async () => {
  const t = text(await callLegacy("get_entry", { id: "n1" }));
  assert.match(t, /^Title: Ryunosuke Zero\nType: note\nID: n1\nFolder: Characters \(/);
  assert.match(t, /He fights with \*\*tact\*\* & patience\.\n\nSecond line/);
  assert.match(t, /--- Page 2 ---\nPage two/);
  assert.match(t, /Tags: T\.A\.V\.K/);
});
await test("get_entry: a todo (steps with done state, notes), a board (nodes and connections)", async () => {
  const t = text(await callLegacy("get_entry", { id: "t1" }));
  assert.match(t, /## Steps\n- \[x\] Write tests — unit tests\n- \[ \] Ship it/);
  assert.match(t, /## Notes\n- Heads up: beware the cache/);
  const b = text(await callLegacy("get_entry", { id: "b1" }));
  assert.match(b, /- Hero: the main one\n- Villain/);
  assert.match(b, /- Hero → Villain \(fights\)/);
});
await test("get_entry: locked says so and shows nothing; unknown id is an error", async () => {
  const l = text(await callLegacy("get_entry", { id: "l1" }));
  assert.match(l, /Status: locked/);
  assert.match(l, /not available here/);
  const r = await callLegacy("get_entry", { id: "nope" });
  assert.equal(r.json.result.isError, true);
  assert.equal((await callLegacy("get_entry", {})).json.result.isError, true);
});
await test("a key revoked between the check and the tool is a 401, not data", async () => {
  const sb = fakeSupabase();
  sb.state.revokeAfterAuth = true;
  const r = await callLegacy("overview", {}, { sb });
  assert.equal(r.status, 401);
});

async function created(name, args, o = {}) {
  const r = await callLegacy(name, args, o);
  const call = r.sb.state.calls.find((c) => c.fn === "midnote_mcp_create");
  return { r, entry: call?.body.p_entry, call };
}
await test("create_note: an entry in exactly the app's shape, AI Generated tag, only known tags, real folder", async () => {
  const { r, entry: e, call } = await created("create_note", { title: "  Plan   for Monday ", content: "# Goals\n- one\n- two\n\nSome **bold** words", folder_id: F1, tags: ["t.a.v.k", "unknown-tag", "work"] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Created note "Plan for Monday" \(id 00000000-0000-4000-8000-/);
  assert.match(text(r), /unknown-tag/);
  assert.equal(call.body.p_hash.length, 64);
  assert.equal(e.type, "regular");
  assert.equal(e.title, "Plan for Monday");
  assert.deepEqual(e.tags, ["T.A.V.K", "work", "AI Generated"]);
  assert.equal(e.parentId, F1);
  assert.equal(e.lastModified, "2026-12-10T12:00:00.000Z");
  assert.equal(e.content, "<div><strong>Goals</strong></div><ul><li><div>one</div></li><li><div>two</div></li></ul><div></div><div>Some <strong>bold</strong> words</div>");
  for (const k of ["id", "pages", "page1Name", "isBookmarked", "encrypted", "struck", "isPinned", "headerTheme", "bodyTheme", "icon", "lockKeyMode", "lockedPayload", "lockedKeyFile", "deletedAt", "reminderAt", "reminderRepeat", "comments"]) assert.ok(k in e, `missing ${k}`);
  assert.equal(e.encrypted, false);
  assert.equal(e.deletedAt, null);
});
await test("create_note: html in the text is escaped, never stored as html", async () => {
  const { entry: e } = await created("create_note", { title: "x", content: "<script>alert(1)</script> & <b>x</b>" });
  assert.ok(!e.content.includes("<script"));
  assert.ok(e.content.includes("&lt;script&gt;"));
});
await test("create_note: refuses what the SQL would not take, before asking it", async () => {
  for (const args of [{ content: "x" }, { title: "   ", content: "x" }, { title: "x" }, { title: "x", content: 5 }, { title: "x", content: "y", folder_id: "not-a-folder" }, { title: "x", content: "y", tags: "a" }, { title: "x", content: "y", tags: Array(11).fill("a") }, { title: "x".repeat(201), content: "y" }]) {
    const r = await callLegacy("create_note", args);
    assert.equal(r.json.result.isError, true, JSON.stringify(args).slice(0, 80));
    assert.equal(r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_create").length, 0);
  }
});
await test("create_todo: steps become the app's step objects; done and details kept", async () => {
  const { r, entry: e } = await created("create_todo", { title: "Release", steps: [{ title: "Write tests", details: "unit", done: true }, { title: "Ship" }] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.equal(e.type, "todo");
  assert.deepEqual(e.categories, ["Steps"]);
  assert.deepEqual(e.steps.map((s) => [s.title, s.content, s.done, s.category]), [["Write tests", "unit", true, "Steps"], ["Ship", "", false, "Steps"]]);
  assert.equal(new Set(e.steps.map((s) => s.id)).size, 2);
  assert.deepEqual(e.annotations, []);
  assert.ok(e.tags.includes("AI Generated"));
});
await test("create_todo: no steps / empty step / too many steps are refused", async () => {
  for (const args of [{ title: "x", steps: [] }, { title: "x" }, { title: "x", steps: [{ title: " " }] }, { title: "x", steps: [{}] }, { title: "x", steps: Array.from({ length: 201 }, () => ({ title: "s" })) }]) {
    assert.equal((await callLegacy("create_todo", args)).json.result.isError, true);
  }
});
await test("a read-only key cannot create, and is told why (SQL is never reached)", async () => {
  const r = await send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "create_note", arguments: { title: "x", content: "y" } } }, { key: KEY_RO, headers: { "mcp-protocol-version": "2025-06-18" } });
  assert.equal(r.json.result.isError, true);
  assert.match(text(r), /read-only/);
  assert.equal(r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_create").length, 0);
});
await test("create failures from SQL become plain messages: cloud full, rate limited, anything else", async () => {
  for (const [reply, re] of [[{ ok: false, error: "cloud-full", message: "entry limit reached" }, /cloud storage is full/], [{ ok: false, error: "rate-limited" }, /Too many entries/], [{ ok: false, error: "exists" }, /could not be created/]]) {
    const sb = fakeSupabase();
    sb.state.createReply = reply;
    const r = await callLegacy("create_note", { title: "x", content: "y" }, { sb });
    assert.equal(r.json.result.isError, true);
    assert.match(text(r), re);
  }
});

// ------------------------------------------------------------------------------------------------ text conversion
const SAMPLES = [
  "",
  "one line",
  "line one\nline two",
  "para one\n\npara two",
  "# Heading\ntext under it",
  "- a\n- b\n\n- c",
  "1. first\n2. second\n3) third",
  "- [ ] open\n- [x] done",
  "**bold** and *italic* and ~~gone~~ and `code`",
  "snake_case_name and 2*3*4 stay as they are",
  "a < b && c > d",
  "---\nafter a rule",
  "```\ncode fence\n```\nafter",
  "  indented\ttext  ",
  "line\r\nwith\r\ncrlf",
  "• bullet char\n• another",
  "5. starts at five\n6. six",
  "trailing blanks\n\n\n",
  "mix\n- list item\ntext right after\n1. numbered",
  "Ünïcödé — “quotes” and emoji 🙂",
];
await test("textToHtml gives the SAME html as the app's own aiTextToHtml on every sample", () => {
  for (const s of SAMPLES) assert.equal(textToHtml(s), aiTextToHtml(s), JSON.stringify(s));
});
await test("htmlToText: lines, blank lines, lists, checklists, marks, entities", () => {
  assert.equal(htmlToText("<div>A</div><div><br></div><div>B</div>"), "A\n\nB");
  assert.equal(htmlToText("<div>A</div><div></div><div>B</div>"), "A\n\nB");
  assert.equal(htmlToText("<ul><li><div>one</div></li><li><div>two</div></li></ul>"), "- one\n- two");
  assert.equal(htmlToText('<ol start="3"><li>x</li><li>y</li></ol>'), "3. x\n4. y");
  assert.equal(htmlToText('<ul data-type="taskList"><li data-type="taskItem" data-checked="true"><div>done</div></li><li data-type="taskItem" data-checked="false"><div>todo</div></li></ul>'), "[x] done\n[ ] todo");
  assert.equal(htmlToText("<div>a <strong>b</strong> <em>c</em> <s>d</s> &amp; &lt;e&gt; &#39;f&#39; &nbsp;g</div>"), "a **b** *c* ~~d~~ & <e> 'f'  g");
  assert.equal(htmlToText("x<br>y"), "x\ny");
  assert.equal(htmlToText("<script>evil()</script><div>safe</div>"), "safe");
  assert.equal(htmlToText("<div>a\u200bb\u00a0c</div>"), "ab c");
  assert.equal(htmlToText(""), "");
  assert.equal(htmlToText("<ul><li>outer<ul><li>inner</li></ul></li></ul>"), "- outer\n  - inner");
});
await test("round trip: what Claude writes reads back the same", () => {
  const src = "Title line\n\n- one\n- two\n\nclosing **bold** line";
  assert.equal(htmlToText(textToHtml(src)), src);
});

// ------------------------------------------------------------------------------------------------ report
if (failures.length) {
  console.error(`\n${failures.length} FAILED, ${passed} passed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}\n`);
  process.exit(1);
}
console.log(`MCP Worker: ${passed} tests passed.`);
