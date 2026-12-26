// The entries the connector creates and changes, in exactly the shape the app makes them (src/lib/storage.ts: createNote / createTodo /
// createBoard). The types come straight from the app, so if the app's Note, Todo or Board changes, this file stops compiling instead of
// quietly writing rows the phone would reject. (Type imports are erased in the build. The one value import is the app's own board layout:
// plain TypeScript with no dependencies, bundled into the Worker so a board made here is laid out exactly like one the app's AI makes.)
import type { Board, BoardEdge, BoardNode, Folder, Note, Todo, ThemeRef } from "../../../src/lib/types/entry";
import { LAYOUT, layoutBoard } from "../../../src/lib/utils/aiBoardLayout";
import { textToHtml } from "./html";

const NO_THEME: ThemeRef = { kind: "preset", name: "none", customThemeId: null };

/** The tag every entry made through the connector carries, so it is easy to tell what Claude made. A built-in tag: never counted against the plan. */
export const MADE_BY_AI_TAG = "AI Generated";

export const TITLE_MAX = 200;
/** A folder's name: the same limit as the app (src/lib/stores/folders.svelte.ts FOLDER_NAME_MAX). */
export const FOLDER_NAME_MAX = 80;
export const NOTE_TEXT_MAX = 100_000;
export const STEPS_MAX = 200;
const STEP_TITLE_MAX = 300;
const STEP_DETAILS_MAX = 5_000;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
export const cleanTitle = (s: string) => clip(s.replace(/\s+/g, " ").trim(), TITLE_MAX);

export function buildNote(a: { id: string; nowIso: string; title: string; text: string; tags: string[]; parentId: string | null }): Note {
  return {
    id: a.id,
    type: "regular",
    title: cleanTitle(a.title) || "Untitled",
    content: textToHtml(clip(a.text, NOTE_TEXT_MAX)) || "<div><br></div>",
    pages: [],
    page1Name: null,
    tags: [...a.tags, MADE_BY_AI_TAG],
    lastModified: a.nowIso,
    isBookmarked: false,
    encrypted: false,
    struck: false,
    isPinned: false,
    headerTheme: { ...NO_THEME },
    bodyTheme: { ...NO_THEME },
    icon: null,
    lockKeyMode: null,
    lockedPayload: null,
    lockedKeyFile: null,
    deletedAt: null,
    reminderAt: null,
    reminderRepeat: null,
    parentId: a.parentId,
    comments: [],
  };
}

/** A folder in exactly the shape the app makes one (src/lib/storage.ts createFolder). It carries no "AI Generated" tag: a folder's tags apply to everything inside it. */
export function buildFolder(a: { id: string; nowIso: string; title: string; tags: string[]; parentId: string | null }): Folder {
  return {
    id: a.id,
    type: "folder",
    title: clip(a.title.replace(/\s+/g, " ").trim(), FOLDER_NAME_MAX),
    tags: [...a.tags],
    lastModified: a.nowIso,
    isBookmarked: false,
    encrypted: false,
    struck: false,
    isPinned: false,
    headerTheme: { ...NO_THEME },
    bodyTheme: { ...NO_THEME },
    icon: null,
    lockKeyMode: null,
    lockedPayload: null,
    lockedKeyFile: null,
    deletedAt: null,
    reminderAt: null,
    reminderRepeat: null,
    parentId: a.parentId,
    comments: [],
  };
}

export interface StepInput {
  title: string;
  details?: string;
  done?: boolean;
}

export function buildTodo(a: { id: string; nowIso: string; title: string; steps: StepInput[]; newId: () => string; tags: string[]; parentId: string | null }): Todo {
  return {
    id: a.id,
    type: "todo",
    title: cleanTitle(a.title) || "Untitled",
    tags: [...a.tags, MADE_BY_AI_TAG],
    lastModified: a.nowIso,
    isBookmarked: false,
    encrypted: false,
    struck: false,
    isPinned: false,
    headerTheme: { ...NO_THEME },
    bodyTheme: { ...NO_THEME },
    icon: null,
    lockKeyMode: null,
    lockedPayload: null,
    lockedKeyFile: null,
    deletedAt: null,
    reminderAt: null,
    reminderRepeat: null,
    parentId: a.parentId,
    comments: [],
    categories: ["Steps"],
    steps: a.steps.slice(0, STEPS_MAX).map((s) => ({
      id: a.newId(),
      category: "Steps",
      title: clip(s.title.replace(/\s+/g, " ").trim(), STEP_TITLE_MAX),
      content: clip((s.details ?? "").trim(), STEP_DETAILS_MAX),
      done: s.done === true,
    })),
    annotations: [],
  };
}

