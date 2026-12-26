// The tools Claude sees. Every one goes through a midnote_mcp_* function that checks the key itself, so even a bug here cannot
// show or change anything the key's owner could not. A key has scopes: read, create, update (change what exists), delete (move to
// the Trash and back). A key is only ever shown the tools its scopes allow.
import {
  buildBoard,
  buildFolder,
  buildNote,
  buildTodo,
  changeBoard,
  cleanTitle,
  EDGES_MAX,
  FOLDER_NAME_MAX,
  MADE_BY_AI_TAG,
  NODE_BODY_MAX,
  NODE_LABEL_MAX,
  NODES_MAX,
  noteHtml,
  NOTE_TEXT_MAX,
  replaceSteps,
  splitVersion,
  STEPS_MAX,
  TITLE_MAX,
  withVersion,
  type BoardChange,
  type LinkInput,
  type NodeInput,
  type StepInput,
} from "./entry";
import { formatEntry, formatList, formatOverview, storedType } from "./format";
import { rpc, StoreError, type FetchFn, type StoreEnv } from "./store";
import { cleanTagName } from "../../../src/lib/utils/tagNames";

/** The tags MidNote itself owns (src/lib/utils/systemTags.ts): never created, renamed or counted here. */
const BUILT_IN_TAGS = ["AI Generated", "Example"];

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

type Scope = "read" | "create" | "update" | "delete";

const READ_ONLY = { readOnlyHint: true, destructiveHint: false, idempotentHint: true, openWorldHint: false };
const CREATES = { readOnlyHint: false, destructiveHint: false, idempotentHint: false, openWorldHint: false };
const OVERWRITES = { readOnlyHint: false, destructiveHint: true, idempotentHint: false, openWorldHint: false };
const RESTORES = { readOnlyHint: false, destructiveHint: false, idempotentHint: true, openWorldHint: false };

const FOLDER_ID = { type: "string", description: "Id of the folder to put it in (see overview). Leave out for the top level." };
const TAGS = { type: "array", items: { type: "string" }, maxItems: 10, description: "Tags to put on it. Tags the person already uses are kept. A NEW tag name is created only while the person's plan has room for it (free 20 tags, gold 100, platinum no limit); otherwise it is left off and the answer says so. The 'AI Generated' tag is always added." };
const FOLDER_TAGS = { type: "array", items: { type: "string" }, maxItems: 10, description: "Tags for the folder. A folder's tags apply to everything inside it, so only tags the person already uses are kept (a folder never makes a new tag) and 'AI Generated' is not added." };
const ENTRY_ID = { type: "string", description: "The entry id (from list_entries)." };
const VERSION = { type: "string", description: "The entry's 'Updated' value exactly as get_entry showed it. The change is refused if the entry changed since you read it." };
const CHANGE_FOLDER = { type: "string", description: "Move it into this folder (id from overview), or 'root' for the top level. Leave out to keep it where it is." };
const CHANGE_TAGS = { type: "array", items: { type: "string" }, maxItems: 10, description: "The COMPLETE list of tags it should have afterwards (resend the ones it keeps). Tags the person already uses are kept; a NEW tag name is created only while the person's plan has room (free 20, gold 100, platinum no limit), otherwise it is left off and the answer says so. 'AI Generated' is always added. Leave out to keep the tags." };
const CHANGE_FOLDER_TAGS = { type: "array", items: { type: "string" }, maxItems: 10, description: "The COMPLETE list of tags the folder should have afterwards (resend the ones it keeps). Only tags the person already uses are kept. Leave out to keep the tags." };
const STEP_ITEMS = {
  type: "object",
  properties: {
    title: { type: "string", description: "The step." },
    details: { type: "string", description: "Optional extra detail for the step." },
    done: { type: "boolean", description: "True if done." },
  },
  required: ["title"],
  additionalProperties: false,
};
const NODE_ITEMS = {
  type: "object",
  properties: {
    key: { type: "string", description: "A short name for this node, unique in this call. Used only to draw links; it is not stored." },
    label: { type: "string", maxLength: NODE_LABEL_MAX, description: "The node's title." },
    body: { type: "string", maxLength: NODE_BODY_MAX, description: "Optional longer text under the title." },
  },
  required: ["key", "label"],
  additionalProperties: false,
};
const LINK_ITEMS = {
  type: "object",
  properties: {
    from: { type: "string", description: "Key of the node the arrow starts at." },
    to: { type: "string", description: "Key of the node the arrow points at." },
    label: { type: "string", description: "Optional words on the line (e.g. 'blocks')." },
    directed: { type: "boolean", description: "False for a plain line without an arrowhead (default true: an arrow)." },
  },
  required: ["from", "to"],
  additionalProperties: false,
};

