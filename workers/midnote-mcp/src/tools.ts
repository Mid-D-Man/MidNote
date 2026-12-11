// The five tools Claude sees. Every one goes through a midnote_mcp_* function that checks the key itself, so even a bug here cannot
// show or change anything the key's owner could not.
import { buildNote, buildTodo, MADE_BY_AI_TAG, NOTE_TEXT_MAX, STEPS_MAX, TITLE_MAX, type StepInput } from "./entry";
import { formatEntry, formatList, formatOverview, storedType } from "./format";
import { rpc, StoreError, type FetchFn, type StoreEnv } from "./store";

/** The key was refused (wrong, revoked, expired, or not for MidNote): the HTTP layer answers 401. */
export class Unauthorized extends Error {
  constructor() {
    super("unauthorized");
    this.name = "Unauthorized";
  }
}

export interface ToolContext {
  env: StoreEnv;
  fetch: FetchFn;
  /** SHA-256 of the key, lowercase hex */
  hash: string;
  scopes: string[];
  now: () => number;
  uuid: () => string;
}

export interface ToolResult {
  text: string;
  isError: boolean;
}

export interface ToolDef {
  name: string;
  title: string;
  description: string;
  inputSchema: Record<string, unknown>;
  annotations: { readOnlyHint: boolean; destructiveHint: boolean; idempotentHint: boolean; openWorldHint: boolean };
}

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const CREATES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };

const FOLDER_ID = { type: "string", description: "Id of the folder to put it in (see overview). Leave out for the top level." };
const TAGS = { type: "array", items: { type: "string" }, maxItems: 10, description: "Tags to put on it. Only tags the person already uses are kept; the 'AI Generated' tag is always added." };

const TOOLS: Array<ToolDef & { needs: "read" | "create" }> = [
  {
    needs: "read",
    name: "overview",
    title: "Overview of the notes",
    description: "How many notes, todos, boards and folders the person has, the folders (with ids) and the tags in use. Start here to learn what exists. Only the cloud copy is seen: what the phone has synced.",
    inputSchema: { type: "object", properties: {}, additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    needs: "read",
    name: "list_entries",
    title: "Find and list entries",
    description: "Find notes, todos, boards and folders, newest first. Give 'query' to search titles and text (every word must appear); the other filters narrow the list. Returns titles, ids and a short preview; use get_entry to read one in full. Locked entries show a title only; trashed ones are left out.",
    inputSchema: {
      type: "object",
      properties: {
        query: { type: "string", description: "Words to look for in the title and text." },
        type: { type: "string", enum: ["note", "todo", "board", "folder"], description: "Only this kind." },
        tag: { type: "string", description: "Only entries with this tag." },
        folder_id: { type: "string", description: "Only what is inside this folder, or 'root' for what is not in any folder." },
        updated_since: { type: "string", description: "Only entries changed after this date/time (ISO 8601, e.g. 2026-12-01)." },
        limit: { type: "integer", minimum: 1, maximum: 50, description: "How many to return (default 20)." },
        offset: { type: "integer", minimum: 0, description: "Skip this many (for the next page)." },
      },
      additionalProperties: false,
    },
    annotations: READ_ONLY,
  },
  {
    needs: "read",
    name: "get_entry",
    title: "Read one entry",
    description: "The full content of one note, todo, board or folder by id: text (all pages), steps with their done state, or nodes and connections, plus tags, folder and comments. A locked entry has no readable content.",
    inputSchema: { type: "object", properties: { id: { type: "string", description: "The entry id (from list_entries)." } }, required: ["id"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    needs: "create",
    name: "create_note",
    title: "Create a note",
    description: "Make a NEW note. It cannot change or delete anything that exists. Write the content as plain text or light Markdown (**bold**, *italic*, - lists, 1. lists, # headings become bold lines). It reaches the phone the next time MidNote syncs and carries the 'AI Generated' tag.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: TITLE_MAX, description: "The note's title." },
        content: { type: "string", maxLength: NOTE_TEXT_MAX, description: "The note's text." },
        folder_id: FOLDER_ID,
        tags: TAGS,
      },
      required: ["title", "content"],
      additionalProperties: false,
    },
    annotations: CREATES,
  },
  {
    needs: "create",
    name: "create_todo",
    title: "Create a todo",
    description: "Make a NEW todo with steps. It cannot change or delete anything that exists. It reaches the phone the next time MidNote syncs and carries the 'AI Generated' tag.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: TITLE_MAX, description: "The todo's title." },
        steps: {
          type: "array",
          maxItems: STEPS_MAX,
          items: {
            type: "object",
            properties: {
              title: { type: "string", description: "The step." },
              details: { type: "string", description: "Optional extra detail for the step." },
              done: { type: "boolean", description: "True if already done (default false)." },
            },
            required: ["title"],
            additionalProperties: false,
          },
          description: "The steps, in order.",
        },
        folder_id: FOLDER_ID,
        tags: TAGS,
      },
      required: ["title", "steps"],
      additionalProperties: false,
    },
    annotations: CREATES,
  },
];

