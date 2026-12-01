// Round AN — pictures in the cloud. PURE: no network, no storage, no Svelte; the caller hands in what the server does and
// what this phone holds (stores/mediaSync.svelte.ts wires the real ones; supabase/midnote-008-media-sync.sql is the server).
//
// WHAT SYNCS: the pictures a person uploads, theme backgrounds ("theme") and icon badges ("icon"). A note, todo or board only
// POINTS at them by id, so before this a note with an uploaded theme or icon lost it on every other phone. Document pictures
// (from PowerPoint / Word / PDF notes) and fonts stay on the phone; they are in the backup.
//
// THE RULES
//   - a picture never changes once it is added, so there is nothing to merge: the cloud holds each id once
//   - a picture is sent when the cloud has no row for its id; it comes down when this phone has no copy of that id
//   - deleting a picture here tells the cloud (a small "deleted" marker replaces the picture, which frees the space); the
//     marker stops another phone from sending the same picture up again. Nothing is ever deleted FROM this phone because of
//     the cloud: another phone's delete only stops that picture from being synced.
//   - the cloud has limits (MEDIA_MAX_ITEMS / MEDIA_MAX_BYTES / MEDIA_ITEM_MAX_BYTES, the same numbers as the SQL). A picture
//     that doesn't fit stays on this phone, and the person is told how many.
//   - a restore from the cloud (pullOnly) sends nothing
export type MediaKind = "theme" | "icon";

export const MEDIA_MAX_ITEMS = 40;
export const MEDIA_MAX_BYTES = 4 * 1024 * 1024;
export const MEDIA_ITEM_MAX_BYTES = 600_000;
/** Pictures asked for in one request, and the most bytes one such request should carry (one bigger picture goes alone). */
export const MEDIA_FETCH_BATCH = 5;
export const MEDIA_FETCH_BYTES = 1_500_000;
/** The server takes at most 10 per call. */
export const MEDIA_PUSH_BATCH = 5;
export const MEDIA_PUSH_BYTES = 1_500_000;
export const PENDING_DELETES_MAX = 500;

export const SAFE_MEDIA_ID = /^[A-Za-z0-9_-]{1,64}$/;
const DATA_URL = /^data:image\/(?:jpeg|png|webp|gif);base64,[A-Za-z0-9+/]+={0,2}$/;
const HEX_COLOR = /^#[0-9a-fA-F]{6}$/;

/** A picture's text is something MidNote may paint: a base64 image data URL and nothing else (it goes into a CSS url()). */
export function isSafePictureData(s: unknown): s is string {
  return typeof s === "string" && s.length > 0 && s.length <= MEDIA_ITEM_MAX_BYTES && DATA_URL.test(s);
}

export interface LocalPicture {
  kind: MediaKind;
  id: string;
  data: string;
  width?: number;
  height?: number;
  textColor?: string;
  createdAt: string;
}

export interface RemotePicture {
  id: string;
  kind: MediaKind;
  size: number;
  width: number | null;
  height: number | null;
  textColor: string | null;
  createdAt: string;
  purged: boolean;
}

export interface PushPicture {
  id: string;
  kind: MediaKind;
  purged: boolean;
  data?: string;
  width?: number;
  height?: number;
  text_color?: string;
  created_at?: string;
}

export type PushStatus = "added" | "exists" | "deleted" | "full" | "invalid";
export interface PushAnswer {
  id: string;
  status: PushStatus;
}

export type MediaFailKind = "network" | "auth" | "server" | "quota" | "rejected" | "rate-limited" | "unavailable" | "unexpected";

export class MediaSyncError extends Error {
  kind: MediaFailKind;
  constructor(kind: MediaFailKind, message: string) {
    super(message);
    this.name = "MediaSyncError";
    this.kind = kind;
  }
}

export interface MediaRemote {
  /** Every picture row the account has, WITHOUT the picture itself. Throws MediaSyncError. */
  index(): Promise<RemotePicture[]>;
  /** The picture text of the given ids. Throws MediaSyncError. */
  fetch(ids: string[]): Promise<{ id: string; data: string }[]>;
  /** Send pictures (at most MEDIA_PUSH_BATCH). Throws MediaSyncError. */
  push(items: PushPicture[]): Promise<PushAnswer[]>;
}