const TOOLS: Array<ToolDef & { needs: Scope }> = [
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
    description: "The full content of one note, todo, board or folder by id: text (all pages), steps with their done state, or nodes (with their ids) and connections, plus tags, folder and comments. A locked entry has no readable content. Its 'Updated' value is what the update and delete tools want as expected_version.",
    inputSchema: { type: "object", properties: { id: ENTRY_ID }, required: ["id"], additionalProperties: false },
    annotations: READ_ONLY,
  },
  {
    needs: "create",
    name: "create_note",
    title: "Create a note",
    description:
      "Make a NEW note. The person's rules apply: a note is never duplicated (if a note with this name already exists this is refused: change that one with update_note instead), and the name carries a version number, which is added for you ('Plan' becomes 'Plan v1'). Write the content as plain text or light Markdown (**bold**, *italic*, - lists, 1. lists, # headings become bold lines). It reaches the phone the next time MidNote syncs and carries the 'AI Generated' tag.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: TITLE_MAX, description: "The note's title (a version number is added)." },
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
    description: "Make a NEW todo with steps. It reaches the phone the next time MidNote syncs and carries the 'AI Generated' tag.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: TITLE_MAX, description: "The todo's title." },
        steps: { type: "array", maxItems: STEPS_MAX, items: STEP_ITEMS, description: "The steps, in order." },
        folder_id: FOLDER_ID,
        tags: TAGS,
      },
      required: ["title", "steps"],
      additionalProperties: false,
    },
    annotations: CREATES,
  },
  {
    needs: "create",
    name: "create_board",
    title: "Create a board",
    description:
      "Make a NEW board: nodes (ideas) joined by arrows. Give the nodes and the links between them by key; you never give positions, the app's own layout places them (arrows run top to bottom). It reaches the phone the next time MidNote syncs and carries the 'AI Generated' tag.",
    inputSchema: {
      type: "object",
      properties: {
        title: { type: "string", maxLength: TITLE_MAX, description: "The board's title." },
        nodes: { type: "array", minItems: 1, maxItems: NODES_MAX, items: NODE_ITEMS, description: "The nodes." },
        links: { type: "array", maxItems: EDGES_MAX, items: LINK_ITEMS, description: "The arrows between nodes, by their keys." },
        folder_id: FOLDER_ID,
        tags: TAGS,
      },
      required: ["title", "nodes"],
      additionalProperties: false,
    },
    annotations: CREATES,
  },
  {
    needs: "create",
    name: "create_folder",
    title: "Create a folder",
    description:
      "Make a NEW folder, at the top level or inside another folder. The person's plan limits how many folders they can have (free 5, gold 25, platinum any number): at the limit this is refused and nothing is made. Folders are at most 5 levels deep. Put things into it afterwards with the folder_id of create_note, update_note and the other tools. It reaches the phone the next time MidNote syncs.",
    inputSchema: {
      type: "object",
      properties: {
        name: { type: "string", maxLength: 200, description: `The folder's name (up to ${FOLDER_NAME_MAX} characters).` },
        folder_id: { type: "string", description: "Id of the folder to make it in (see overview). Leave out for the top level." },
        tags: FOLDER_TAGS,
      },
      required: ["name"],
      additionalProperties: false,
    },
    annotations: CREATES,
  },
  {
    needs: "update",
    name: "update_note",
    title: "Change a note (new version)",
    description:
      "Override an existing note with new content instead of making a new note (the person's rule). When you replace the text, the version in the name goes up by one ('Plan v2' becomes 'Plan v3'; a name with no version counts as v1). A rename on its own keeps the version, so to mark an older version for deletion put the marker at the FRONT and leave the version at the end ('Plan v1' becomes 'DELETE Plan v1'). Read the note with get_entry first and pass its 'Updated' value as expected_version. The whole text is replaced, so send the complete new text. A note with several pages must be edited on the phone. Only the cloud copy changes: if the person edited this note on the phone and has not synced yet, that edit can be lost, so when in doubt ask them to sync first. The change reaches the phone on its next sync.",
    inputSchema: {
      type: "object",
      properties: {
        id: ENTRY_ID,
        expected_version: VERSION,
        title: { type: "string", maxLength: TITLE_MAX, description: "A new name. With new text the version is set for you (it goes up by one). On its own a rename keeps the version: a trailing 'v3' you write is kept, otherwise the note's current version stays. Leave out to keep the name." },
        content: { type: "string", maxLength: NOTE_TEXT_MAX, description: "The complete new text (plain text or light Markdown). Leave out to keep the text." },
        folder_id: CHANGE_FOLDER,
        tags: CHANGE_TAGS,
      },
      required: ["id", "expected_version"],
      additionalProperties: false,
    },
    annotations: OVERWRITES,
  },
  {
    needs: "update",
    name: "update_todo",
    title: "Change a todo",
    description:
      "Change an existing todo. 'steps' REPLACES the whole list: send every step you want to keep (a step whose title already exists keeps its place, details and done state unless you give new ones). Read it with get_entry first and pass its 'Updated' value as expected_version. Only the cloud copy changes: an unsynced edit made on the phone can be lost, so when in doubt ask the person to sync first.",
    inputSchema: {
      type: "object",
      properties: {
        id: ENTRY_ID,
        expected_version: VERSION,
        title: { type: "string", maxLength: TITLE_MAX, description: "A new title. Leave out to keep it." },
        steps: { type: "array", minItems: 1, maxItems: STEPS_MAX, items: STEP_ITEMS, description: "The complete new list of steps, in order. Leave out to keep the steps." },
        folder_id: CHANGE_FOLDER,
        tags: CHANGE_TAGS,
      },
      required: ["id", "expected_version"],
      additionalProperties: false,
    },
    annotations: OVERWRITES,
  },
  {
    needs: "update",
    name: "update_board",
    title: "Change a board",
    description:
      "Change an existing board without disturbing how the person arranged it: add nodes (placed below the existing ones) and links, edit or remove nodes by id (get_entry lists the node ids; removing a node removes its links). New links may join new nodes (by key) or existing ones (by id). Read the board with get_entry first and pass its 'Updated' value as expected_version. Only the cloud copy changes: an unsynced edit made on the phone can be lost, so when in doubt ask the person to sync first.",
    inputSchema: {
      type: "object",
      properties: {
        id: ENTRY_ID,
        expected_version: VERSION,
        title: { type: "string", maxLength: TITLE_MAX, description: "A new title. Leave out to keep it." },
        add_nodes: { type: "array", maxItems: NODES_MAX, items: NODE_ITEMS, description: "New nodes." },
        add_links: { type: "array", maxItems: EDGES_MAX, items: LINK_ITEMS, description: "New arrows. 'from' and 'to' are the key of a new node or the id of an existing one." },
        edit_nodes: {
          type: "array",
          items: {
            type: "object",
            properties: { id: { type: "string", description: "Id of the existing node." }, label: { type: "string", maxLength: NODE_LABEL_MAX }, body: { type: ["string", "null"], maxLength: NODE_BODY_MAX, description: "New text under the title; null clears it." } },
            required: ["id"],
            additionalProperties: false,
          },
          description: "Change the title or text of existing nodes.",
        },
        remove_nodes: { type: "array", items: { type: "string" }, description: "Ids of nodes to remove (their links go too)." },
        folder_id: CHANGE_FOLDER,
        tags: CHANGE_TAGS,
      },
      required: ["id", "expected_version"],
      additionalProperties: false,
    },
    annotations: OVERWRITES,
  },
  {
    needs: "update",
    name: "update_folder",
    title: "Change a folder",
    description:
      "Rename a folder, move it inside another folder (or to the top level with 'root'), or change its tags. A folder can't go inside itself or something inside it, and the folders must stay within 5 levels. To put notes, todos or boards in or out of a folder use their own update tool with folder_id. Read the folder with get_entry first and pass its 'Updated' value as expected_version. Leave out what should stay as it is.",
    inputSchema: {
      type: "object",
      properties: {
        id: ENTRY_ID,
        expected_version: VERSION,
        name: { type: "string", maxLength: 200, description: `The new name (up to ${FOLDER_NAME_MAX} characters).` },
        folder_id: CHANGE_FOLDER,
        tags: CHANGE_FOLDER_TAGS,
      },
      required: ["id", "expected_version"],
      additionalProperties: false,
    },
    annotations: OVERWRITES,
  },
  {
    needs: "delete",
    name: "delete_entry",
    title: "Move an entry to the Trash",
    description:
      "Move a note, todo, board or folder to the Trash. Nothing is deleted for good: the person (or restore_entry) can bring it back. For a folder, 'contents' says what happens to what is inside it: 'lift' (the default) moves it up one level so only the folder goes, 'all' sends everything inside to the Trash with it. A folder holding locked entries, or more than 200 things, is refused. Read it with get_entry first and pass its 'Updated' value as expected_version.",
    inputSchema: {
      type: "object",
      properties: {
        id: ENTRY_ID,
        expected_version: VERSION,
        contents: { type: "string", enum: ["lift", "all"], description: "Folders only: 'lift' (default) = what is inside moves up one level; 'all' = everything inside goes to the Trash too." },
      },
      required: ["id", "expected_version"],
      additionalProperties: false,
    },
    annotations: OVERWRITES,
  },
  {
    needs: "delete",
    name: "restore_entry",
    title: "Bring an entry back from the Trash",
    description: "Take a note, todo, board or folder out of the Trash. For a folder only the folder comes back (and the plan's folder limit applies again); what was trashed with it stays in the Trash. Pass its 'Updated' value (from get_entry) as expected_version.",
    inputSchema: { type: "object", properties: { id: ENTRY_ID, expected_version: VERSION }, required: ["id", "expected_version"], additionalProperties: false },
    annotations: RESTORES,
  },
];

