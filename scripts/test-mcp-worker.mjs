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
const { layoutBoard } = await load("src/lib/utils/aiBoardLayout.ts");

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
const KEY_RW = "mids_" + "D".repeat(32);
const KEY_BAD = "mids_" + "C".repeat(32);
const sha = (s) => createHash("sha256").update(s).digest("hex");
const KEYS = { [sha(KEY)]: ["read", "create"], [sha(KEY_RO)]: ["read"], [sha(KEY_RW)]: ["read", "create", "update", "delete"] };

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

// entries for the change tools: a versioned note, an unversioned one, a multi-page one, one in the Trash, a folder, a board with positions
const STEP_A = { id: "s1", category: "Steps", title: "Write tests", content: "unit tests", done: true };
const STEP_B = { id: "s2", category: "Steps", title: "Ship it", content: "", done: false };
Object.assign(DB.get, {
  n3: { ok: true, found: true, id: "n3", type: "regular", lastModified: "2026-12-05T10:00:00Z", folderTitle: null, entry: entry({ id: "n3", title: "Plan v2", tags: ["work", "AI Generated"], content: "<div>old text</div>", pages: [] }) },
  n4: { ok: true, found: true, id: "n4", type: "regular", lastModified: "2026-12-06T10:00:00Z", folderTitle: null, entry: entry({ id: "n4", title: "Old   notes", tags: [], content: "<div>x</div>", pages: [] }) },
  n5: { ok: true, found: true, id: "n5", type: "regular", lastModified: "2026-12-06T11:00:00Z", folderTitle: null, entry: entry({ id: "n5", title: "Two pages", content: "<div>a</div>", pages: [{ id: "p", name: null, content: "<div>b</div>" }] }) },
  tr1: { ok: true, found: true, id: "tr1", type: "regular", lastModified: "2026-12-07T10:00:00Z", folderTitle: null, entry: entry({ id: "tr1", title: "Binned", content: "<div>x</div>", pages: [], deletedAt: "2026-12-07T10:00:00.000Z" }) },
  fo1: { ok: true, found: true, id: "fo1", type: "folder", lastModified: "2026-12-07T10:00:00Z", folderTitle: null, entry: entry({ id: "fo1", type: "folder", title: "Characters" }) },
  fo2: { ok: true, found: true, id: "fo2", type: "folder", lastModified: "2026-12-08T10:00:00Z", folderTitle: null, entry: entry({ id: "fo2", type: "folder", title: "Old ideas", deletedAt: "2026-12-08T10:00:00.000Z" }) },
  t1: { ok: true, found: true, id: "t1", type: "todo", lastModified: "2026-12-01T09:00:00Z", folderTitle: null, entry: entry({ id: "t1", type: "todo", title: "Release plan", tags: ["work"], categories: ["Steps"], steps: [STEP_A, STEP_B], annotations: [{ title: "Heads up", content: "beware the cache" }] }) },
  b1: {
    ok: true, found: true, id: "b1", type: "board", lastModified: "2026-12-02T09:00:00Z", folderTitle: null,
    entry: entry({ id: "b1", type: "board", title: "Story map", tags: [], nodes: [{ id: "a", kind: "text", x: 40, y: 40, label: "Hero", body: "the main one", customIconId: null }, { id: "b", kind: "text", x: 300, y: 500, label: "Villain", body: null, customIconId: null }], edges: [{ id: "e", source: "a", target: "b", label: "fights", directed: true }] }),
  },
});

