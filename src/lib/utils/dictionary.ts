// The offline dictionary behind "Dictionary" in the note Actions sheet: meanings, synonyms and antonyms for an English word, read from
// the files in static/dictionary/ (Princeton WordNet 3.0, made by scripts/build-dictionary.py; keep the two in step).
//
// The data is in small pieces so a lookup reads only what it needs, never the whole thing:
//   idx-<letter>.json  the words that start with that letter -> the numbers of their meanings (idx-_.json: digits and symbols)
//   m-<n>.json         1024 meanings each: [pos, [lemmas], definition, [[lemma, antonym], ...]?]
//   exc.json           irregular forms -> base word ("ran" -> "run")
//   meta.json          {v, shard, meanings, source}
// Pieces already read are kept, so the second word costs nothing. Nothing here touches the network: the pieces are part of the app.
//
// A word that is not an entry ("ran", "cities", "happier") is tried as the base words it could come from, the way WordNet's own morphy
// does: irregular forms from exc.json first, then the plain endings. A word that is nowhere gets a few close spellings instead.

export type Pos = "n" | "v" | "a" | "r";

export interface Sense {
  definition: string;
  /** The other words of this meaning. */
  synonyms: string[];
  /** Opposites WordNet records for this word in this meaning (often none). */
  antonyms: string[];
}

export interface PosGroup {
  pos: Pos;
  label: string;
  senses: Sense[];
}

export interface DictEntry {
  /** What was asked for, tidied. */
  query: string;
  /** The word the entry is under: the same as the query, or its base word ("run" for "ran"). */
  word: string;
  groups: PosGroup[];
  /** Base words this word is also a form of, when it is an entry itself ("run" for "running", "leave" for "left"). */
  also: string[];
}

export type LookupResult =
  | { kind: "empty" }
  | { kind: "found"; entry: DictEntry }
  | { kind: "none"; query: string; suggestions: string[] };

/** Reads one JSON file of the dictionary by name ("idx-a.json"); rejects when it can't. */
export type LoadJson = (file: string) => Promise<unknown>;

export const POS_ORDER: readonly Pos[] = ["n", "v", "a", "r"];
export const POS_LABEL: Readonly<Record<Pos, string>> = { n: "noun", v: "verb", a: "adjective", r: "adverb" };

const MAX_QUERY = 60;
const MAX_SUGGESTIONS = 6;

/** The words a lookup is typed as: lowercase, one space between words, no quotes or punctuation round it. "" when nothing is left. */
export function normalizeQuery(raw: string): string {
  let q = String(raw ?? "")
    .normalize("NFKC")
    .replace(/[\u2018\u2019\u02bc]/g, "'")
    .replace(/[\u2010-\u2015]/g, "-")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();
  // punctuation round the edges is not part of the word: "(word)," "'word'" "word."  (letters and digits are kept; the one dot that
  // stays is the last dot of an abbreviation like "a.m.")
  const hadDot = /\.$/.test(q);
  q = q.replace(/^[^\p{L}\p{N}]+/u, "").replace(/[^\p{L}\p{N}]+$/u, "");
  if (hadDot && /\p{L}\.\p{L}$/u.test(q)) q += ".";
  return q.slice(0, MAX_QUERY).trim();
}

/** The file of words a word is in: its first letter a-z, or "_" for anything else. */
export function shardKey(word: string): string {
  const c = word.charAt(0);
  return c >= "a" && c <= "z" ? c : "_";
}

// WordNet's detachment rules: [ending to cut, what to put instead]. Applied to the end of the whole query ("ice creams" -> "ice cream").
const RULES: readonly (readonly [string, string])[] = [
  ["ies", "y"], ["ves", "f"], ["ves", "fe"], ["ses", "s"], ["xes", "x"], ["zes", "z"], ["ches", "ch"], ["shes", "sh"], ["men", "man"],
  ["es", "e"], ["es", ""], ["s", ""],
  ["ied", "y"], ["ed", "e"], ["ed", ""], ["ing", "e"], ["ing", ""],
  ["ier", "y"], ["iest", "y"], ["er", "e"], ["er", ""], ["est", "e"], ["est", ""],
  ["ily", "y"], ["ly", ""],
];