/** The tools this key may see: a key never learns that a tool outside its scopes exists. */
export function toolList(scopes: string[]): ToolDef[] {
  return TOOLS.filter((t) => scopes.includes(t.needs)).map(({ needs: _needs, ...def }) => def);
}

const fail = (text: string): ToolResult => ({ text, isError: true });
const ok = (text: string): ToolResult => ({ text, isError: false });
const isResult = (v: unknown): v is ToolResult => !!v && typeof v === "object" && "isError" in (v as object);

function checked(r: any): any {
  if (r && r.ok === false && r.error === "unauthorized") throw new Unauthorized();
  return r;
}

async function call(ctx: ToolContext, fn: string, args: Record<string, unknown>): Promise<any> {
  return checked(await rpc(ctx.env, ctx.fetch, fn, { p_hash: ctx.hash, ...args }));
}

const isObj = (v: unknown): v is Record<string, unknown> => !!v && typeof v === "object" && !Array.isArray(v);
const asStr = (v: unknown): string => (typeof v === "string" ? v : "");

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

const ensureAi = (tags: string[]) => (tags.includes(MADE_BY_AI_TAG) ? tags : [...tags, MADE_BY_AI_TAG]);
const tagsOf = (e: any): string[] => (Array.isArray(e?.tags) ? e.tags.filter((t: unknown): t is string => typeof t === "string") : []);

// ---------------------------------------------------------------------------------------------------- shared steps

interface Where {
  /** undefined = leave where it is (changes) / top level (new) */
  parentId: string | null | undefined;
  /** the tags to keep (the person's own, plus any new names the plan has room for); undefined = not given */
  tags: string[] | undefined;
  /** new tag names that were created because the plan has room */
  created: string[];
  /** new tag names left off because the plan's tag limit is used up */
  limited: string[];
  /** the plan's tag limit (null = none), for the message */
  tagLimit: number | null;
  /** names that cannot be tags here (a folder never makes new ones, built-in names, too long) */
  ignored: string[];
}

/**
 * The folder_id and tags of a request, checked against what the person really has: folders must exist; tags they already use are kept;
 * a NEW tag name is created for a note, todo or board only while the plan has room (the database says how much), and never for a folder.
 */