/** Builds a fake fetch. `state.calls` records every request; `state.createReply` / `state.down` steer the answers. */
function fakeSupabase() {
  const state = {
    calls: [],
    createReply: { ok: true },
    findItems: [],
    modifyReply: { ok: true, lastModified: "2026-12-10T12:00:00Z" },
    tagRoom: { ok: true, plan: "free", limit: 20, used: 2 },
    folderCreateReply: { ok: true },
    folderModifyReply: { ok: true, lastModified: "2026-12-10T12:00:00Z", affected: 1 },
    down: false,
    revokeAfterAuth: false,
  };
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
    if (fn === "midnote_mcp_find_notes") return json({ ok: true, items: state.findItems });
    if (fn === "midnote_mcp_modify") return json(state.modifyReply);
    if (fn === "midnote_mcp_tag_room") return json(state.tagRoom);
    if (fn === "midnote_mcp_folder_create") return json(state.folderCreateReply);
    if (fn === "midnote_mcp_folder_modify") return json(state.folderModifyReply);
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
await test("legacy tools/list: seven for a read+create key, only the three readers for a read-only key", async () => {
  const full = await legacy("tools/list");
  assert.deepEqual(full.json.result.tools.map((t) => t.name), ["overview", "list_entries", "get_entry", "create_note", "create_todo", "create_board", "create_folder"]);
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
  assert.equal(r.json.result.tools.length, 7);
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
  assert.match(b, /- Hero \(node id a\): the main one\n- Villain \(node id b\)/);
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
await test("create_note: an entry in exactly the app's shape, AI Generated tag, known tags kept, a new tag made while the plan has room, real folder", async () => {
  const { r, entry: e, call } = await created("create_note", { title: "  Plan   for Monday ", content: "# Goals\n- one\n- two\n\nSome **bold** words", folder_id: F1, tags: ["t.a.v.k", "unknown-tag", "work"] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Created note "Plan for Monday v1" \(id 00000000-0000-4000-8000-/);
  assert.match(text(r), /New tags created: unknown-tag/);
  assert.equal(call.body.p_hash.length, 64);
  assert.equal(e.type, "regular");
  assert.equal(e.title, "Plan for Monday v1");
  assert.deepEqual(e.tags, ["T.A.V.K", "work", "unknown-tag", "AI Generated"]);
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
  assert.match(text(r), /not allowed to create/);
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


// ------------------------------------------------------------------------------------------------ round 2: boards, changing, the Trash, the person's rules
const rw = (name, args, o = {}) => callLegacy(name, args, { key: KEY_RW, ...o });
const modifyCall = (r) => r.sb.state.calls.find((c) => c.fn === "midnote_mcp_modify");
const createCall = (r) => r.sb.state.calls.find((c) => c.fn === "midnote_mcp_create");
const FULL = ["overview", "list_entries", "get_entry", "create_note", "create_todo", "create_board", "create_folder", "update_note", "update_todo", "update_board", "update_folder", "delete_entry", "restore_entry"];

await test("a key with update and delete sees all thirteen tools; the instructions point at the person's rules note", async () => {
  const r = await send({ jsonrpc: "2.0", id: 1, method: "tools/list" }, { key: KEY_RW, headers: { "mcp-protocol-version": "2025-06-18" } });
  assert.deepEqual(r.json.result.tools.map((t) => t.name), FULL);
  const del = r.json.result.tools.find((t) => t.name === "delete_entry");
  assert.match(del.description, /Trash/);
  const init = await legacy("initialize", { protocolVersion: "2025-06-18", capabilities: {}, clientInfo: { name: "t", version: "1" } });
  assert.match(init.json.result.instructions, /Claude connector rules/);
  assert.match(init.json.result.instructions, /expected_version/);
});
await test("a key without update/delete cannot call those tools, and the database is never reached", async () => {
  for (const [name, args, re] of [["update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", content: "x" }, /not allowed to change/], ["delete_entry", { id: "n3", expected_version: "2026-12-05T10:00:00Z" }, /not allowed to delete/]]) {
    const r = await callLegacy(name, args);
    assert.equal(r.json.result.isError, true);
    assert.match(text(r), re);
    assert.equal(r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_modify").length, 0);
  }
});

await test("rule 2: create_note puts a version number in the name (v1), and keeps one the person's text already has", async () => {
  const a = await callLegacy("create_note", { title: "Meeting notes", content: "x" });
  assert.equal(createCall(a).body.p_entry.title, "Meeting notes v1");
  const b = await callLegacy("create_note", { title: "Meeting notes v4", content: "x" });
  assert.equal(createCall(b).body.p_entry.title, "Meeting notes v4");
  const c = await callLegacy("create_note", { title: "V8 engine", content: "x" });
  assert.equal(createCall(c).body.p_entry.title, "V8 engine v1");
});
await test("rule 1: create_note refuses a duplicate and points at the existing note (update_note only for a key that may change notes)", async () => {
  const found = [{ id: "n3", title: "Plan v2", lastModified: "2026-12-05T10:00:00Z" }];
  const sb = fakeSupabase();
  sb.state.findItems = found;
  const r = await rw("create_note", { title: "plan", content: "new text" }, { sb });
  assert.equal(r.json.result.isError, true);
  assert.match(text(r), /"Plan v2" \(id n3, Updated 2026-12-05T10:00:00Z\)/);
  assert.match(text(r), /update_note/);
  assert.equal(sb.state.calls.find((c) => c.fn === "midnote_mcp_find_notes").body.p_base, "plan");
  assert.equal(sb.state.calls.filter((c) => c.fn === "midnote_mcp_create").length, 0);
  const sb2 = fakeSupabase();
  sb2.state.findItems = found;
  const r2 = await callLegacy("create_note", { title: "Plan v7", content: "x" }, { sb: sb2 }); // the version does not hide a duplicate
  assert.equal(r2.json.result.isError, true);
  assert.equal(sb2.state.calls.find((c) => c.fn === "midnote_mcp_find_notes").body.p_base, "Plan");
  assert.doesNotMatch(text(r2), /update_note/);
});
await test("the duplicate rule is about notes: todos and boards never ask for duplicates", async () => {
  const r = await callLegacy("create_todo", { title: "x", steps: [{ title: "s" }] });
  assert.equal(r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_find_notes").length, 0);
  assert.equal(createCall(r).body.p_entry.title, "x");
});

await test("create_board: the app's own layout, arrows with the right ends, AI Generated, real folder", async () => {
  const sb = fakeSupabase();
  const r = await callLegacy("create_board", { title: "Launch", folder_id: F1, tags: ["work"], nodes: [{ key: "a", label: "Idea", body: "the seed" }, { key: "b", label: "Build" }, { key: "c", label: "Ship" }], links: [{ from: "a", to: "b" }, { from: "b", to: "c", label: "then", directed: false }] }, { sb });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Created board "Launch"/);
  const e = createCall(r).body.p_entry;
  assert.equal(e.type, "board");
  assert.equal(e.parentId, F1);
  assert.deepEqual(e.tags, ["work", "AI Generated"]);
  assert.equal(e.viewport, null);
  const want = layoutBoard(["a", "b", "c"], [{ from: "a", to: "b" }, { from: "b", to: "c" }]);
  assert.deepEqual(e.nodes.map((n) => [n.x, n.y]), ["a", "b", "c"].map((k) => [want.get(k).x, want.get(k).y]));
  assert.deepEqual(e.nodes.map((n) => [n.kind, n.label, n.body, n.customIconId]), [["text", "Idea", "the seed", null], ["text", "Build", null, null], ["text", "Ship", null, null]]);
  assert.equal(new Set([...e.nodes, ...e.edges].map((x) => x.id)).size, 5);
  assert.deepEqual(e.edges.map((x) => [x.source === e.nodes[0].id, x.target === e.nodes[1].id, x.label, x.directed]), [[true, true, null, true], [false, false, "then", false]]);
  assert.equal(e.edges[1].source, e.nodes[1].id);
  assert.equal(e.edges[1].target, e.nodes[2].id);
});
await test("create_board: refuses no nodes, a repeated key, a link to nowhere, too many nodes; the database is never reached", async () => {
  const n = (k) => ({ key: k, label: k });
  for (const args of [{ title: "x", nodes: [] }, { title: "x" }, { title: "x", nodes: [n("a"), n("a")] }, { title: "x", nodes: [n("a")], links: [{ from: "a", to: "zzz" }] }, { title: "x", nodes: [{ key: "a" }] }, { title: "x", nodes: Array.from({ length: 151 }, (_, i) => n(`k${i}`)) }]) {
    const r = await callLegacy("create_board", args);
    assert.equal(r.json.result.isError, true, JSON.stringify(args).slice(0, 70));
    assert.equal(r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_create").length, 0);
  }
});

await test("update_note: the text is replaced, the version goes up (v2 -> v3), the tag stays, and the database is told what it was read at", async () => {
  const r = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", content: "new **text**" });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Updated note "Plan v3" \(id n3\)\. Its new 'Updated' value is 2026-12-10T12:00:00Z/);
  const c = modifyCall(r).body;
  assert.equal(c.p_id, "n3");
  assert.equal(c.p_action, "update");
  assert.equal(c.p_expected, "2026-12-05T10:00:00Z");
  assert.deepEqual(Object.keys(c.p_changes).sort(), ["content", "tags", "title"]);
  assert.equal(c.p_changes.title, "Plan v3");
  assert.equal(c.p_changes.content, "<div>new <strong>text</strong></div>");
  assert.deepEqual(c.p_changes.tags, ["work", "AI Generated"]);
});
await test("update_note: a name with no version counts as v1, so the change makes it v2; the AI Generated tag is added", async () => {
  const r = await rw("update_note", { id: "n4", expected_version: "2026-12-06T10:00:00Z", content: "y" });
  const c = modifyCall(r).body.p_changes;
  assert.equal(c.title, "Old notes v2");
  assert.deepEqual(c.tags, ["AI Generated"]);
});
await test("update_note: only tags / folder given: no new version, no text touched; 'root' means the top level", async () => {
  const r = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", folder_id: "root", tags: ["work"] });
  const c = modifyCall(r).body.p_changes;
  assert.deepEqual(Object.keys(c).sort(), ["parentId", "tags"]);
  assert.equal(c.parentId, null);
  assert.deepEqual(c.tags, ["work", "AI Generated"]);
  const r2 = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", folder_id: F1 });
  assert.deepEqual(modifyCall(r2).body.p_changes, { parentId: F1 });
  const r3 = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", folder_id: "not-a-folder" });
  assert.equal(r3.json.result.isError, true);
  assert.equal(modifyCall(r3), undefined);
});
await test("update_note: a rename alone keeps the version (the one written, else the current one); new text is what bumps it", async () => {
  const r = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "Roadmap v1" });
  assert.equal(modifyCall(r).body.p_changes.title, "Roadmap v1");
  assert.deepEqual(Object.keys(modifyCall(r).body.p_changes), ["title"]); // no text touched, and no AI Generated tag on a rename
  const r1 = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "Roadmap" });
  assert.equal(modifyCall(r1).body.p_changes.title, "Roadmap v2"); // keeps its current version
  const r2 = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "Roadmap v1", content: "new" });
  assert.equal(modifyCall(r2).body.p_changes.title, "Roadmap v3"); // new text: always the next version, whatever the title says
  assert.deepEqual(modifyCall(r2).body.p_changes.tags, ["work", "AI Generated"]);
});
await test("update_note: marking an older version for deletion (the marker in front) keeps its own version number and its tags", async () => {
  const r = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "DELETE Plan v2" });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Updated note "DELETE Plan v2"/);
  assert.deepEqual(modifyCall(r).body.p_changes, { title: "DELETE Plan v2" });
  const r2 = await rw("update_note", { id: "n4", expected_version: "2026-12-06T10:00:00Z", title: "DELETE Old notes" });
  assert.deepEqual(modifyCall(r2).body.p_changes, { title: "DELETE Old notes v1" }); // no version yet counts as v1
  assert.equal(r2.sb.state.calls.filter((c) => c.fn === "midnote_mcp_find_notes").length, 1); // the new name is checked for a clash
});
await test("update_note: a rename is refused when another note already has that name, but the note itself is not a clash", async () => {
  const sb = fakeSupabase();
  sb.state.findItems = [{ id: "other", title: "Roadmap v5", lastModified: "2026-12-01T00:00:00Z" }];
  const r2 = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "Roadmap" }, { sb });
  assert.equal(r2.json.result.isError, true);
  assert.match(text(r2), /Roadmap v5/);
  assert.equal(modifyCall(r2), undefined);
  const sb3 = fakeSupabase();
  sb3.state.findItems = [{ id: "n3", title: "Plan v2", lastModified: "2026-12-05T10:00:00Z" }];
  const r3 = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "plan" }, { sb: sb3 });
  assert.equal(r3.json.result.isError, false, text(r3));
  assert.equal(modifyCall(r3).body.p_changes.title, "plan v2");
});
await test("update_note: refused BEFORE the database when the version is stale, the note is locked, in the Trash, multi-page, the wrong kind, or there is nothing to change", async () => {
  const cases = [
    [{ id: "n3", expected_version: "2026-11-01T10:00:00Z", content: "x" }, /changed after you read it/],
    [{ id: "l1", expected_version: "2026-12-03T09:00:00Z", content: "x" }, /locked/],
    [{ id: "tr1", expected_version: "2026-12-07T10:00:00Z", content: "x" }, /Trash/],
    [{ id: "n5", expected_version: "2026-12-06T11:00:00Z", content: "x" }, /several pages/],
    [{ id: "t1", expected_version: "2026-12-01T09:00:00Z", content: "x" }, /todo, not a note/],
    [{ id: "fo1", expected_version: "2026-12-07T10:00:00Z", title: "x" }, /folder, not a note/],
    [{ id: "n3", expected_version: "2026-12-05T10:00:00Z" }, /Nothing to change/],
    [{ id: "n3", content: "x" }, /expected_version is required/],
    [{ id: "nope", expected_version: "2026-12-05T10:00:00Z", content: "x" }, /No entry/],
    [{ id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "  " }, /cannot be empty/],
  ];
  for (const [args, re] of cases) {
    const r = await rw("update_note", args);
    assert.equal(r.json.result.isError, true, JSON.stringify(args));
    assert.match(text(r), re, JSON.stringify(args));
    assert.equal(modifyCall(r), undefined, JSON.stringify(args));
  }
  // a version written with milliseconds or in another form still means the same second
  const ok = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00.000Z", content: "x" });
  assert.equal(ok.json.result.isError, false, text(ok));
});
await test("update_note: what the database refuses becomes a plain message (changed meanwhile, full, rate limit, newer copy, anything else)", async () => {
  for (const [reply, re] of [[{ ok: false, error: "conflict", lastModified: "2026-12-09T00:00:00Z" }, /changed while you were working.*2026-12-09/], [{ ok: false, error: "cloud-full" }, /storage is full/], [{ ok: false, error: "rate-limited" }, /Too many changes/], [{ ok: false, error: "not-applied" }, /newer copy/], [{ ok: false, error: "locked" }, /locked/], [{ ok: false, error: "weird" }, /could not be made/]]) {
    const sb = fakeSupabase();
    sb.state.modifyReply = reply;
    const r = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", content: "x" }, { sb });
    assert.equal(r.json.result.isError, true);
    assert.match(text(r), re);
  }
});