export interface MediaSyncDeps {
  remote: MediaRemote;
  /** Every uploaded theme and icon on this phone. */
  local(): LocalPicture[];
  /** Pictures deleted on this phone whose delete the cloud may not know yet (id -> kind). */
  deleted(): Record<string, MediaKind>;
  clearDeleted(ids: string[]): void;
  /** Keep a picture that came from the cloud. Throws when it can't be kept (storage full). */
  add(p: LocalPicture): Promise<void>;
}

export interface MediaCounts {
  pushed: number;
  pulled: number;
  /** Pictures that did not fit in the cloud space (they stay on this phone). */
  full: number;
  /** Pictures too big for the cloud, or not a picture MidNote can send. */
  tooBig: number;
  /** Cloud pictures this phone could not read or keep. */
  unreadable: number;
  /** In the cloud after this sync. */
  cloudCount: number;
  cloudBytes: number;
}

export type MediaOutcome = ({ status: "ok" } & MediaCounts) | { status: "unavailable" } | { status: "failed"; kind: MediaFailKind; message: string };

/** The stored list of pending deletes, checked: only safe ids with a known kind, at most PENDING_DELETES_MAX (the newest win). */
export function normalizeDeleted(raw: unknown): Record<string, MediaKind> {
  const out: Record<string, MediaKind> = {};
  if (!raw || typeof raw !== "object" || Array.isArray(raw)) return out;
  const entries = Object.entries(raw as Record<string, unknown>).filter(([id, kind]) => SAFE_MEDIA_ID.test(id) && (kind === "theme" || kind === "icon"));
  for (const [id, kind] of entries.slice(-PENDING_DELETES_MAX)) out[id] = kind as MediaKind;
  return out;
}

const own = (o: object, k: string) => Object.prototype.hasOwnProperty.call(o, k);

function chunk<T>(items: T[], max: number, weight: (t: T) => number, maxWeight: number): T[][] {
  const out: T[][] = [];
  let cur: T[] = [];
  let w = 0;
  for (const it of items) {
    const iw = weight(it);
    if (cur.length > 0 && (cur.length >= max || w + iw > maxWeight)) {
      out.push(cur);
      cur = [];
      w = 0;
    }
    cur.push(it);
    w += iw;
  }
  if (cur.length > 0) out.push(cur);
  return out;
}

function byOldest<T extends { createdAt: string; id: string }>(a: T, b: T): number {
  return a.createdAt < b.createdAt ? -1 : a.createdAt > b.createdAt ? 1 : a.id < b.id ? -1 : a.id > b.id ? 1 : 0;
}

