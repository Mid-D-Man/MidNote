// Round G2 — the free plan's picture limit: pictures a person adds themselves (backgrounds and icons together; the app's own built-in
// ones are not in these lists, so they never count). Only ADDING a new picture is stopped. Pictures that arrive from a backup or from the
// cloud (restoreCustomTheme / restoreCustomIcon) are never refused, and nothing already here is removed or hidden.
//
// Its own module because it needs both picture stores AND the plan store, and the stores themselves must not import the plan store.
import { customThemes, addCustomTheme } from "$lib/stores/customThemes.svelte";
import { customIcons, addCustomIcon } from "$lib/stores/customIcons.svelte";
import { checkNewPictureCount } from "$lib/stores/plan.svelte";
import type { CustomTheme, CustomIcon } from "$lib/types/entry";

/** How many pictures of their own the person has. Reactive. */
export function countPictures(): number {
  return customThemes.length + customIcons.length;
}

/** Add a background picture, unless the plan's picture limit is reached (then it throws the reason, which the pickers show). */
export async function addThemeWithinPlan(file: File): Promise<CustomTheme> {
  const ok = checkNewPictureCount(countPictures());
  if (!ok.ok) throw new Error(`${ok.message} Premium has more.`);
  return addCustomTheme(file);
}

/** Add an icon picture, same rule. */
export async function addIconWithinPlan(file: File): Promise<CustomIcon> {
  const ok = checkNewPictureCount(countPictures());
  if (!ok.ok) throw new Error(`${ok.message} Premium has more.`);
  return addCustomIcon(file);
}