/** The tools this key may see: a read-only key never learns that creating exists. */
export function toolList(scopes: string[]): ToolDef[] {
  return TOOLS.filter((t) => scopes.includes(t.needs)).map(({ needs: _needs, ...def }) => def);
}

const fail = (text: string): ToolResult => ({ text, isError: true });
const ok = (text: string): ToolResult => ({ text, isError: false });

function checked(r: any): any {
  if (r && r.ok === false && r.error === "unauthorized") throw new Unauthorized();
  return r;
}

async function call(ctx: ToolContext, fn: string, args: Record<string, unknown>): Promise<any> {
  return checked(await rpc(ctx.env, ctx.fetch, fn, { p_hash: ctx.hash, ...args }));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);

function optStr(v: unknown, field: string, max: number): string | undefined | { error: string } {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "string") return { error: `${field} must be text.` };
  if (v.length > max) return { error: `${field} is too long (max ${max} characters).` };
  return v;
}

function optInt(v: unknown, field: string, min: number, max: number): number | undefined | { error: string } {
  if (v === undefined || v === null) return undefined;
  if (typeof v !== "number" || !Number.isInteger(v) || v < min || v > max) return { error: `${field} must be a whole number from ${min} to ${max}.` };
  return v;
}

const isErr = (v: unknown): v is { error: string } => isObj(v) && typeof v.error === "string";