async function resolveWhere(ctx: ToolContext, folderArg: unknown, tagsArg: unknown, forNew: boolean, kind: "entry" | "folder" = "entry"): Promise<Where | ToolResult> {
  if (tagsArg !== undefined && (!Array.isArray(tagsArg) || tagsArg.length > 10 || tagsArg.some((t) => typeof t !== "string"))) return fail("tags must be a list of up to 10 tag names.");
  const folder = optStr(folderArg, "folder_id", 128);
  if (isErr(folder)) return fail(folder.error);
  const o = await call(ctx, "midnote_mcp_overview", {});
  let parentId: string | null | undefined = forNew ? null : undefined;
  if (typeof folder === "string" && folder.trim()) {
    if (folder.trim() === "root") parentId = null;
    else {
      const f = (Array.isArray(o?.folders) ? o.folders : []).find((x: any) => x?.id === folder.trim());
      if (!f) return fail("folder_id is not a folder of this account. Use overview to see the folders and their ids.");
      parentId = f.id;
    }
  }
  const known: string[] = (Array.isArray(o?.tags) ? o.tags : []).map((t: any) => String(t?.name ?? ""));
  const keep: string[] = [];
  const ignored: string[] = [];
  const unknown: string[] = [];
  for (const t of (tagsArg as string[] | undefined) ?? []) {
    const hit = known.find((k) => k.toLowerCase() === t.trim().toLowerCase());
    if (hit && hit !== MADE_BY_AI_TAG) {
      if (!keep.includes(hit)) keep.push(hit);
    } else if (!hit && t.trim()) {
      const name = cleanTagName(t);
      if (!name || BUILT_IN_TAGS.some((b) => b.toLowerCase() === name.toLowerCase())) ignored.push(t.trim());
      else if (!unknown.some((u) => u.toLowerCase() === name.toLowerCase())) unknown.push(name);
    }
  }
  const created: string[] = [];
  const limited: string[] = [];
  let tagLimit: number | null = null;
  if (unknown.length) {
    if (kind === "folder") ignored.push(...unknown);
    else {
      const room = await call(ctx, "midnote_mcp_tag_room", {});
      // if the database cannot say how much room there is, nothing new is made
      let left = 0;
      if (room?.ok === true) {
        tagLimit = room.limit === null || room.limit === undefined ? null : Number(room.limit);
        left = tagLimit === null ? Number.POSITIVE_INFINITY : Math.max(0, tagLimit - Number(room.used ?? 0));
      }
      for (const name of unknown) {
        if (left > 0) {
          keep.push(name);
          created.push(name);
          left--;
        } else limited.push(name);
      }
    }
  }
  return { parentId, tags: tagsArg === undefined ? undefined : keep, created, limited, tagLimit, ignored };
}

/** What to add to an answer about the tags that were asked for. */
function tagNote(w: Where, kind: "entry" | "folder"): string {
  const bits: string[] = [];
  if (w.created.length) bits.push(`New tags created: ${w.created.join(", ")}.`);
  if (w.limited.length) bits.push(`Left off because the person's plan allows ${w.tagLimit ?? "a limited number of"} tags and they are all in use: ${w.limited.join(", ")}.`);
  if (w.ignored.length) bits.push(kind === "folder" ? `Left off: a folder only takes tags the person already uses (${w.ignored.join(", ")}).` : `Left off, not usable as tags: ${w.ignored.join(", ")}.`);
  return bits.length ? ` ${bits.join(" ")}` : "";
}

const sameSecond = (a: string, b: string) => {
  const x = Date.parse(a);
  const y = Date.parse(b);
  return !Number.isNaN(x) && !Number.isNaN(y) && Math.floor(x / 1000) === Math.floor(y / 1000);
};

/** The entry to change, with every refusal that can be made before asking the database (the database checks all of them again). */
async function loadForChange(ctx: ToolContext, a: Record<string, unknown>, want: "regular" | "todo" | "board" | "folder" | "any", mode: "change" | "trash" | "restore"): Promise<{ cur: any; id: string; expected: string } | ToolResult> {
  if (typeof a.id !== "string" || !a.id.trim() || a.id.length > 128) return fail("id is required: the entry id from list_entries.");
  if (typeof a.expected_version !== "string" || !a.expected_version.trim() || a.expected_version.length > 40) return fail("expected_version is required: the entry's 'Updated' value from get_entry, so a change never overwrites something newer.");
  const id = a.id.trim();
  const cur = await call(ctx, "midnote_mcp_get", { p_id: id });
  if (!cur?.found) return fail("No entry with that id. It may be deleted, or not synced from the phone yet.");
  const type = String(cur.type);
  if (want === "any" ? !["regular", "todo", "board", "folder"].includes(type) : type !== want) {
    return fail(`That entry is a ${KINDS[type] ?? type}, not a ${KINDS[want] ?? want}. Use the tool for its own kind.`);
  }
  const e = cur.entry ?? {};
  if (e.encrypted === true) return fail("This entry is locked, so its content cannot be changed here.");
  const trashed = asStr(e.deletedAt) !== "";
  if (mode === "restore" && !trashed) return fail("That entry is not in the Trash.");
  if (mode !== "restore" && trashed) return fail(mode === "trash" ? "That entry is already in the Trash." : "That entry is in the Trash. Bring it back with restore_entry first.");
  if (!sameSecond(String(cur.lastModified), a.expected_version)) {
    return fail(`This entry changed after you read it (its 'Updated' is now ${String(cur.lastModified)}). Read it again with get_entry and redo the change from what it says now.`);
  }
  return { cur, id, expected: String(cur.lastModified) };
}

