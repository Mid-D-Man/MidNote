// Thin Supabase REST client for the connector. Plain fetch, no SDK, no dependencies. Everything FAILS CLOSED: if Supabase cannot be
// reached nothing is read or written. The Worker only ever calls the midnote_mcp_* functions, each of which checks the key itself.

export interface StoreEnv {
  SUPABASE_URL: string;
  SUPABASE_SECRET_KEY: string;
}

export type FetchFn = (input: string, init?: RequestInit) => Promise<Response>;

export class StoreError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "StoreError";
  }
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
export const isUuid = (v: unknown): v is string => typeof v === "string" && UUID.test(v);

/** Why the Worker cannot run at all (null = fine). Never includes a secret value. */
export function configProblem(env: Partial<StoreEnv>): string | null {
  if (!env.SUPABASE_URL || !/^https:\/\/[^/\s]+/.test(env.SUPABASE_URL)) return "SUPABASE_URL missing or not https";
  if (!env.SUPABASE_SECRET_KEY) return "SUPABASE_SECRET_KEY missing";
  if (env.SUPABASE_SECRET_KEY.startsWith("sb_publishable_")) return "SUPABASE_SECRET_KEY holds a publishable key";
  return null;
}

/** New-style sb_secret_ keys go in the apikey header ONLY; a legacy service_role JWT also needs Authorization. */
function headers(key: string): Record<string, string> {
  const h: Record<string, string> = { apikey: key, "content-type": "application/json" };
  if (key.startsWith("eyJ")) h.authorization = `Bearer ${key}`;
  return h;
}

/** Call one of the midnote_mcp_* functions as the Worker (service role). Throws StoreError on anything unexpected. */
export async function rpc(env: StoreEnv, f: FetchFn, name: string, args: Record<string, unknown>): Promise<any> {
  let res: Response;
  try {
    res = await f(`${env.SUPABASE_URL.replace(/\/+$/, "")}/rest/v1/rpc/${name}`, {
      method: "POST",
      headers: headers(env.SUPABASE_SECRET_KEY),
      body: JSON.stringify(args),
    });
  } catch {
    throw new StoreError("unreachable");
  }
  if (res.status !== 200) throw new StoreError(`status ${res.status}`);
  try {
    return await res.json();
  } catch {
    throw new StoreError("invalid json");
  }
}

// ---------------------------------------------------------------------------------------------------- the key

/** A MidManStudio secret: mids_ and 32 letters/digits. Anything else is refused before it is even hashed. */
export const KEY_SHAPE = /^mids_[A-Za-z0-9]{32}$/;

/** The key a request carries: `Authorization: Bearer mids_...` (or `X-API-Key: mids_...`). null when there is none or it is malformed. */
export function readKey(request: Request): string | null {
  const auth = request.headers.get("authorization") ?? "";
  const m = /^Bearer\s+(\S+)\s*$/i.exec(auth);
  const raw = m ? m[1] : (request.headers.get("x-api-key") ?? "").trim();
  return KEY_SHAPE.test(raw) ? raw : null;
}

/** Lowercase hex SHA-256: exactly what the portal stores in mid_secrets.secret_hash. */
export async function sha256Hex(text: string): Promise<string> {
  const bytes = new Uint8Array(await crypto.subtle.digest("SHA-256", new TextEncoder().encode(text)));
  return Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
}