export async function callTool(name: string, args: unknown, ctx: ToolContext): Promise<ToolResult | null> {
  const def = TOOLS.find((t) => t.name === name);
  if (!def) return null;
  if (!ctx.scopes.includes(def.needs)) return fail(def.needs === "create" ? "This key is read-only: it cannot create anything." : "This key cannot read.");
  const a = isObj(args) ? args : {};

  try {
    switch (name) {
      case "overview": {
        const r = await call(ctx, "midnote_mcp_overview", {});
        return ok(formatOverview(r));
      }

      case "list_entries": {
        const query = optStr(a.query, "query", 200);
        const tag = optStr(a.tag, "tag", 100);
        const folder = optStr(a.folder_id, "folder_id", 128);
        const since = optStr(a.updated_since, "updated_since", 40);
        const limit = optInt(a.limit, "limit", 1, 50);
        const offset = optInt(a.offset, "offset", 0, 100_000);
        for (const v of [query, tag, folder, since, limit, offset]) if (isErr(v)) return fail(v.error);
        let type: string | null = null;
        if (a.type !== undefined && a.type !== null) {
          if (typeof a.type !== "string" || !["note", "todo", "board", "folder"].includes(a.type)) return fail("type must be note, todo, board or folder.");
          type = storedType(a.type);
        }
        let sinceIso: string | null = null;
        if (typeof since === "string" && since.trim()) {
          const t = Date.parse(since);
          if (Number.isNaN(t)) return fail("updated_since is not a date I can read. Use ISO 8601, e.g. 2026-12-01 or 2026-12-01T09:00:00Z.");
          sinceIso = new Date(t).toISOString();
        }
        const r = await call(ctx, "midnote_mcp_list", {
          p_type: type,
          p_query: typeof query === "string" && query.trim() ? query.trim() : null,
          p_tag: typeof tag === "string" && tag.trim() ? tag.trim() : null,
          p_folder: typeof folder === "string" && folder.trim() ? folder.trim() : null,
          p_since: sinceIso,
          p_limit: typeof limit === "number" ? limit : 20,
          p_offset: typeof offset === "number" ? offset : 0,
        });
        if (r?.ok === false) return fail("That filter was not accepted.");
        return ok(formatList(r));
      }

      case "get_entry": {
        if (typeof a.id !== "string" || !a.id.trim() || a.id.length > 128) return fail("id is required: the entry id from list_entries.");
        const r = await call(ctx, "midnote_mcp_get", { p_id: a.id.trim() });
        if (!r?.found) return fail("No entry with that id. It may be deleted, or not synced from the phone yet.");
        return ok(formatEntry(r));
      }

      case "create_note":
      case "create_todo": {
        const title = typeof a.title === "string" ? a.title.trim() : "";
        if (!title) return fail("title is required.");
        if (title.length > TITLE_MAX) return fail(`title is too long (max ${TITLE_MAX} characters).`);
        let steps: StepInput[] = [];
        let text = "";
        if (name === "create_note") {
          if (typeof a.content !== "string") return fail("content is required (the note's text).");
          if (a.content.length > NOTE_TEXT_MAX) return fail(`content is too long (max ${NOTE_TEXT_MAX} characters).`);
          text = a.content;
        } else {
          if (!Array.isArray(a.steps) || a.steps.length === 0) return fail("steps is required: a list of at least one step.");
          if (a.steps.length > STEPS_MAX) return fail(`Too many steps (max ${STEPS_MAX}).`);
          for (const s of a.steps) {
            if (!isObj(s) || typeof s.title !== "string" || !s.title.trim()) return fail("Every step needs a title.");
            steps.push({ title: s.title, details: typeof s.details === "string" ? s.details : undefined, done: s.done === true });
          }
        }
        if (a.tags !== undefined && (!Array.isArray(a.tags) || a.tags.length > 10 || a.tags.some((t) => typeof t !== "string"))) return fail("tags must be a list of up to 10 tag names.");
        const folderArg = optStr(a.folder_id, "folder_id", 128);
        if (isErr(folderArg)) return fail(folderArg.error);

        // what exists: the folders (a folder_id must be one of them) and the tags (only ones already in use are kept)
        const o = await call(ctx, "midnote_mcp_overview", {});
        let parentId: string | null = null;
        if (typeof folderArg === "string" && folderArg.trim() && folderArg.trim() !== "root") {
          const f = (Array.isArray(o?.folders) ? o.folders : []).find((x: any) => x?.id === folderArg.trim());
          if (!f) return fail("folder_id is not a folder of this account. Use overview to see the folders and their ids.");
          parentId = f.id;
        }
        const known: string[] = (Array.isArray(o?.tags) ? o.tags : []).map((t: any) => String(t?.name ?? ""));
        const keep: string[] = [];
        const ignored: string[] = [];
        for (const t of (a.tags as string[] | undefined) ?? []) {
          const hit = known.find((k) => k.toLowerCase() === t.trim().toLowerCase());
          if (hit && hit !== MADE_BY_AI_TAG && !keep.includes(hit)) keep.push(hit);
          else if (!hit && t.trim()) ignored.push(t.trim());
        }

        const id = ctx.uuid();
        const nowIso = new Date(ctx.now()).toISOString();
        const entry = name === "create_note" ? buildNote({ id, nowIso, title, text, tags: keep, parentId }) : buildTodo({ id, nowIso, title, steps, newId: ctx.uuid, tags: keep, parentId });
        const r = await call(ctx, "midnote_mcp_create", { p_entry: entry });
        if (r?.ok !== true) {
          if (r?.error === "cloud-full") return fail("MidNote's cloud storage is full for this plan, so nothing was created. Free some space (or upgrade the plan) and try again.");
          if (r?.error === "rate-limited") return fail("Too many entries were created through this key in the last hour (the limit is 40). Try again later.");
          return fail("The entry could not be created.");
        }
        const what = name === "create_note" ? "note" : "todo";
        return ok(
          `Created ${what} "${entry.title}" (id ${id}). It will appear on the phone the next time MidNote syncs.` +
            (ignored.length ? ` These tags were left off because they are not tags the person uses: ${ignored.join(", ")}.` : ""),
        );
      }
    }
  } catch (err) {
    if (err instanceof Unauthorized) throw err;
    if (err instanceof StoreError) return fail("MidNote's server could not be reached just now. Try again in a moment.");
    throw err;
  }
  return null;
}