await test("update_todo: the list is replaced; a step with the same title keeps its id, category and details; new steps get new ids", async () => {
  const r = await rw("update_todo", { id: "t1", expected_version: "2026-12-01T09:00:00Z", steps: [{ title: "Ship it", done: true }, { title: "Announce", details: "post it" }, { title: "Write tests" }] });
  assert.equal(r.json.result.isError, false, text(r));
  const c = modifyCall(r).body.p_changes;
  assert.deepEqual(Object.keys(c).sort(), ["steps", "tags"]);
  assert.deepEqual(c.steps.map((s) => [s.id === "s2", s.id === "s1", s.title, s.content, s.done, s.category]), [[true, false, "Ship it", "", true, "Steps"], [false, false, "Announce", "post it", false, "Steps"], [false, true, "Write tests", "unit tests", true, "Steps"]]);
  assert.equal(new Set(c.steps.map((s) => s.id)).size, 3);
  assert.deepEqual(c.tags, ["work", "AI Generated"]);
});
await test("update_todo: a title alone changes only the title (no version rule for todos); empty steps are refused", async () => {
  const r = await rw("update_todo", { id: "t1", expected_version: "2026-12-01T09:00:00Z", title: "  Release   v2 " });
  assert.deepEqual(modifyCall(r).body.p_changes, { title: "Release v2" });
  const bad = await rw("update_todo", { id: "t1", expected_version: "2026-12-01T09:00:00Z", steps: [] });
  assert.equal(bad.json.result.isError, true);
  assert.equal(modifyCall(bad), undefined);
});