// ------------------------------------------------------------------------------------------------ the person's rules: versioned note names

/** "Plan v3" -> { base: "Plan", n: 3 }. A title with no trailing " vN" has n = null (it counts as version 1 when it is next changed). */
export function splitVersion(title: string): { base: string; n: number | null } {
  const t = title.replace(/\s+/g, " ").trim();
  const m = /^(.*?)\s+v(\d{1,6})$/i.exec(t);
  return m && m[1] ? { base: m[1], n: Number(m[2]) } : { base: t, n: null };
}

/** "Plan" + 2 -> "Plan v2". The base is clipped first so the version is never the part that gets cut off. */
export function withVersion(base: string, n: number): string {
  const suffix = ` v${n}`;
  return `${clip(base, TITLE_MAX - suffix.length).trim()}${suffix}`;
}

// ------------------------------------------------------------------------------------------------ boards

export const NODES_MAX = 150;
export const EDGES_MAX = 300;
export const NODE_LABEL_MAX = 200;
export const NODE_BODY_MAX = 5_000;
export const EDGE_LABEL_MAX = 100;

export interface NodeInput {
  key: string;
  label: string;
  body?: string;
}
export interface LinkInput {
  from: string;
  to: string;
  label?: string;
  directed?: boolean;
}

/** Where new nodes go: laid out like the app's AI boards, and (when the board already has nodes) below the lowest of them so nothing overlaps what the person arranged. */
function spots(keys: string[], links: { from: string; to: string }[], existing: readonly { y: number }[]): Map<string, { x: number; y: number }> {
  const placed = layoutBoard(keys, links);
  if (!existing.length) return placed;
  const shift = Math.max(...existing.map((n) => n.y)) + Math.round(LAYOUT.rowGap * 1.5) - LAYOUT.margin;
  const out = new Map<string, { x: number; y: number }>();
  for (const [k, v] of placed) out.set(k, { x: v.x, y: v.y + shift });
  return out;
}

/** New nodes and the arrows between them, as board nodes/edges. `resolve` turns a link end (a new node's key, or an existing node id) into a node id. */
function makeParts(nodes: NodeInput[], links: LinkInput[], existing: readonly BoardNode[], resolve: (end: string, fresh: Map<string, string>) => string | null, newId: () => string): { nodes: BoardNode[]; edges: BoardEdge[] } | { error: string } {
  const keys = nodes.map((n) => n.key);
  if (new Set(keys).size !== keys.length || keys.some((k) => !k)) return { error: "Every new node needs its own key (a short unique name used only to draw the links)." };
  const fresh = new Map<string, string>();
  const placed = spots(keys, links.filter((l) => keys.includes(l.from) && keys.includes(l.to)), existing);
  const outNodes: BoardNode[] = nodes.map((n) => {
    const id = newId();
    fresh.set(n.key, id);
    const at = placed.get(n.key) ?? { x: LAYOUT.margin, y: LAYOUT.margin };
    return { id, kind: "text", x: at.x, y: at.y, label: clip(n.label.replace(/\s+/g, " ").trim(), NODE_LABEL_MAX) || "Untitled", body: n.body && n.body.trim() ? clip(n.body.trim(), NODE_BODY_MAX) : null, customIconId: null };
  });
  const edges: BoardEdge[] = [];
  for (const l of links) {
    const source = resolve(l.from, fresh);
    const target = resolve(l.to, fresh);
    if (!source || !target) return { error: `A link points at "${!source ? l.from : l.to}", which is not a node key from this call${existing.length ? " or an existing node id" : ""}.` };
    edges.push({ id: newId(), source, target, label: l.label && l.label.trim() ? clip(l.label.trim(), EDGE_LABEL_MAX) : null, directed: l.directed !== false });
  }
  return { nodes: outNodes, edges };
}