export async function runMediaSync(d: MediaSyncDeps, opts: { pullOnly?: boolean } = {}): Promise<MediaOutcome> {
  const counts: MediaCounts = { pushed: 0, pulled: 0, full: 0, tooBig: 0, unreadable: 0, cloudCount: 0, cloudBytes: 0 };
  try {
    const index = await d.remote.index();
    const cloud = new Map<string, RemotePicture>();
    for (const r of index) if (!cloud.has(r.id)) cloud.set(r.id, { ...r });
    const local = d.local();
    const haveIds = new Set(local.map((p) => p.id));
    const deleted = d.deleted();

    // 1. pictures deleted on this phone: tell the cloud (a restore sends nothing, and the pictures stay deleted here)
    const noNews: string[] = [];
    const markers: PushPicture[] = [];
    for (const [id, kind] of Object.entries(deleted)) {
      const r = cloud.get(id);
      if (!r || r.purged) noNews.push(id);
      else if (!opts.pullOnly) markers.push({ id, kind, purged: true });
    }
    if (noNews.length > 0) d.clearDeleted(noNews);
    for (const batch of chunk(markers, MEDIA_PUSH_BATCH, () => 0, 1)) {
      const answers = await d.remote.push(batch);
      const told: string[] = [];
      for (const a of answers) {
        if (a.status === "deleted" && own(deleted, a.id)) {
          told.push(a.id);
          const r = cloud.get(a.id);
          if (r) {
            r.purged = true;
            r.size = 0;
          }
        }
      }
      if (told.length > 0) d.clearDeleted(told);
    }

    // 2. pictures in the cloud that this phone does not have (never one deleted here)
    const want = [...cloud.values()]
      .filter((r) => !r.purged && !haveIds.has(r.id) && !own(deleted, r.id))
      .sort(byOldest);
    for (const batch of chunk(want, MEDIA_FETCH_BATCH, (r) => Math.max(0, r.size), MEDIA_FETCH_BYTES)) {
      const got = await d.remote.fetch(batch.map((r) => r.id));
      const byId = new Map(got.map((g) => [g.id, g.data]));
      for (const r of batch) {
        const data = byId.get(r.id);
        if (!isSafePictureData(data)) {
          counts.unreadable++;
          continue;
        }
        const pic: LocalPicture = { kind: r.kind, id: r.id, data, createdAt: r.createdAt };
        if (r.kind === "theme") {
          pic.width = r.width ?? 0;
          pic.height = r.height ?? 0;
          if (r.textColor && HEX_COLOR.test(r.textColor)) pic.textColor = r.textColor;
        }
        try {
          await d.add(pic);
          haveIds.add(r.id);
          counts.pulled++;
        } catch {
          counts.unreadable++;
        }
      }
    }

    // 3. pictures this phone has and the cloud does not (a restore from the cloud sends nothing)
    let liveCount = 0;
    let liveBytes = 0;
    for (const r of cloud.values()) {
      if (!r.purged) {
        liveCount++;
        liveBytes += r.size;
      }
    }
    if (!opts.pullOnly) {
      const fresh = local.filter((p) => !cloud.has(p.id) && !own(deleted, p.id)).sort(byOldest);
      const send: LocalPicture[] = [];
      for (const p of fresh) {
        if (!isSafePictureData(p.data)) {
          counts.tooBig++;
          continue;
        }
        const size = p.data.length;
        if (liveCount + 1 > MEDIA_MAX_ITEMS || liveBytes + size > MEDIA_MAX_BYTES) {
          counts.full++;
          continue;
        }
        liveCount++;
        liveBytes += size;
        send.push(p);
      }
      for (const batch of chunk(send, MEDIA_PUSH_BATCH, (p) => p.data.length, MEDIA_PUSH_BYTES)) {
        const items: PushPicture[] = batch.map((p) => {
          const it: PushPicture = { id: p.id, kind: p.kind, purged: false, data: p.data, created_at: p.createdAt };
          if (p.kind === "theme") {
            if (typeof p.width === "number") it.width = p.width;
            if (typeof p.height === "number") it.height = p.height;
            if (p.textColor && HEX_COLOR.test(p.textColor)) it.text_color = p.textColor;
          }
          return it;
        });
        const answers = await d.remote.push(items);
        const said = new Map(answers.map((a) => [a.id, a.status]));
        for (const p of batch) {
          const st = said.get(p.id);
          if (st === "added") counts.pushed++;
          else if (st === "full") {
            counts.full++;
            liveCount--;
            liveBytes -= p.data.length;
          } else if (st === "invalid") {
            counts.tooBig++;
            liveCount--;
            liveBytes -= p.data.length;
          }
        }
      }
    }
    counts.cloudCount = liveCount;
    counts.cloudBytes = liveBytes;
    return { status: "ok", ...counts };
  } catch (e) {
    if (e instanceof MediaSyncError) {
      if (e.kind === "unavailable") return { status: "unavailable" };
      return { status: "failed", kind: e.kind, message: e.message.slice(0, 120) };
    }
    return { status: "failed", kind: "unexpected", message: e instanceof Error ? e.message.slice(0, 120) : "error" };
  }
}

const plural = (n: number, one: string, many: string) => `${n} ${n === 1 ? one : many}`;

/** What to say about a pictures step in a message (empty when there is nothing worth saying). Brief, no how-it-works. */
export function describeMedia(o: MediaOutcome | { status: "off" }): string {
  if (o.status === "ok") {
    const parts: string[] = [];
    if (o.pulled > 0) parts.push(`${plural(o.pulled, "picture", "pictures")} came down from the cloud.`);
    const left = o.full + o.tooBig;
    if (left > 0) parts.push(`${plural(left, "picture is", "pictures are")} too big for your cloud space and stay on this phone.`);
    if (o.unreadable > 0) parts.push(`${plural(o.unreadable, "cloud picture", "cloud pictures")} couldn't be saved here.`);
    return parts.join(" ");
  }
  if (o.status === "unavailable") return "Picture sync isn't set up on the server yet.";
  if (o.status === "failed") return "Your pictures couldn't sync this time.";
  return "";
}