await test("update_board: new nodes go BELOW the existing ones, existing nodes keep their spot, links may join new and existing nodes", async () => {
  const r = await rw("update_board", { id: "b1", expected_version: "2026-12-02T09:00:00Z", add_nodes: [{ key: "n", label: "Sidekick", body: "helps" }], add_links: [{ from: "a", to: "n", label: "mentors" }] });
  assert.equal(r.json.result.isError, false, text(r));
  const c = modifyCall(r).body.p_changes;
  assert.deepEqual(c.nodes.slice(0, 2).map((x) => [x.id, x.x, x.y]), [["a", 40, 40], ["b", 300, 500]]);
  const added = c.nodes[2];
  assert.equal(added.label, "Sidekick");
  assert.ok(added.y > 500, `new node at y=${added.y}`);
  assert.equal(c.edges.length, 2);
  assert.deepEqual([c.edges[1].source, c.edges[1].target, c.edges[1].label, c.edges[1].directed], ["a", added.id, "mentors", true]);
});
await test("update_board: edit a node, remove a node (its links go with it), unknown ids are refused", async () => {
  const r = await rw("update_board", { id: "b1", expected_version: "2026-12-02T09:00:00Z", edit_nodes: [{ id: "a", label: "The Hero", body: null }], remove_nodes: ["b"] });
  const c = modifyCall(r).body.p_changes;
  assert.deepEqual(c.nodes.map((x) => [x.id, x.label, x.body, x.x, x.y]), [["a", "The Hero", null, 40, 40]]);
  assert.deepEqual(c.edges, []);
  for (const args of [{ remove_nodes: ["zzz"] }, { edit_nodes: [{ id: "zzz", label: "x" }] }, { add_nodes: [{ key: "n", label: "N" }], add_links: [{ from: "n", to: "zzz" }] }, { add_links: [{ from: "a", to: "b" }, { from: "a", to: "qq" }] }]) {
    const bad = await rw("update_board", { id: "b1", expected_version: "2026-12-02T09:00:00Z", ...args });
    assert.equal(bad.json.result.isError, true, JSON.stringify(args));
    assert.equal(modifyCall(bad), undefined);
  }
});
await test("update_board: a link to a node removed in the same call is refused", async () => {
  const r = await rw("update_board", { id: "b1", expected_version: "2026-12-02T09:00:00Z", remove_nodes: ["b"], add_nodes: [{ key: "n", label: "N" }], add_links: [{ from: "n", to: "b" }] });
  assert.equal(r.json.result.isError, true);
  assert.equal(modifyCall(r), undefined);
});