export function buildBoard(a: { id: string; nowIso: string; title: string; nodes: NodeInput[]; links: LinkInput[]; newId: () => string; tags: string[]; parentId: string | null }): Board | { error: string } {
  if (a.nodes.length > NODES_MAX || a.links.length > EDGES_MAX) return { error: `Too big: a board holds at most ${NODES_MAX} nodes and ${EDGES_MAX} links.` };
  const parts = makeParts(a.nodes, a.links, [], (end, fresh) => fresh.get(end) ?? null, a.newId);
  if ("error" in parts) return parts;
  return {
    id: a.id,
    type: "board",
    title: cleanTitle(a.title) || "Untitled",
    tags: [...a.tags, MADE_BY_AI_TAG],
    lastModified: a.nowIso,
    isBookmarked: false,
    encrypted: false,
    struck: false,
    isPinned: false,
    headerTheme: { ...NO_THEME },
    bodyTheme: { ...NO_THEME },
    icon: null,
    lockKeyMode: null,
    lockedPayload: null,
    lockedKeyFile: null,
    deletedAt: null,
    reminderAt: null,
    reminderRepeat: null,
    parentId: a.parentId,
    comments: [],
    nodes: parts.nodes,
    edges: parts.edges,
    viewport: null,
  };
}

export interface BoardChange {
  add_nodes: NodeInput[];
  add_links: LinkInput[];
  edit_nodes: { id: string; label?: string; body?: string | null }[];
  remove_nodes: string[];
}

/** What a board becomes after the changes. Existing nodes keep their ids and where the person put them; new ones go below. */
export function changeBoard(cur: { nodes: BoardNode[]; edges: BoardEdge[] }, c: BoardChange, newId: () => string): { nodes: BoardNode[]; edges: BoardEdge[] } | { error: string } {
  const have = new Set(cur.nodes.map((n) => n.id));
  for (const id of [...c.remove_nodes, ...c.edit_nodes.map((e) => e.id)]) if (!have.has(id)) return { error: `There is no node with id ${id} on this board. Use get_entry to see the node ids.` };
  const gone = new Set(c.remove_nodes);
  const edits = new Map(c.edit_nodes.map((e) => [e.id, e]));
  const kept: BoardNode[] = cur.nodes
    .filter((n) => !gone.has(n.id))
    .map((n) => {
      const e = edits.get(n.id);
      if (!e) return n;
      return {
        ...n,
        label: e.label !== undefined ? clip(e.label.replace(/\s+/g, " ").trim(), NODE_LABEL_MAX) || n.label : n.label,
        body: e.body === undefined ? n.body : e.body && e.body.trim() ? clip(e.body.trim(), NODE_BODY_MAX) : null,
      };
    });
  const keptEdges = cur.edges.filter((x) => !gone.has(x.source) && !gone.has(x.target));
  const stay = new Set(kept.map((n) => n.id));
  const parts = makeParts(c.add_nodes, c.add_links, kept, (end, fresh) => fresh.get(end) ?? (stay.has(end) ? end : null), newId);
  if ("error" in parts) return parts;
  const nodes = [...kept, ...parts.nodes];
  const edges = [...keptEdges, ...parts.edges];
  if (nodes.length > NODES_MAX || edges.length > EDGES_MAX) return { error: `Too big: a board holds at most ${NODES_MAX} nodes and ${EDGES_MAX} links.` };
  return { nodes, edges };
}

// ------------------------------------------------------------------------------------------------ changing a todo

/**
 * The steps a todo becomes when the whole list is replaced. A step whose title already exists keeps its id, its category and (when no new
 * details are given) its details, so the phone sees the same step rather than a new one. Other steps are new, in the todo's first category.
 */
export function replaceSteps(existing: { id: string; category: string; title: string; content: string; done: boolean }[], categories: string[], input: StepInput[], newId: () => string) {
  const pool = [...existing];
  const home = categories[0] ?? "Steps";
  return input.slice(0, STEPS_MAX).map((s) => {
    const title = clip(s.title.replace(/\s+/g, " ").trim(), STEP_TITLE_MAX);
    const at = pool.findIndex((x) => x.title === title);
    const old = at >= 0 ? pool.splice(at, 1)[0] : null;
    return {
      id: old ? old.id : newId(),
      category: old ? old.category : home,
      title,
      content: s.details !== undefined ? clip(s.details.trim(), STEP_DETAILS_MAX) : old ? old.content : "",
      done: s.done !== undefined ? s.done === true : old ? old.done : false,
    };
  });
}

/** The note's new text as the app stores it. */
export const noteHtml = (text: string): string => textToHtml(clip(text, NOTE_TEXT_MAX)) || "<div><br></div>";
