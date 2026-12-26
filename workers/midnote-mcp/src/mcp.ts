// The MCP protocol, stateless, in both of its eras on the one endpoint:
//   MODERN  (2026-07-28 and later): no handshake. Every request carries its protocol version in params._meta and in the
//           MCP-Protocol-Version header; the headers Mcp-Method / Mcp-Name must match the body; results say resultType "complete".
//   LEGACY  (2025-11-25 and earlier): an `initialize` first, then tools/list and tools/call. We keep no session, so the handshake
//           is answered but remembered by nobody: every request stands alone, as it must on a Worker.
// A client that speaks both tries modern first; either way it finds a server that answers its style.
//
// Only tools are offered (no resources, no prompts, nothing the server pushes), so there is nothing to stream: every answer is one JSON body.
import { callTool, toolList, Unauthorized, type ToolContext } from "./tools";

export const SERVER_VERSION = "0.1.0";
export const MODERN_VERSION = "2026-07-28";
export const LEGACY_VERSIONS = ["2025-11-25", "2025-06-18", "2025-03-26", "2024-11-05"];
const VERSION_KEY = "io.modelcontextprotocol/protocolVersion";
const SERVER_INFO_KEY = "io.modelcontextprotocol/serverInfo";

const SERVER_INFO = { name: "midnote", title: "MidNote", version: SERVER_VERSION };

const INSTRUCTIONS =
  "MidNote is the person's own notes app. These tools read their notes, todos and boards and, for keys that allow it, add to them, change them and move them to the Trash (nothing is ever deleted for good). They can also make and organise folders, within the limits of the person's plan. " +
  "You see the cloud copy only: what the phone has already synced, so very recent edits may be missing. Locked entries show a title but no content. " +
  "THE PERSON'S RULES: they keep rules for you in a note called 'Claude connector rules' (find it with list_entries). Read it before you create, change or delete anything and follow it exactly, with no exceptions. " +
  "Two of its rules are enforced by the connector itself: a note is never duplicated (a new version goes into the existing note with update_note) and a note's name carries a version number ('Plan v2'). " +
  "To change or delete an entry, read it with get_entry first and pass its 'Updated' value as expected_version, so you never overwrite something newer. " +
  "The cloud copy is replaced as a whole: if the person may have edited the entry on the phone without syncing, ask them to sync first. " +
  "New and changed entries reach the phone the next time it syncs. Start with overview to see what exists, then list_entries or get_entry.";

export interface HttpMeta {
  protocolHeader: string | null;
  methodHeader: string | null;
  nameHeader: string | null;
}