await test("delete_entry moves to the Trash (never a hard delete) and says how to get it back; locked and already-trashed are refused", async () => {
  const r = await rw("delete_entry", { id: "n3", expected_version: "2026-12-05T10:00:00Z" });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Moved note "Plan v2".*to the Trash.*restore_entry/);
  const c = modifyCall(r).body;
  assert.deepEqual([c.p_action, c.p_id, c.p_expected, c.p_changes], ["trash", "n3", "2026-12-05T10:00:00Z", {}]);
  for (const [args, re] of [[{ id: "l1", expected_version: "2026-12-03T09:00:00Z" }, /locked/], [{ id: "tr1", expected_version: "2026-12-07T10:00:00Z" }, /already in the Trash/], [{ id: "n3", expected_version: "2026-01-01T00:00:00Z" }, /changed after you read it/]]) {
    const bad = await rw("delete_entry", args);
    assert.equal(bad.json.result.isError, true, JSON.stringify(args));
    assert.match(text(bad), re);
    assert.equal(modifyCall(bad), undefined);
  }
});
await test("restore_entry takes an entry out of the Trash; one that is not in the Trash is refused", async () => {
  const r = await rw("restore_entry", { id: "tr1", expected_version: "2026-12-07T10:00:00Z" });
  assert.equal(r.json.result.isError, false, text(r));
  assert.equal(modifyCall(r).body.p_action, "restore");
  const bad = await rw("restore_entry", { id: "n3", expected_version: "2026-12-05T10:00:00Z" });
  assert.equal(bad.json.result.isError, true);
  assert.match(text(bad), /not in the Trash/);
});
await test("a key the database revokes mid-call gets 401 on a change, and nothing is reported as done", async () => {
  const sb = fakeSupabase();
  const r = await send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "delete_entry", arguments: { id: "n3", expected_version: "2026-12-05T10:00:00Z" } } }, { key: KEY_RW, headers: { "mcp-protocol-version": "2025-06-18" }, sb });
  assert.equal(r.status, 200); // sanity: it works when the key is live
  const sb2 = fakeSupabase();
  sb2.state.revokeAfterAuth = true;
  const r2 = await send({ jsonrpc: "2.0", id: 1, method: "tools/call", params: { name: "delete_entry", arguments: { id: "n3", expected_version: "2026-12-05T10:00:00Z" } } }, { key: KEY_RW, headers: { "mcp-protocol-version": "2025-06-18" }, sb: sb2 });
  assert.equal(r2.status, 401);
});
await test("changes never carry fields the tools do not own (only title, text/steps/nodes, tags, folder reach the database)", async () => {
  const allowed = new Set(["title", "content", "steps", "nodes", "edges", "tags", "parentId"]);
  const runs = [
    await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", title: "t", content: "c", tags: ["work"], folder_id: F1 }),
    await rw("update_todo", { id: "t1", expected_version: "2026-12-01T09:00:00Z", title: "t", steps: [{ title: "s" }], tags: ["work"], folder_id: F1 }),
    await rw("update_board", { id: "b1", expected_version: "2026-12-02T09:00:00Z", title: "t", add_nodes: [{ key: "k", label: "L" }], tags: ["work"], folder_id: F1 }),
  ];
  for (const r of runs) for (const k of Object.keys(modifyCall(r).body.p_changes)) assert.ok(allowed.has(k), `unexpected field ${k}`);
});