/** Words the query could be a form of, most likely first (irregular forms from the list, then the endings). The query itself is not in it. */
export function baseCandidates(query: string, exc: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  const add = (w: string) => {
    if (w.length >= 2 && w !== query && !out.includes(w)) out.push(w);
  };
  const base = Object.prototype.hasOwnProperty.call(exc, query) ? exc[query] : undefined;
  if (base) add(base);
  // an irregular last word: "ice mice" is not a thing, but "wolf men"/"passers-by" are: the last word alone can be irregular
  const sp = query.lastIndexOf(" ");
  if (sp > 0) {
    const last = query.slice(sp + 1);
    const b = Object.prototype.hasOwnProperty.call(exc, last) ? exc[last] : undefined;
    if (b) add(query.slice(0, sp + 1) + b);
  }
  for (const [cut, put] of RULES) {
    if (query.length > cut.length + 1 && query.endsWith(cut)) {
      const stem = query.slice(0, query.length - cut.length) + put;
      add(stem);
      // "running" -> "runn" -> "run", "stopped" -> "stopp" -> "stop"
      if (put === "" && /([^aeiou\s])\1$/.test(stem)) add(stem.slice(0, -1));
    }
  }
  return out;
}

/** Base words a word that is an entry itself is also a form of: the irregular forms, and endings after a doubled letter ("running" -> "run"). */
export function inflectedBases(query: string, exc: Readonly<Record<string, string>>): string[] {
  const out: string[] = [];
  const add = (w: string) => {
    if (w.length >= 3 && w !== query && !out.includes(w)) out.push(w);
  };
  const base = Object.prototype.hasOwnProperty.call(exc, query) ? exc[query] : undefined;
  if (base) add(base);
  for (const cut of ["ing", "ed", "er", "est"]) {
    if (query.length > cut.length + 2 && query.endsWith(cut)) {
      const stem = query.slice(0, query.length - cut.length);
      if (/([^aeiou\s])\1$/.test(stem)) add(stem.slice(0, -1));
    }
  }
  return out;
}

/** Edit distance between two short words (a swap of two neighbouring letters is one edit), or more than `max` when it is further than that. */
export function editDistance(a: string, b: string, max: number): number {
  if (Math.abs(a.length - b.length) > max) return max + 1;
  let prev2: number[] = [];
  let prev = Array.from({ length: b.length + 1 }, (_, j) => j);
  for (let i = 1; i <= a.length; i++) {
    const cur = [i];
    let best = i;
    for (let j = 1; j <= b.length; j++) {
      let v = Math.min(prev[j] + 1, cur[j - 1] + 1, prev[j - 1] + (a.charAt(i - 1) === b.charAt(j - 1) ? 0 : 1));
      if (i > 1 && j > 1 && a.charAt(i - 1) === b.charAt(j - 2) && a.charAt(i - 2) === b.charAt(j - 1)) v = Math.min(v, prev2[j - 2] + 1);
      cur.push(v);
      if (v < best) best = v;
    }
    if (best > max) return max + 1;
    prev2 = prev;
    prev = cur;
  }
  return prev[b.length];
}

/** Close spellings of a word that is not in the dictionary: words of the list within two edits (one for short words), nearest first. */
export function similarWords(word: string, words: readonly string[]): string[] {
  if (word.length < 3) return [];
  const max = word.length <= 4 ? 1 : 2;
  const found: { w: string; d: number }[] = [];
  for (const w of words) {
    if (w === word || Math.abs(w.length - word.length) > max) continue;
    const d = editDistance(word, w, max);
    if (d <= max) found.push({ w, d });
  }
  found.sort((x, y) => x.d - y.d || Math.abs(x.w.length - word.length) - Math.abs(y.w.length - word.length) || (x.w < y.w ? -1 : x.w > y.w ? 1 : 0));
  return found.slice(0, MAX_SUGGESTIONS).map((f) => f.w);
}

type Row = [string, string[], string, [string, string][]?];

const isStringArray = (v: unknown): v is string[] => Array.isArray(v) && v.every((x) => typeof x === "string");

/** A row of an m-<n>.json file as a meaning, or null when it is not one (a damaged file must not break the sheet). */
function readRow(raw: unknown): Row | null {
  if (!Array.isArray(raw) || raw.length < 3) return null;
  const [pos, lemmas, def, ants] = raw as unknown[];
  if (typeof pos !== "string" || !POS_ORDER.includes(pos as Pos) || !isStringArray(lemmas) || typeof def !== "string") return null;
  const pairs: [string, string][] = [];
  if (Array.isArray(ants)) for (const p of ants) if (isStringArray(p) && p.length === 2) pairs.push([p[0], p[1]]);
  return [pos, lemmas, def, pairs];
}

export class Dictionary {
  private cache = new Map<string, Promise<unknown>>();
  private shardSize = 1024;
  private metaRead: Promise<void> | null = null;

  constructor(private load: LoadJson) {}

  private file(name: string): Promise<unknown> {
    let p = this.cache.get(name);
    if (!p) {
      p = this.load(name);
      this.cache.set(name, p);
      // a file that failed to load is tried again next time
      p.catch(() => this.cache.delete(name));
    }
    return p;
  }