export interface Reply {
  status: number;
  body?: unknown;
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

type Id = string | number | null;
const rpcError = (id: Id, code: number, message: string, data?: unknown) => ({ jsonrpc: "2.0", id, error: { code, message, ...(data !== undefined ? { data } : {}) } });
const rpcResult = (id: Id, result: unknown) => ({ jsonrpc: "2.0", id, result });

/** Mcp-Name may arrive base64-wrapped: =?base64?...?= */
function decodeHeaderValue(v: string): string {
  const m = /^=\?base64\?(.*)\?=$/.exec(v);
  if (!m) return v;
  try {
    const bin = atob(m[1]);
    return new TextDecoder().decode(Uint8Array.from(bin, (c) => c.charCodeAt(0)));
  } catch {
    return v;
  }
}

async function runTool(id: Id, params: Record<string, unknown>, ctx: ToolContext, modern: boolean): Promise<Reply> {
  if (typeof params.name !== "string") return { status: 200, body: rpcError(id, -32602, "Invalid params: name is required") };
  const r = await callTool(params.name, params.arguments, ctx); // throws Unauthorized
  if (r === null) return { status: 200, body: rpcError(id, -32602, `Unknown tool: ${params.name}`) };
  return {
    status: 200,
    body: rpcResult(id, { ...(modern ? { resultType: "complete" } : {}), content: [{ type: "text", text: r.text }], isError: r.isError }),
  };
}

/** One JSON-RPC message in, one reply out. Throws Unauthorized when the key stops being accepted. */
export async function handleMessage(msg: unknown, ctx: ToolContext, http: HttpMeta): Promise<Reply> {
  if (!isObj(msg) || msg.jsonrpc !== "2.0") return { status: 400, body: rpcError(null, -32600, "Invalid Request") };
  const hasId = typeof msg.id === "string" || typeof msg.id === "number";
  const id: Id = hasId ? (msg.id as string | number) : null;

  if (typeof msg.method !== "string") {
    // a client answering something we never asked (we never ask): accept and ignore
    return "result" in msg || "error" in msg ? { status: 202 } : { status: 400, body: rpcError(id, -32600, "Invalid Request") };
  }
  if (!hasId) return { status: 202 }; // a notification, e.g. notifications/initialized

  const method = msg.method;
  const params = isObj(msg.params) ? msg.params : {};
  const meta = isObj(params._meta) ? params._meta : null;
  const modernVersion = meta && typeof meta[VERSION_KEY] === "string" ? (meta[VERSION_KEY] as string) : null;

  // ---------------------------------------------------------------------------------------------------- modern
  if (modernVersion !== null) {
    if (http.protocolHeader !== modernVersion) return { status: 400, body: rpcError(id, -32020, "Header mismatch: MCP-Protocol-Version does not match the request's _meta") };
    if (modernVersion !== MODERN_VERSION) {
      return { status: 400, body: rpcError(id, -32022, "Unsupported protocol version", { supported: [MODERN_VERSION, ...LEGACY_VERSIONS], requested: modernVersion }) };
    }
    if (http.methodHeader !== method) return { status: 400, body: rpcError(id, -32020, "Header mismatch: Mcp-Method does not match the request body") };
    if (method === "tools/call") {
      const want = typeof params.name === "string" ? params.name : "";
      if (http.nameHeader === null || decodeHeaderValue(http.nameHeader) !== want) return { status: 400, body: rpcError(id, -32020, "Header mismatch: Mcp-Name does not match the tool name") };
    }
    switch (method) {
      case "server/discover":
        return {
          status: 200,
          body: rpcResult(id, {
            resultType: "complete",
            supportedVersions: [MODERN_VERSION, ...LEGACY_VERSIONS],
            capabilities: { tools: {} },
            _meta: { [SERVER_INFO_KEY]: SERVER_INFO },
            instructions: INSTRUCTIONS,
            ttlMs: 3_600_000,
            cacheScope: "public",
          }),
        };
      case "tools/list":
        // varies with what the key may do, so it is private to this key
        return { status: 200, body: rpcResult(id, { resultType: "complete", tools: toolList(ctx.scopes), ttlMs: 60_000, cacheScope: "private" }) };
      case "tools/call":
        return runTool(id, params, ctx, true);
      case "ping":
        return { status: 200, body: rpcResult(id, { resultType: "complete" }) };
      default:
        return { status: 404, body: rpcError(id, -32601, "Method not found") };
    }
  }

  // ---------------------------------------------------------------------------------------------------- legacy
  if (http.protocolHeader !== null && !LEGACY_VERSIONS.includes(http.protocolHeader)) {
    // a version we do not know, or a modern header on a request that has no modern _meta
    return { status: 400, body: rpcError(id, -32022, "Unsupported protocol version", { supported: [MODERN_VERSION, ...LEGACY_VERSIONS], requested: http.protocolHeader }) };
  }
  switch (method) {
    case "initialize": {
      const asked = typeof params.protocolVersion === "string" ? params.protocolVersion : "";
      const version = LEGACY_VERSIONS.includes(asked) ? asked : LEGACY_VERSIONS[0];
      return { status: 200, body: rpcResult(id, { protocolVersion: version, capabilities: { tools: { listChanged: false } }, serverInfo: SERVER_INFO, instructions: INSTRUCTIONS }) };
    }
    case "ping":
      return { status: 200, body: rpcResult(id, {}) };
    case "tools/list":
      return { status: 200, body: rpcResult(id, { tools: toolList(ctx.scopes) }) };
    case "tools/call":
      return runTool(id, params, ctx, false);
    default:
      return { status: 200, body: rpcError(id, -32601, "Method not found") };
  }
}

export { Unauthorized };