// ------------------------------------------------------------------------------------------------ folders and new tags (round: connector folders)
const fcreateCall = (r) => r.sb.state.calls.find((c) => c.fn === "midnote_mcp_folder_create");
const fmodCall = (r) => r.sb.state.calls.find((c) => c.fn === "midnote_mcp_folder_modify");
const roomCalls = (r) => r.sb.state.calls.filter((c) => c.fn === "midnote_mcp_tag_room").length;
const FV = "2026-12-07T10:00:00Z";
const withSb = (patch) => {
  const sb = fakeSupabase();
  Object.assign(sb.state, patch);
  return sb;
};

await test("create_folder: the app's folder shape, no AI Generated tag, only tags in use, a real parent, through the folder function", async () => {
  const r = await callLegacy("create_folder", { name: "  Side   quests ", folder_id: F1, tags: ["WORK", "brand-new"] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Created folder "Side quests" \(id 00000000-0000-4000-8000-/);
  const e = fcreateCall(r).body.p_entry;
  assert.equal(createCall(r), undefined, "a folder never goes through the note create function");
  assert.equal(e.type, "folder");
  assert.equal(e.title, "Side quests");
  assert.equal(e.parentId, F1);
  assert.deepEqual(e.tags, ["work"]);
  assert.equal(e.lastModified, "2026-12-10T12:00:00.000Z");
  for (const k of ["id", "isBookmarked", "encrypted", "struck", "isPinned", "headerTheme", "bodyTheme", "icon", "lockKeyMode", "lockedPayload", "lockedKeyFile", "deletedAt", "reminderAt", "reminderRepeat", "comments"]) assert.ok(k in e, `missing ${k}`);
  assert.equal("content" in e, false);
  assert.match(text(r), /a folder only takes tags the person already uses \(brand-new\)/);
  assert.equal(roomCalls(r), 0, "a folder never asks about new tags");
});
await test("create_folder: top level when no folder_id; 'root' too; the name is cleaned", async () => {
  for (const args of [{ name: "Ideas" }, { name: "Ideas", folder_id: "root" }]) {
    const r = await callLegacy("create_folder", args);
    assert.equal(fcreateCall(r).body.p_entry.parentId, null);
  }
});
await test("create_folder: refused before the database for no name, a blank name, an 81-character name, a name that is not text, an unknown parent", async () => {
  for (const args of [{}, { name: "   " }, { name: "x".repeat(81) }, { name: 5 }, { name: "ok", folder_id: "not-a-folder" }, { name: "ok", tags: "work" }]) {
    const r = await callLegacy("create_folder", args);
    assert.equal(r.json.result.isError, true, JSON.stringify(args));
    assert.equal(fcreateCall(r), undefined, JSON.stringify(args));
  }
  assert.equal((await callLegacy("create_folder", { name: "x".repeat(80) })).json.result.isError, false);
});
await test("create_folder: what the database refuses becomes a sentence that says what to do", async () => {
  const cases = [
    [{ ok: false, error: "folder-limit", plan: "free", limit: 5 }, /free plan has up to 5 folders.*no new folder was made/],
    [{ ok: false, error: "too-deep" }, /5 levels deep/],
    [{ ok: false, error: "bad-parent" }, /not a live folder/],
    [{ ok: false, error: "bad-tags" }, /already uses/],
    [{ ok: false, error: "rate-limited" }, /limit is 40/],
    [{ ok: false, error: "cloud-full" }, /cloud storage is full/],
    [{ ok: false, error: "weird" }, /could not be made/],
  ];
  for (const [reply, re] of cases) {
    const r = await callLegacy("create_folder", { name: "X" }, { sb: withSb({ folderCreateReply: reply }) });
    assert.equal(r.json.result.isError, true, JSON.stringify(reply));
    assert.match(text(r), re);
    assert.doesNotMatch(text(r), /Created folder/);
  }
});
await test("create_folder: a read-only key cannot make folders and the database is not reached; update_folder needs update", async () => {
  const r = await callLegacy("create_folder", { name: "X" }, { key: KEY_RO });
  assert.equal(r.json.result.isError, true);
  assert.match(text(r), /not allowed to create/);
  assert.equal(fcreateCall(r), undefined);
  const u = await callLegacy("update_folder", { id: "fo1", expected_version: FV, name: "x" });
  assert.match(text(u), /not allowed to change/);
  assert.equal(fmodCall(u), undefined);
});

await test("update_folder: rename + move + tags in one change, nothing the database does not own", async () => {
  const r = await rw("update_folder", { id: "fo1", expected_version: FV, name: " New   name ", folder_id: "root", tags: ["work", "zzz"] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Updated folder "New name" \(id fo1\)/);
  assert.match(text(r), /a folder only takes tags the person already uses \(zzz\)/);
  const c = fmodCall(r).body;
  assert.deepEqual([c.p_action, c.p_id, c.p_expected, c.p_mode], ["update", "fo1", FV, null]);
  assert.deepEqual(c.p_changes, { title: "New name", parentId: null, tags: ["work"] });
  assert.equal(modifyCall(r), undefined, "a folder never goes through the note modify function");
});
await test("update_folder: only what was given changes; a move to a real folder", async () => {
  const a = await rw("update_folder", { id: "fo1", expected_version: FV, name: "Only name" });
  assert.deepEqual(Object.keys(fmodCall(a).body.p_changes), ["title"]);
  const b = await rw("update_folder", { id: "fo1", expected_version: FV, folder_id: F1 });
  assert.deepEqual(fmodCall(b).body.p_changes, { parentId: F1 });
  const c = await rw("update_folder", { id: "fo1", expected_version: FV, tags: [] });
  assert.deepEqual(fmodCall(c).body.p_changes, { tags: [] });
});
await test("update_folder: refused before the database for nothing to change, a blank or long name, a note, a folder in the Trash, a stale version, an unknown parent", async () => {
  const cases = [
    [{ id: "fo1", expected_version: FV }, /Nothing to change/],
    [{ id: "fo1", expected_version: FV, name: "  " }, /cannot be empty/],
    [{ id: "fo1", expected_version: FV, name: "x".repeat(81) }, /at most 80/],
    [{ id: "n3", expected_version: "2026-12-05T10:00:00Z", name: "x" }, /note, not a folder/],
    [{ id: "fo2", expected_version: "2026-12-08T10:00:00Z", name: "x" }, /Trash/],
    [{ id: "fo1", expected_version: "2026-01-01T00:00:00Z", name: "x" }, /changed after you read it/],
    [{ id: "fo1", expected_version: FV, folder_id: "nope" }, /not a folder of this account/],
    [{ id: "fo1", name: "x" }, /expected_version is required/],
  ];
  for (const [args, re] of cases) {
    const r = await rw("update_folder", args);
    assert.equal(r.json.result.isError, true, JSON.stringify(args));
    assert.match(text(r), re);
    assert.equal(fmodCall(r), undefined, JSON.stringify(args));
  }
});
await test("update_folder: the database's refusals become sentences (loop, too deep, itself, changed meanwhile, tags)", async () => {
  const cases = [
    [{ ok: false, error: "descendant" }, /inside something that is inside it/],
    [{ ok: false, error: "self" }, /inside itself/],
    [{ ok: false, error: "too-deep" }, /5 levels/],
    [{ ok: false, error: "bad-parent" }, /not a live folder/],
    [{ ok: false, error: "bad-tags" }, /already uses/],
    [{ ok: false, error: "conflict", lastModified: "2026-12-09T00:00:00Z" }, /changed while you were working.*2026-12-09T00:00:00Z/],
    [{ ok: false, error: "not-applied" }, /Nothing was changed/],
    [{ ok: false, error: "trashed" }, /already in the Trash|in the Trash/],
  ];
  for (const [reply, re] of cases) {
    const r = await rw("update_folder", { id: "fo1", expected_version: FV, name: "x" }, { sb: withSb({ folderModifyReply: reply }) });
    assert.equal(r.json.result.isError, true, JSON.stringify(reply));
    assert.match(text(r), re);
    assert.doesNotMatch(text(r), /Updated folder/);
  }
});

await test("delete_entry on a folder: 'lift' by default (what is inside moves up), through the folder function, never a hard delete", async () => {
  const r = await rw("delete_entry", { id: "fo1", expected_version: FV }, { sb: withSb({ folderModifyReply: { ok: true, lastModified: "2026-12-10T12:00:00Z", affected: 4 } }) });
  assert.equal(r.json.result.isError, false, text(r));
  assert.match(text(r), /Moved folder "Characters".*to the Trash.*directly inside it \(3 entries\) moved up one level and was not trashed/);
  const c = fmodCall(r).body;
  assert.deepEqual([c.p_action, c.p_id, c.p_expected, c.p_mode, c.p_changes], ["trash", "fo1", FV, "lift", {}]);
  assert.equal(modifyCall(r), undefined);
});
await test("delete_entry on a folder with contents 'all': everything inside goes to the Trash with it", async () => {
  const r = await rw("delete_entry", { id: "fo1", expected_version: FV, contents: "all" }, { sb: withSb({ folderModifyReply: { ok: true, lastModified: "2026-12-10T12:00:00Z", affected: 4 } }) });
  assert.equal(fmodCall(r).body.p_mode, "all");
  assert.match(text(r), /everything inside it \(4 entries in all\) to the Trash/);
});
await test("delete_entry on a folder: a bad 'contents' is refused before the database; on a note it changes nothing", async () => {
  const bad = await rw("delete_entry", { id: "fo1", expected_version: FV, contents: "everything" });
  assert.equal(bad.json.result.isError, true);
  assert.equal(fmodCall(bad), undefined);
  const note = await rw("delete_entry", { id: "n3", expected_version: "2026-12-05T10:00:00Z", contents: "all" });
  assert.equal(note.json.result.isError, false, text(note));
  assert.equal(fmodCall(note), undefined);
  assert.deepEqual([modifyCall(note).body.p_action, modifyCall(note).body.p_changes], ["trash", {}]);
});
await test("delete_entry on a folder: locked things inside, too many things inside, and a folder already in the Trash are refused with a reason", async () => {
  const a = await rw("delete_entry", { id: "fo1", expected_version: FV }, { sb: withSb({ folderModifyReply: { ok: false, error: "has-locked", count: 2 } }) });
  assert.match(text(a), /2 locked entries are inside.*Nothing was changed/);
  const one = await rw("delete_entry", { id: "fo1", expected_version: FV }, { sb: withSb({ folderModifyReply: { ok: false, error: "has-locked", count: 1 } }) });
  assert.match(text(one), /A locked entry is inside/);
  const b = await rw("delete_entry", { id: "fo1", expected_version: FV }, { sb: withSb({ folderModifyReply: { ok: false, error: "too-many", count: 251 } }) });
  assert.match(text(b), /holds 250 things.*Nothing was changed/);
  const c = await rw("delete_entry", { id: "fo2", expected_version: "2026-12-08T10:00:00Z" });
  assert.match(text(c), /already in the Trash/);
  assert.equal(fmodCall(c), undefined);
});
await test("restore_entry on a folder: only the folder comes back, and at the plan's folder limit it says so", async () => {
  const r = await rw("restore_entry", { id: "fo2", expected_version: "2026-12-08T10:00:00Z" });
  assert.equal(r.json.result.isError, false, text(r));
  const c = fmodCall(r).body;
  assert.deepEqual([c.p_action, c.p_id, c.p_mode], ["restore", "fo2", null]);
  assert.match(text(r), /Took folder "Old ideas".*stays in the Trash/);
  const full = await rw("restore_entry", { id: "fo2", expected_version: "2026-12-08T10:00:00Z" }, { sb: withSb({ folderModifyReply: { ok: false, error: "folder-limit", plan: "gold", limit: 25 } }) });
  assert.equal(full.json.result.isError, true);
  assert.match(text(full), /gold plan has up to 25 folders.*cannot come back/);
  const live = await rw("restore_entry", { id: "fo1", expected_version: FV });
  assert.match(text(live), /not in the Trash/);
  assert.equal(fmodCall(live), undefined);
});
await test("a key without delete cannot trash or restore a folder, and the database is not reached", async () => {
  const r = await callLegacy("delete_entry", { id: "fo1", expected_version: FV });
  assert.match(text(r), /not allowed to delete/);
  assert.equal(fmodCall(r), undefined);
});

await test("new tags: made while the plan has room, the rest left off with the reason; the AI Generated tag stays", async () => {
  const r = await rw("create_note", { title: "Tagged", content: "x", tags: ["work", "alpha", "beta", "gamma"] }, { sb: withSb({ tagRoom: { ok: true, plan: "free", limit: 20, used: 18 } }) });
  assert.equal(r.json.result.isError, false, text(r));
  assert.deepEqual(createCall(r).body.p_entry.tags, ["work", "alpha", "beta", "AI Generated"]);
  assert.match(text(r), /New tags created: alpha, beta\./);
  assert.match(text(r), /plan allows 20 tags and they are all in use: gamma/);
  assert.equal(roomCalls(r), 1);
});
await test("new tags: a plan with no limit (null) makes them all; a plan that is full makes none", async () => {
  const all = await rw("create_note", { title: "T2", content: "x", tags: ["a1", "a2", "a3"] }, { sb: withSb({ tagRoom: { ok: true, plan: "platinum", limit: null, used: 500 } }) });
  assert.deepEqual(createCall(all).body.p_entry.tags, ["a1", "a2", "a3", "AI Generated"]);
  const none = await rw("create_note", { title: "T3", content: "x", tags: ["a1", "work"] }, { sb: withSb({ tagRoom: { ok: true, plan: "free", limit: 20, used: 20 } }) });
  assert.deepEqual(createCall(none).body.p_entry.tags, ["work", "AI Generated"]);
  assert.match(text(none), /a1/);
});
await test("new tags: when the database cannot say how much room there is, nothing new is made", async () => {
  const r = await rw("create_note", { title: "T4", content: "x", tags: ["a1", "work"] }, { sb: withSb({ tagRoom: { ok: false, error: "oops" } }) });
  assert.equal(r.json.result.isError, false, text(r));
  assert.deepEqual(createCall(r).body.p_entry.tags, ["work", "AI Generated"]);
});
await test("new tags: names are cleaned, deduplicated ignoring case, and built-in or too-long names are never made", async () => {
  const r = await rw("create_note", { title: "T5", content: "x", tags: ["  two   words ", "TWO WORDS", "Example", "ai generated", "y".repeat(41), "   "] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.deepEqual(createCall(r).body.p_entry.tags, ["two words", "AI Generated"]);
  assert.match(text(r), /Left off, not usable as tags: Example, ai generated, y{41}/);
});
await test("new tags: no question is asked of the database when every tag is already in use, or none is given", async () => {
  const a = await rw("create_note", { title: "T6", content: "x", tags: ["work"] });
  assert.equal(roomCalls(a), 0);
  const b = await rw("create_note", { title: "T7", content: "x" });
  assert.equal(roomCalls(b), 0);
});
await test("new tags on a change: update_note keeps the whole tag list and adds the new names the plan has room for", async () => {
  const r = await rw("update_note", { id: "n3", expected_version: "2026-12-05T10:00:00Z", tags: ["work", "fresh"] });
  assert.equal(r.json.result.isError, false, text(r));
  assert.deepEqual(modifyCall(r).body.p_changes.tags, ["work", "fresh", "AI Generated"]);
  assert.match(text(r), /New tags created: fresh/);
});

// ------------------------------------------------------------------------------------------------ report
if (failures.length) {
  console.error(`\n${failures.length} FAILED, ${passed} passed:\n`);
  for (const f of failures) console.error(`  ✗ ${f}\n`);
  process.exit(1);
}
console.log(`MCP Worker: ${passed} tests passed.`);
