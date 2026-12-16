// What Claude is shown: entries as readable text. Plain strings, no formatting tricks, and never more than MAX_OUT characters.
import { cleanText, htmlToText } from "./html";

export const MAX_OUT = 60_000;

type Json = Record<string, any>;

const TYPE_NAMES: Record<string, string> = { regular: "note", todo: "todo", board: "board", folder: "folder" };
export const typeName = (t: string) => TYPE_NAMES[t] ?? t;
/** the tool-side names (note) -> the stored ones (regular) */
export const storedType = (t: string) => (t === "note" ? "regular" : t);

function clip(text: string): string {
  return text.length <= MAX_OUT ? text : `${text.slice(0, MAX_OUT)}\n\n[... cut here: ${text.length - MAX_OUT} more characters not shown]`;
}

const arr = (v: unknown): Json[] => (Array.isArray(v) ? (v.filter((x) => x && typeof x === "object") as Json[]) : []);
const str = (v: unknown): string => (typeof v === "string" ? v : "");

/** One entry (the midnote_mcp_get result) as text. */
export function formatEntry(r: Json): string {
  const e: Json = r.entry ?? {};
  const type = str(r.type);
  const tags = Array.isArray(e.tags) ? (e.tags as unknown[]).filter((t) => typeof t === "string").join(", ") : "";
  const status: string[] = [];
  if (e.isPinned === true) status.push("pinned");
  if (e.struck === true) status.push("struck through");
  if (str(e.deletedAt)) status.push("in the trash");
  const locked = e.encrypted === true;
  if (locked) status.push("locked");

  const head = [
    `Title: ${str(e.title) || "Untitled"}`,
    `Type: ${typeName(type)}`,
    `ID: ${str(r.id)}`,
    `Folder: ${str(r.folderTitle) ? `${str(r.folderTitle)} (${str(e.parentId)})` : e.parentId ? `(${str(e.parentId)})` : "none (top level)"}`,
    `Tags: ${tags || "none"}`,
    `Updated: ${str(r.lastModified)}`,
  ];
  if (status.length) head.push(`Status: ${status.join(", ")}`);
  const lines: string[] = [head.join("\n"), "---"];

  if (locked) {
    lines.push("This entry is locked: its content is encrypted on the phone and is not available here.");
    return lines.join("\n");
  }

  if (type === "regular") {
    lines.push(htmlToText(str(e.content)) || "(empty)");
    const pages = arr(e.pages);
    pages.forEach((p, i) => {
      lines.push("", `--- ${str(p.name) || `Page ${i + 2}`} ---`, htmlToText(str(p.content)) || "(empty)");
    });
    if (pages.length && str(e.page1Name)) lines.splice(2, 0, `(first page: ${str(e.page1Name)})`);
  } else if (type === "todo") {
    const steps = arr(e.steps);
    const order: string[] = Array.isArray(e.categories) ? (e.categories as unknown[]).filter((c): c is string => typeof c === "string") : [];
    for (const s of steps) if (!order.includes(str(s.category))) order.push(str(s.category));
    if (steps.length === 0) lines.push("(no steps)");
    for (const cat of order) {
      const inCat = steps.filter((s) => str(s.category) === cat);
      if (!inCat.length && order.length > 1) continue;
      lines.push(`## ${cat || "Steps"}`);
      for (const s of inCat) {
        const detail = str(s.content).trim();
        lines.push(`- [${s.done === true ? "x" : " "}] ${str(s.title) || "(untitled step)"}${detail ? ` — ${detail.replace(/\s*\n\s*/g, " ")}` : ""}`);
      }
    }
    const notes = arr(e.annotations);
    if (notes.length) {
      lines.push("", "## Notes");
      for (const n of notes) lines.push(`- ${str(n.title) || "Note"}${str(n.content).trim() ? `: ${str(n.content).trim().replace(/\s*\n\s*/g, " ")}` : ""}`);
    }
  } else if (type === "board") {
    const nodes = arr(e.nodes);
    const name = new Map(nodes.map((n) => [str(n.id), str(n.label) || "Untitled"]));
    if (!nodes.length) lines.push("(empty board)");
    else lines.push("## Nodes");
    for (const n of nodes) lines.push(`- ${str(n.label) || "Untitled"} (node id ${str(n.id)})${str(n.body) ? `: ${str(n.body)}` : ""}`);
    const edges = arr(e.edges);
    if (edges.length) {
      lines.push("", "## Connections");
      for (const x of edges) lines.push(`- ${name.get(str(x.source)) ?? "?"} ${x.directed === true ? "→" : "—"} ${name.get(str(x.target)) ?? "?"}${str(x.label) ? ` (${str(x.label)})` : ""}`);
    }
  } else if (type === "folder") {
    lines.push("(a folder: use list_entries with this folder_id to see what is inside)");
  }

  const comments = arr(e.comments);
  if (comments.length) {
    lines.push("", "## Comments");
    for (const c of comments) lines.push(`- ${str(c.createdAt)}: ${str(c.text)}`);
  }
  return clip(cleanText(lines.join("\n")));
}

/** A page of the midnote_mcp_list result as text. */
export function formatList(r: Json): string {
  const items = arr(r.items);
  const total = Number(r.total ?? items.length);
  const offset = Number(r.offset ?? 0);
  if (!items.length) return total === 0 ? "Nothing matches." : `No more results (there are ${total} in all).`;
  const out = [`${offset + 1}–${offset + items.length} of ${total}:`];
  for (const it of items) {
    const tags = Array.isArray(it.tags) && it.tags.length ? ` [${(it.tags as string[]).join(", ")}]` : "";
    const flags = `${it.locked === true ? " 🔒locked" : ""}${it.isPinned === true ? " 📌" : ""}`;
    out.push(`- ${typeName(str(it.type))} "${str(it.title) || "Untitled"}"${flags}${tags} — id ${str(it.id)}${it.parentId ? `, folder ${str(it.parentId)}` : ""}, updated ${str(it.lastModified)}`);
    if (str(it.snippet)) out.push(`    ${str(it.snippet)}`);
  }
  if (offset + items.length < total) out.push(`(more: call again with offset ${offset + items.length})`);
  return clip(out.join("\n"));
}

/** The midnote_mcp_overview result as text. */
export function formatOverview(r: Json): string {
  const c: Json = r.counts ?? {};
  const n = (k: string) => Number(c[k] ?? 0);
  const lines = [
    `Notes: ${n("regular")}, todos: ${n("todo")}, boards: ${n("board")}, folders: ${n("folder")}. In the trash: ${Number(r.trashed ?? 0)}. Locked (content hidden): ${Number(r.locked ?? 0)}.`,
    "This is the cloud copy: what the phone has synced.",
  ];
  const folders = arr(r.folders);
  lines.push("", folders.length ? "Folders (id — title):" : "No folders.");
  for (const f of folders) lines.push(`- ${str(f.id)} — ${str(f.title) || "Untitled"}${f.parentId ? ` (inside ${str(f.parentId)})` : ""}`);
  const tags = arr(r.tags);
  lines.push("", tags.length ? "Tags in use (name × entries):" : "No tags in use.");
  for (const t of tags) lines.push(`- ${str(t.name)} × ${Number(t.count ?? 0)}`);
  return clip(lines.join("\n"));
}
