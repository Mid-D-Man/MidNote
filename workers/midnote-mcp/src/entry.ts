// The entries the connector creates, in exactly the shape the app makes them (src/lib/storage.ts: createNote / createTodo).
// The types come straight from the app, so if the app's Note or Todo changes, this file stops compiling instead of quietly writing
// rows the phone would reject. (Type imports are erased in the build: the deployed Worker stays self-contained.)
import type { Note, Todo, ThemeRef } from "../../../src/lib/types/entry";
import { textToHtml } from "./html";

const NO_THEME: ThemeRef = { kind: "preset", name: "none", customThemeId: null };

/** The tag every entry made through the connector carries, so it is easy to tell what Claude made. A built-in tag: never counted against the plan. */
export const MADE_BY_AI_TAG = "AI Generated";

export const TITLE_MAX = 200;
export const NOTE_TEXT_MAX = 100_000;
export const STEPS_MAX = 200;
const STEP_TITLE_MAX = 300;
const STEP_DETAILS_MAX = 5_000;

const clip = (s: string, n: number) => (s.length > n ? s.slice(0, n) : s);
const cleanTitle = (s: string) => clip(s.replace(/\s+/g, " ").trim(), TITLE_MAX);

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
