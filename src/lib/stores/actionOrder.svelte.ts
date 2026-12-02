// The user's order for the Actions sheet rows (note, todo, board), and which actions they switched off, kept on this phone. The rules
// (default order, repairing a saved order, moving a row, switching one off) are in utils/actionOrder.ts. Nothing is saved while the
// order is the default and nothing is off. Both follow the person's account through settings sync (Round AP).
import { DEFAULT_ACTION_ORDER, isDefaultOrder, moveAction, normalizeHidden, normalizeOrder, withHidden, type ActionId } from "$lib/utils/actionOrder";
import { stampSetting } from "$lib/utils/settingsStamps";

const KEY = "midnote:action-order";
const HIDDEN_KEY = "midnote:action-hidden";

function read(): ActionId[] {
  if (typeof localStorage === "undefined") return [...DEFAULT_ACTION_ORDER];
  try {
    const raw = localStorage.getItem(KEY);
    return normalizeOrder(raw === null ? null : JSON.parse(raw));
  } catch {
    return [...DEFAULT_ACTION_ORDER]; // unreadable: the default
  }
}

export const actionOrder = $state<{ value: ActionId[] }>({ value: read() });

function save(next: ActionId[]): void {
  actionOrder.value = next;
  if (typeof localStorage === "undefined") return;
  try {
    if (isDefaultOrder(next)) localStorage.removeItem(KEY);
    else localStorage.setItem(KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the order lasts until the page closes */
  }
  stampSetting(KEY); // settings sync (Round AP): this is the newest change to it
}

/** Move one row up or down a place. */
export function moveActionRow(id: ActionId, delta: -1 | 1): void {
  save(moveAction(actionOrder.value, id, delta));
}

/** Back to the default order. */
export function resetActionOrder(): void {
  save([...DEFAULT_ACTION_ORDER]);
}

function readHidden(): ActionId[] {
  if (typeof localStorage === "undefined") return [];
  try {
    const raw = localStorage.getItem(HIDDEN_KEY);
    return normalizeHidden(raw === null ? null : JSON.parse(raw));
  } catch {
    return []; // unreadable: nothing is off
  }
}

/** The actions switched off, in the default order. */
export const actionHidden = $state<{ value: ActionId[] }>({ value: readHidden() });

function saveHidden(next: ActionId[]): void {
  actionHidden.value = next;
  if (typeof localStorage === "undefined") return;
  try {
    if (next.length === 0) localStorage.removeItem(HIDDEN_KEY);
    else localStorage.setItem(HIDDEN_KEY, JSON.stringify(next));
  } catch {
    /* storage blocked: the choice lasts until the page closes */
  }
  stampSetting(HIDDEN_KEY); // settings sync (Round AP): this is the newest change to it
}

/** Settings sync (Round AP): the order and the switched-off list may have arrived from the cloud: read them again from storage. */
export function reloadActionOrder(): void {
  actionOrder.value = read();
  actionHidden.value = readHidden();
}

/** Switch an action off (the Actions sheets leave it out) or back on. */
export function setActionHidden(id: ActionId, off: boolean): void {
  saveHidden(withHidden(actionHidden.value, id, off));
}

/** Everything back on. */
export function showAllActions(): void {
  saveHidden([]);
}