/** Ask the database to make the change; its reply (or refusal) becomes the tool's answer. */
async function modify(ctx: ToolContext, id: string, expected: string, action: "update" | "trash" | "restore", changes: Record<string, unknown>): Promise<{ lastModified: string } | ToolResult> {
  const r = await call(ctx, "midnote_mcp_modify", { p_id: id, p_expected: expected, p_action: action, p_changes: changes });
  if (r?.ok === true) return { lastModified: String(r.lastModified ?? "") };
  switch (r?.error) {
    case "conflict":
      return fail(`This entry changed while you were working on it (its 'Updated' is now ${String(r.lastModified ?? "later")}). Nothing was changed. Read it again with get_entry and redo the change.`);
    case "not-found":
      return fail("No entry with that id. It may be deleted, or not synced from the phone yet.");
    case "locked":
    case "encrypted":
      return fail("This entry is locked or encrypted, so it cannot be changed here.");
    case "trashed":
      return fail(action === "update" ? "That entry is in the Trash. Bring it back with restore_entry first." : "That entry is already in the Trash.");
    case "not-trashed":
      return fail("That entry is not in the Trash.");
    case "bad-type":
      return fail("Only notes, todos and boards can be changed here.");
    case "cloud-full":
      return fail("MidNote's cloud storage is full for this plan, so nothing was changed. Free some space (or upgrade the plan) and try again.");
    case "rate-limited":
      return fail("Too many changes were made through this key in the last hour (the limit is 60). Try again later.");
    case "not-applied":
      return fail("Nothing was changed: the cloud holds a newer copy than the one you read. Read it again with get_entry.");
    case "bad-changes":
      return fail("The change was not accepted (something in it is the wrong shape or too big).");
    default:
      return fail("The change could not be made.");
  }
}

/** The database's refusal for a folder, as a sentence Claude can act on. */
function folderRefusal(r: any, action: "create" | "update" | "trash" | "restore"): string {
  switch (r?.error) {
    case "folder-limit":
      return `The person's ${String(r.plan ?? "current")} plan has up to ${String(r.limit ?? "a limited number of")} folders and they are all made, so ${action === "restore" ? "this folder cannot come back" : "no new folder was made"}. They can delete a folder or upgrade the plan.`;
    case "too-deep":
      return "Folders can be at most 5 levels deep, so it cannot go there. Choose a folder higher up.";
    case "bad-parent":
      return "folder_id is not a live folder of this account (it may be in the Trash). Use overview to see the folders and their ids.";
    case "bad-tags":
      return "A folder only takes tags the person already uses.";
    case "self":
      return "A folder cannot go inside itself.";
    case "descendant":
      return "A folder cannot go inside something that is inside it.";
    case "has-locked":
      return `${Number(r.count ?? 1) === 1 ? "A locked entry is" : `${Number(r.count)} locked entries are`} inside, and locked entries cannot be moved or trashed from here. Nothing was changed. Move them out in the app first.`;
    case "too-many":
      return `That folder holds ${Number(r.count ?? 0) - 1} things, too many to move at once from here (the limit is 199). Nothing was changed. Do it in the app, or move some out first.`;
    case "conflict":
      return `This folder changed while you were working on it (its 'Updated' is now ${String(r.lastModified ?? "later")}). Nothing was changed. Read it again with get_entry and redo the change.`;
    case "not-found":
      return "No entry with that id. It may be deleted, or not synced from the phone yet.";
    case "bad-type":
      return "That is not a folder. Use the tool for its own kind.";
    case "trashed":
      return action === "update" ? "That folder is in the Trash. Bring it back with restore_entry first." : "That folder is already in the Trash.";
    case "not-trashed":
      return "That folder is not in the Trash.";
    case "cloud-full":
      return "MidNote's cloud storage is full for this plan, so nothing was changed. Free some space (or upgrade the plan) and try again.";
    case "rate-limited":
      return action === "create" ? "Too many entries were created through this key in the last hour (the limit is 40). Try again later." : "Too many changes were made through this key in the last hour (the limit is 60). Try again later.";
    case "not-applied":
      return "Nothing was changed: something in the cloud was newer than the copy that was read. Read it again with get_entry and redo the change.";
    case "bad-changes":
    case "bad-mode":
    case "bad-entry":
    case "bad-id":
      return "The change was not accepted (something in it is the wrong shape or too big).";
    case "exists":
      return "That id is already taken. Try again.";
    default:
      return action === "create" ? "The folder could not be made." : "The change could not be made.";
  }
}

/** Ask the database to change a folder (rename / move / tags, to the Trash, or back). */
async function folderModify(ctx: ToolContext, id: string, expected: string, action: "update" | "trash" | "restore", changes: Record<string, unknown>, mode: "lift" | "all" | null): Promise<{ lastModified: string; affected: number } | ToolResult> {
  const r = await call(ctx, "midnote_mcp_folder_modify", { p_id: id, p_expected: expected, p_action: action, p_changes: changes, p_mode: mode });
  if (r?.ok === true) return { lastModified: String(r.lastModified ?? ""), affected: Number(r.affected ?? 1) };
  return fail(folderRefusal(r, action));
}

const KINDS: Record<string, string> = { regular: "note", todo: "todo", board: "board", folder: "folder" };

function parseSteps(v: unknown, required: boolean): StepInput[] | ToolResult | undefined {
  if (v === undefined) return required ? fail("steps is required: a list of at least one step.") : undefined;
  if (!Array.isArray(v) || v.length === 0) return fail("steps must be a list of at least one step.");
  if (v.length > STEPS_MAX) return fail(`Too many steps (max ${STEPS_MAX}).`);
  const out: StepInput[] = [];
  for (const s of v) {
    if (!isObj(s) || typeof s.title !== "string" || !s.title.trim()) return fail("Every step needs a title.");
    out.push({ title: s.title, details: typeof s.details === "string" ? s.details : undefined, done: typeof s.done === "boolean" ? s.done : undefined });
  }
  return out;
}