  private async readMeta(): Promise<void> {
    if (!this.metaRead) {
      this.metaRead = this.file("meta.json").then((m) => {
        const s = (m as { shard?: unknown } | null)?.shard;
        if (typeof s === "number" && s >= 1 && Number.isInteger(s)) this.shardSize = s;
      });
      this.metaRead.catch(() => (this.metaRead = null));
    }
    return this.metaRead;
  }

  private async wordsOf(word: string): Promise<Record<string, number[]>> {
    const data = await this.file(`idx-${shardKey(word)}.json`);
    return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, number[]>) : {};
  }

  /** The meaning numbers of a word that IS an entry, or null (an inherited name like "constructor" is not an entry). */
  private async idsOf(word: string): Promise<number[] | null> {
    const words = await this.wordsOf(word);
    if (!Object.prototype.hasOwnProperty.call(words, word)) return null;
    const ids = words[word];
    return Array.isArray(ids) && ids.length > 0 ? ids : null;
  }

  private async exceptions(): Promise<Record<string, string>> {
    try {
      const data = await this.file("exc.json");
      return data && typeof data === "object" && !Array.isArray(data) ? (data as Record<string, string>) : {};
    } catch {
      return {}; // without the irregular forms a lookup still works for everything else
    }
  }

  private async entryFor(query: string, word: string, ids: number[]): Promise<DictEntry | null> {
    await this.readMeta();
    const size = this.shardSize;
    const wanted = [...new Set(ids.filter((n) => Number.isInteger(n) && n >= 0).map((n) => Math.floor(n / size)))];
    const shards = new Map<number, unknown>();
    await Promise.all(wanted.map(async (s) => shards.set(s, await this.file(`m-${s}.json`))));
    const groups = new Map<Pos, Sense[]>();
    for (const id of ids) {
      const shard = shards.get(Math.floor(id / size));
      const row = Array.isArray(shard) ? readRow(shard[id % size]) : null;
      if (!row) continue;
      const pos = row[0] as Pos;
      const synonyms: string[] = [];
      for (const l of row[1]) if (l.toLowerCase() !== word && !synonyms.includes(l)) synonyms.push(l);
      const antonyms: string[] = [];
      for (const [a, b] of row[3] ?? []) if (a.toLowerCase() === word && !antonyms.includes(b)) antonyms.push(b);
      const list = groups.get(pos) ?? [];
      list.push({ definition: row[2], synonyms, antonyms });
      groups.set(pos, list);
    }
    const out: PosGroup[] = POS_ORDER.filter((p) => groups.has(p)).map((p) => ({ pos: p, label: POS_LABEL[p], senses: groups.get(p) ?? [] }));
    return out.length > 0 ? { query, word, groups: out, also: [] } : null;
  }

  async lookup(raw: string): Promise<LookupResult> {
    const query = normalizeQuery(raw);
    if (query === "") return { kind: "empty" };
    const exc = await this.exceptions();
    const own = await this.idsOf(query);
    if (own) {
      const entry = await this.entryFor(query, query, own);
      if (entry) {
        // "running" is a word of its own (a noun), but its verb is "run": say so
        for (const b of inflectedBases(query, exc)) if (entry.also.length < 3 && (await this.idsOf(b))) entry.also.push(b);
        return { kind: "found", entry };
      }
    }
    for (const cand of baseCandidates(query, exc)) {
      const ids = await this.idsOf(cand);
      if (ids) {
        const entry = await this.entryFor(query, cand, ids);
        if (entry) return { kind: "found", entry };
      }
    }
    const same = Object.keys(await this.wordsOf(query));
    return { kind: "none", query, suggestions: similarWords(query, same) };
  }
}

/** What to look up for the text selected in the editor: a short selection as it is (a word or a phrase of up to three), a longer one by its first word. "" for none. */
export function queryFromSelection(selected: string): string {
  const t = String(selected ?? "").replace(/\s+/g, " ").trim();
  if (t === "") return "";
  const words = t.split(" ");
  if (words.length <= 3 && t.length <= 40) return normalizeQuery(t);
  return normalizeQuery(words.find((w) => /\p{L}/u.test(w)) ?? "");
}

/** The reader the app uses: the files are part of the app (static/dictionary/), so this is a fetch of a local file. */
export function appLoader(): LoadJson {
  return async (file: string) => {
    const seam = (globalThis as { __midnoteDictionary?: { load: LoadJson } }).__midnoteDictionary;
    if (seam) return seam.load(file);
    const res = await fetch(`/dictionary/${file}`);
    if (!res.ok) throw new Error(`dictionary file ${file}: ${res.status}`);
    return res.json();
  };
}

let shared: Dictionary | null = null;
/** One reader for the whole app, so what was read once stays read. */
export function appDictionary(): Dictionary {
  if (!shared) shared = new Dictionary(appLoader());
  return shared;
}
