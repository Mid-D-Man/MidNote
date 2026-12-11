// The HTTP side of the connector: who may call, what is refused before anything is read, and turning a message into a response.
//
//   POST /mcp     the MCP endpoint (also /)         every answer is one JSON body; 202 for notifications
//   GET  /health  {"ok":true,"configured":bool}     for the deploy check; reveals nothing else
//   anything else is 404 / 405.
//
// The key rides on every request (Authorization: Bearer mids_..., or X-API-Key). It is hashed here and only the hash goes on to
// Supabase; neither the key nor its hash is ever logged, and nothing about the notes is.
import { handleMessage, type HttpMeta, type Reply } from "./mcp";
import { configProblem, readKey, rpc, sha256Hex, StoreError, type FetchFn, type StoreEnv } from "./store";
import { Unauthorized, type ToolContext } from "./tools";

export interface WorkerEnv extends StoreEnv {
  /** "off" = the kill switch: every call answers 503 */
  MCP_ENABLED?: string;
  /** browser origins allowed (comma separated). Claude's own servers send no Origin header at all. */
  ALLOWED_ORIGINS?: string;
}

export interface Deps {
  fetch: FetchFn;
  now: () => number;
  uuid: () => string;
}

export const realDeps: Deps = {
  fetch: (input, init) => fetch(input, init),
  now: () => Date.now(),
  uuid: () => crypto.randomUUID(),
};

const DEFAULT_ORIGINS = ["https://claude.ai", "https://claude.com", "https://www.claude.ai"];
const MAX_BODY = 262_144;

const BASE_HEADERS = { "cache-control": "no-store", "x-content-type-options": "nosniff" };

function json(status: number, body: unknown, extra: Record<string, string> = {}): Response {
  return new Response(JSON.stringify(body), { status, headers: { "content-type": "application/json", ...BASE_HEADERS, ...extra } });
}

function empty(status: number, extra: Record<string, string> = {}): Response {
  return new Response(null, { status, headers: { ...BASE_HEADERS, ...extra } });
}

const rpcError = (code: number, message: string) => ({ jsonrpc: "2.0", id: null, error: { code, message } });

function originAllowed(request: Request, env: WorkerEnv): boolean {
  const origin = request.headers.get("origin");
  if (origin === null) return true;
  const allowed = env.ALLOWED_ORIGINS ? env.ALLOWED_ORIGINS.split(",").map((s) => s.trim()) : DEFAULT_ORIGINS;
  return allowed.includes(origin);
}

export async function handle(request: Request, env: WorkerEnv, deps: Deps = realDeps): Promise<Response> {
  const url = new URL(request.url);
  const path = url.pathname.replace(/\/+$/, "") || "/";

  if (path === "/health") {
    if (request.method !== "GET" && request.method !== "HEAD") return empty(405, { allow: "GET, HEAD" });
    return json(200, { ok: true, configured: configProblem(env) === null });
  }
  if (path !== "/mcp" && path !== "/") return json(404, { error: "not found" });

  if (!originAllowed(request, env)) return json(403, rpcError(-32600, "Origin not allowed"));
  if (request.method === "OPTIONS") return empty(204, { allow: "POST, OPTIONS" });
  // no server-to-client stream and no sessions: a GET (stream) or DELETE (end session) is answered "not here"
  if (request.method !== "POST") return empty(405, { allow: "POST, OPTIONS" });

  if (env.MCP_ENABLED === "off") return json(503, { error: "The MidNote connector is switched off." });
  if (configProblem(env) !== null) return json(503, { error: "The MidNote connector is not set up on the server." });

  const key = readKey(request);
  if (key === null) return json(401, { error: "A MidManStudio key is required." }, { "www-authenticate": 'Bearer realm="MidNote"' });

  const text = await request.text();
  if (text.length > MAX_BODY) return json(413, rpcError(-32600, "Request too large"));
  let parsed: unknown;
  try {
    parsed = JSON.parse(text);
  } catch {
    return json(400, rpcError(-32700, "Parse error"));
  }

  const hash = await sha256Hex(key);
  try {
    // who is this, and what may they do? One cheap call per request; a refused key stops everything here.
    const who = await rpc(env, deps.fetch, "midnote_mcp_auth", { p_hash: hash });
    if (!who || who.ok !== true) return json(401, { error: "That key is not valid for MidNote." }, { "www-authenticate": 'Bearer realm="MidNote"' });
    const scopes: string[] = Array.isArray(who.scopes) ? who.scopes.filter((s: unknown): s is string => typeof s === "string") : [];
    const ctx: ToolContext = { env, fetch: deps.fetch, hash, scopes, now: deps.now, uuid: deps.uuid };
    const http: HttpMeta = {
      protocolHeader: request.headers.get("mcp-protocol-version"),
      methodHeader: request.headers.get("mcp-method"),
      nameHeader: request.headers.get("mcp-name"),
    };

    if (Array.isArray(parsed)) {
      if (parsed.length === 0) return json(400, rpcError(-32600, "Invalid Request"));
      if (parsed.length > 20) return json(400, rpcError(-32600, "Too many messages in one request"));
      const replies: Reply[] = [];
      for (const m of parsed) replies.push(await handleMessage(m, ctx, http));
      const bodies = replies.filter((r) => r.body !== undefined).map((r) => r.body);
      return bodies.length ? json(200, bodies) : empty(202);
    }
    const reply = await handleMessage(parsed, ctx, http);
    return reply.body === undefined ? empty(reply.status) : json(reply.status, reply.body);
  } catch (err) {
    if (err instanceof Unauthorized) return json(401, { error: "That key is not valid for MidNote." }, { "www-authenticate": 'Bearer realm="MidNote"' });
    if (err instanceof StoreError) return json(503, { error: "MidNote's server could not be reached. Try again in a moment." });
    return json(500, rpcError(-32603, "Internal error"));
  }
}
