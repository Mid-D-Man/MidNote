// Round 42 — the shape of Settings.
//
//   Settings panel (left sheet)      basics: Theme, Note lines, and "Advanced settings"
//   /settings                        Advanced settings: the main categories below
//   /settings/<category>             a category's subcategories (rows / switches / sub-pages)
//   /settings/fonts                  a subcategory page (child of Appearance)
//
// Every page has a Back button that goes up exactly one level (`parent`).
import { DEV_TOOLS } from "$lib/build-info";

export type SettingsSection = {
  slug: string;
  title: string;
  desc: string;
  /** Where Back goes. */
  parent: string;
  /** Listed on the Advanced settings page (main categories). Sub-pages are reached from their parent. */
  main: boolean;
  /** Only in a build that has the developer tools (build-info.ts DEV_TOOLS): left out of every other build, so it is not listed and its address is "no such page". */
  devOnly?: boolean;
};

const ALL_SECTIONS: SettingsSection[] = [
  { slug: "premium", title: "Premium", desc: "Your plan, what each plan has, and what you've used.", parent: "/settings", main: true },
  { slug: "appearance", title: "Appearance", desc: "Theme, fonts and note lines.", parent: "/settings", main: true },
  { slug: "actions", title: "Actions", desc: "Which actions show in a note, todo or board, and their order.", parent: "/settings", main: true },
  { slug: "read-aloud", title: "Read aloud", desc: "Voice, speed and pitch.", parent: "/settings", main: true },
  { slug: "tags", title: "Tags", desc: "Built-in tags, and the tags you've made.", parent: "/settings", main: true },
  { slug: "trash", title: "Trash", desc: "Deleted notes, todos and boards.", parent: "/settings", main: true },
  { slug: "backup", title: "Backup & restore", desc: "Save everything to a file, or restore from one.", parent: "/settings", main: true },
  { slug: "account", title: "Account", desc: "Sign in to use sync and AI.", parent: "/settings", main: true },
  { slug: "ai", title: "AI", desc: "Your AI credits, and a box to try it.", parent: "/settings", main: true },
  { slug: "privacy", title: "Privacy & security", desc: "App password and when it is asked for again.", parent: "/settings", main: true },
  { slug: "developer", title: "Developer", desc: "Debug panel.", parent: "/settings", main: true, devOnly: true },
  { slug: "fonts", title: "Fonts", desc: "Default note font and your own imported fonts.", parent: "/settings/appearance", main: false },
];

export const SETTINGS_SECTIONS: SettingsSection[] = DEV_TOOLS ? ALL_SECTIONS : ALL_SECTIONS.filter((s) => !s.devOnly);

export function findSection(slug: string): SettingsSection | undefined {
  return SETTINGS_SECTIONS.find((s) => s.slug === slug);
}