function parseNodes(v: unknown): NodeInput[] | ToolResult {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return fail("nodes must be a list.");
  if (v.length > NODES_MAX) return fail(`Too many nodes (max ${NODES_MAX}).`);
  const out: NodeInput[] = [];
  for (const n of v) {
    if (!isObj(n) || typeof n.key !== "string" || !n.key.trim() || typeof n.label !== "string" || !n.label.trim()) return fail("Every node needs a key and a label.");
    if (n.label.length > NODE_LABEL_MAX || (typeof n.body === "string" && n.body.length > NODE_BODY_MAX)) return fail(`A node's label is at most ${NODE_LABEL_MAX} characters and its body ${NODE_BODY_MAX}.`);
    out.push({ key: n.key.trim(), label: n.label, body: typeof n.body === "string" ? n.body : undefined });
  }
  return out;
}

function parseLinks(v: unknown): LinkInput[] | ToolResult {
  if (v === undefined || v === null) return [];
  if (!Array.isArray(v)) return fail("links must be a list.");
  if (v.length > EDGES_MAX) return fail(`Too many links (max ${EDGES_MAX}).`);
  const out: LinkInput[] = [];
  for (const l of v) {
    if (!isObj(l) || typeof l.from !== "string" || !l.from.trim() || typeof l.to !== "string" || !l.to.trim()) return fail("Every link needs 'from' and 'to'.");
    out.push({ from: l.from.trim(), to: l.to.trim(), label: typeof l.label === "string" ? l.label : undefined, directed: typeof l.directed === "boolean" ? l.directed : undefined });
  }
  return out;
}

const synced = "It reaches the phone the next time MidNote syncs.";

export async function callTool(name: string, args: unknown, ctx: ToolContext): Promise<ToolResult | null> {
  const def = TOOLS.find((t) => t.name === name);
  if (!def) return null;
  if (!ctx.scopes.includes(def.needs)) {
    return fail(def.needs === "read" ? "This key cannot read." : `This key is not allowed to ${def.needs === "create" ? "create anything" : def.needs === "update" ? "change anything" : "delete anything"}.`);
  }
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
      case "create_todo":
      case "create_board": {
        const title = typeof a.title === "string" ? a.title.trim() : "";
        if (!title) return fail("title is required.");
        if (title.length > TITLE_MAX) return fail(`title is too long (max ${TITLE_MAX} characters).`);
        let steps: StepInput[] = [];
        let text = "";
        let nodes: NodeInput[] = [];
        let links: LinkInput[] = [];
        if (name === "create_note") {
          if (typeof a.content !== "string") return fail("content is required (the note's text).");
          if (a.content.length > NOTE_TEXT_MAX) return fail(`content is too long (max ${NOTE_TEXT_MAX} characters).`);
          text = a.content;
        } else if (name === "create_todo") {
          const s = parseSteps(a.steps, true);
          if (isResult(s)) return s;
          steps = s ?? [];
        } else {
          const n = parseNodes(a.nodes);
          if (isResult(n)) return n;
          if (n.length === 0) return fail("nodes is required: at least one node.");
          const l = parseLinks(a.links);
          if (isResult(l)) return l;
          nodes = n;
          links = l;
        }
        const where = await resolveWhere(ctx, a.folder_id, a.tags, true);
        if (isResult(where)) return where;

        // the person's rules for notes: never a duplicate, and a version number in the name
        let entryTitle = title;
        if (name === "create_note") {
          const { base, n } = splitVersion(title);
          const found = await call(ctx, "midnote_mcp_find_notes", { p_base: base });
          const items: any[] = Array.isArray(found?.items) ? found.items : [];
          if (items.length) {
            const list = items.map((i) => `"${asStr(i.title)}" (id ${asStr(i.id)}, Updated ${asStr(i.lastModified)})`).join("; ");
            return fail(
              `A note with this name already exists: ${list}. The person's rule is never to make a duplicate: put the new information into that note instead, as a new version.` +
                (ctx.scopes.includes("update") ? " Use update_note with that id and its Updated value as expected_version." : " This key cannot change notes, so tell the person instead of creating another one."),
            );
          }
          entryTitle = withVersion(base, n ?? 1);
        }

        const id = ctx.uuid();
        const nowIso = new Date(ctx.now()).toISOString();
        const parentId = where.parentId ?? null;
        const tags = where.tags ?? [];
        let entry;
        if (name === "create_note") entry = buildNote({ id, nowIso, title: entryTitle, text, tags, parentId });
        else if (name === "create_todo") entry = buildTodo({ id, nowIso, title, steps, newId: ctx.uuid, tags, parentId });
        else {
          const b = buildBoard({ id, nowIso, title, nodes, links, newId: ctx.uuid, tags, parentId });
          if ("error" in b) return fail(b.error);
          entry = b;
        }
        const r = await call(ctx, "midnote_mcp_create", { p_entry: entry });
        if (r?.ok !== true) {
          if (r?.error === "cloud-full") return fail("MidNote's cloud storage is full for this plan, so nothing was created. Free some space (or upgrade the plan) and try again.");
          if (r?.error === "rate-limited") return fail("Too many entries were created through this key in the last hour (the limit is 40). Try again later.");
          return fail("The entry could not be created.");
        }
        return ok(
          `Created ${KINDS[entry.type]} "${entry.title}" (id ${id}). ${synced}` +
            tagNote(where, "entry"),
        );
      }

      case "update_note": {
        const got = await loadForChange(ctx, a, "regular", "change");
        if (isResult(got)) return got;
        const title = optStr(a.title, "title", TITLE_MAX);
        const content = optStr(a.content, "content", NOTE_TEXT_MAX);
        for (const v of [title, content]) if (isErr(v)) return fail(v.error);
        if (title === undefined && content === undefined && a.tags === undefined && a.folder_id === undefined) return fail("Nothing to change: give a title, content, tags or folder_id.");
        if (typeof title === "string" && !title.trim()) return fail("title cannot be empty.");
        const e = got.cur.entry;
        if (typeof content === "string" && Array.isArray(e.pages) && e.pages.length > 0) return fail("This note has several pages, and only its first page could be replaced from here. Edit it on the phone.");
        const where = await resolveWhere(ctx, a.folder_id, a.tags, false);
        if (isResult(where)) return where;

        const changes: Record<string, unknown> = {};
        const now = splitVersion(asStr(e.title));
        let newTitle = asStr(e.title);
        if (title !== undefined || content !== undefined) {
          const given = typeof title === "string" ? splitVersion(title) : null;
          const base = given ? given.base : now.base;
          // New text is the next version. A rename alone keeps the version: the one written at the end of the new name, else the one it has now
          // (so an older version can be marked "DELETE Plan v1" without it turning into v2).
          const n = content !== undefined ? (now.n ?? 1) + 1 : (given?.n ?? now.n ?? 1);
          if (base.toLowerCase() !== now.base.toLowerCase()) {
            const found = await call(ctx, "midnote_mcp_find_notes", { p_base: base });
            const other = (Array.isArray(found?.items) ? found.items : []).filter((i: any) => asStr(i.id) !== got.id);
            if (other.length) return fail(`Another note is already called "${asStr(other[0].title)}" (id ${asStr(other[0].id)}). The person's rule is never to duplicate: pick a different name, or put the text into that note.`);
          }
          newTitle = withVersion(base, n);
          changes.title = newTitle;
        }
        if (typeof content === "string") changes.content = noteHtml(content);
        // "AI Generated" says the text came from the AI: a rename or a move leaves the tags alone
        if (content !== undefined || where.tags !== undefined) changes.tags = ensureAi(where.tags ?? tagsOf(e));
        if (where.parentId !== undefined) changes.parentId = where.parentId;

        const done = await modify(ctx, got.id, got.expected, "update", changes);
        if (isResult(done)) return done;
        return ok(`Updated note "${newTitle}" (id ${got.id}). Its new 'Updated' value is ${done.lastModified}. ${synced}` + tagNote(where, "entry"));
      }

      case "update_todo": {
        const got = await loadForChange(ctx, a, "todo", "change");
        if (isResult(got)) return got;
        const title = optStr(a.title, "title", TITLE_MAX);
        if (isErr(title)) return fail(title.error);
        const steps = parseSteps(a.steps, false);
        if (isResult(steps)) return steps;
        if (title === undefined && steps === undefined && a.tags === undefined && a.folder_id === undefined) return fail("Nothing to change: give a title, steps, tags or folder_id.");
        if (typeof title === "string" && !title.trim()) return fail("title cannot be empty.");
        const where = await resolveWhere(ctx, a.folder_id, a.tags, false);
        if (isResult(where)) return where;
        const e = got.cur.entry;

        const changes: Record<string, unknown> = {};
        if (typeof title === "string") changes.title = cleanTitle(title);
        if (steps) {
          const old = (Array.isArray(e.steps) ? (e.steps as unknown[]) : []).filter(isObj).map((s) => ({ id: asStr(s.id), category: asStr(s.category) || "Steps", title: asStr(s.title), content: asStr(s.content), done: s.done === true }));
          const cats: string[] = Array.isArray(e.categories) ? e.categories.filter((c: unknown): c is string => typeof c === "string") : [];
          changes.steps = replaceSteps(old, cats.length ? cats : ["Steps"], steps, ctx.uuid);
        }
        if (steps !== undefined || where.tags !== undefined) changes.tags = ensureAi(where.tags ?? tagsOf(e));
        if (where.parentId !== undefined) changes.parentId = where.parentId;

        const done = await modify(ctx, got.id, got.expected, "update", changes);
        if (isResult(done)) return done;
        return ok(`Updated todo "${typeof changes.title === "string" ? changes.title : asStr(e.title)}" (id ${got.id}). Its new 'Updated' value is ${done.lastModified}. ${synced}` + tagNote(where, "entry"));
      }

      case "update_board": {
        const got = await loadForChange(ctx, a, "board", "change");
        if (isResult(got)) return got;
        const title = optStr(a.title, "title", TITLE_MAX);
        if (isErr(title)) return fail(title.error);
        const addNodes = parseNodes(a.add_nodes);
        if (isResult(addNodes)) return addNodes;
        const addLinks = parseLinks(a.add_links);
        if (isResult(addLinks)) return addLinks;
        const edits: BoardChange["edit_nodes"] = [];
        if (a.edit_nodes !== undefined) {
          if (!Array.isArray(a.edit_nodes)) return fail("edit_nodes must be a list.");
          for (const x of a.edit_nodes) {
            if (!isObj(x) || typeof x.id !== "string" || !x.id) return fail("Every edit needs the node's id.");
            if ((x.label !== undefined && typeof x.label !== "string") || (x.body !== undefined && x.body !== null && typeof x.body !== "string")) return fail("An edit's label and body must be text.");
            if ((typeof x.label === "string" && x.label.length > NODE_LABEL_MAX) || (typeof x.body === "string" && x.body.length > NODE_BODY_MAX)) return fail("A node's label or body is too long.");
            edits.push({ id: x.id, label: x.label as string | undefined, body: x.body as string | null | undefined });
          }
        }
        const removes: string[] = [];
        if (a.remove_nodes !== undefined) {
          if (!Array.isArray(a.remove_nodes) || a.remove_nodes.some((x) => typeof x !== "string")) return fail("remove_nodes must be a list of node ids.");
          removes.push(...(a.remove_nodes as string[]));
        }
        const boardChange = addNodes.length > 0 || addLinks.length > 0 || edits.length > 0 || removes.length > 0;
        if (title === undefined && !boardChange && a.tags === undefined && a.folder_id === undefined) return fail("Nothing to change: give a title, node changes, tags or folder_id.");
        if (typeof title === "string" && !title.trim()) return fail("title cannot be empty.");
        const where = await resolveWhere(ctx, a.folder_id, a.tags, false);
        if (isResult(where)) return where;
        const e = got.cur.entry;

        const changes: Record<string, unknown> = {};
        if (typeof title === "string") changes.title = cleanTitle(title);
        if (boardChange) {
          const next = changeBoard({ nodes: Array.isArray(e.nodes) ? e.nodes : [], edges: Array.isArray(e.edges) ? e.edges : [] }, { add_nodes: addNodes, add_links: addLinks, edit_nodes: edits, remove_nodes: removes }, ctx.uuid);
          if ("error" in next) return fail(next.error);
          changes.nodes = next.nodes;
          changes.edges = next.edges;
        }
        if (boardChange || where.tags !== undefined) changes.tags = ensureAi(where.tags ?? tagsOf(e));
        if (where.parentId !== undefined) changes.parentId = where.parentId;

        const done = await modify(ctx, got.id, got.expected, "update", changes);
        if (isResult(done)) return done;
        return ok(`Updated board "${typeof changes.title === "string" ? changes.title : asStr(e.title)}" (id ${got.id}). Its new 'Updated' value is ${done.lastModified}. ${synced}` + tagNote(where, "entry"));
      }

      case "create_folder": {
        const raw = optStr(a.name, "name", 200);
        if (isErr(raw)) return fail(raw.error);
        const name = typeof raw === "string" ? raw.replace(/\s+/g, " ").trim() : "";
        if (!name) return fail("name is required: the folder's name.");
        if (name.length > FOLDER_NAME_MAX) return fail(`The folder's name is at most ${FOLDER_NAME_MAX} characters.`);
        const where = await resolveWhere(ctx, a.folder_id, a.tags, true, "folder");
        if (isResult(where)) return where;
        const id = ctx.uuid();
        const entry = buildFolder({ id, nowIso: new Date(ctx.now()).toISOString(), title: name, tags: where.tags ?? [], parentId: where.parentId ?? null });
        const r = await call(ctx, "midnote_mcp_folder_create", { p_entry: entry });
        if (r?.ok !== true) return fail(folderRefusal(r, "create"));
        return ok(`Created folder "${entry.title}" (id ${id}). ${synced}` + tagNote(where, "folder"));
      }

      case "update_folder": {
        const got = await loadForChange(ctx, a, "folder", "change");
        if (isResult(got)) return got;
        const raw = optStr(a.name, "name", 200);
        if (isErr(raw)) return fail(raw.error);
        if (raw === undefined && a.tags === undefined && a.folder_id === undefined) return fail("Nothing to change: give a name, tags or folder_id.");
        const changes: Record<string, unknown> = {};
        if (typeof raw === "string") {
          const name = raw.replace(/\s+/g, " ").trim();
          if (!name) return fail("name cannot be empty.");
          if (name.length > FOLDER_NAME_MAX) return fail(`The folder's name is at most ${FOLDER_NAME_MAX} characters.`);
          changes.title = name;
        }
        const where = await resolveWhere(ctx, a.folder_id, a.tags, false, "folder");
        if (isResult(where)) return where;
        if (where.tags !== undefined) changes.tags = where.tags;
        if (where.parentId !== undefined) changes.parentId = where.parentId;
        const done = await folderModify(ctx, got.id, got.expected, "update", changes, null);
        if (isResult(done)) return done;
        return ok(`Updated folder "${typeof changes.title === "string" ? changes.title : asStr(got.cur.entry?.title) || "Untitled"}" (id ${got.id}). Its new 'Updated' value is ${done.lastModified}. ${synced}` + tagNote(where, "folder"));
      }

      case "delete_entry":
      case "restore_entry": {
        const mode = name === "delete_entry" ? "trash" : "restore";
        const got = await loadForChange(ctx, a, "any", mode);
        if (isResult(got)) return got;
        const e = got.cur.entry;
        if (String(got.cur.type) === "folder") {
          const contents = a.contents === undefined || a.contents === null ? "lift" : a.contents;
          if (mode === "trash" && contents !== "lift" && contents !== "all") return fail("contents must be 'lift' or 'all'.");
          const done = await folderModify(ctx, got.id, got.expected, mode, {}, mode === "trash" ? (contents as "lift" | "all") : null);
          if (isResult(done)) return done;
          const title = asStr(e.title) || "Untitled";
          if (mode === "restore") return ok(`Took folder "${title}" (id ${got.id}) out of the Trash. What was trashed with it stays in the Trash until it is brought back too. Its new 'Updated' value is ${done.lastModified}. ${synced}`);
          return ok(
            contents === "lift"
              ? `Moved folder "${title}" (id ${got.id}) to the Trash. What was directly inside it (${Math.max(0, done.affected - 1)} entries) moved up one level and was not trashed. Nothing is gone for good: restore_entry or the app's Trash brings the folder back. ${synced}`
              : `Moved folder "${title}" (id ${got.id}) and everything inside it (${done.affected} entries in all) to the Trash. Nothing is gone for good: restore_entry or the app's Trash brings them back one by one. ${synced}`,
          );
        }
        const done = await modify(ctx, got.id, got.expected, mode, {});
        if (isResult(done)) return done;
        return ok(
          mode === "trash"
            ? `Moved ${KINDS[String(got.cur.type)]} "${asStr(e.title) || "Untitled"}" (id ${got.id}) to the Trash. Nothing is gone for good: restore_entry or the app's Trash brings it back. ${synced}`
            : `Took ${KINDS[String(got.cur.type)]} "${asStr(e.title) || "Untitled"}" (id ${got.id}) out of the Trash. Its new 'Updated' value is ${done.lastModified}. ${synced}`,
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
