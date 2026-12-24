/** Order of navigation items (object ids), without the database: unit-tested. */

export interface UserNavItem {
  objectId: string;
  hidden: boolean;
}

/**
 * The tabs of one user among the objects they may open (`available`, in a
 * stable order), shown first and hidden last.
 * - Not personalized (`personal` empty): the default items; the rest is hidden.
 * - Personalized: the user's items. Objects the user has no item for (created
 *   or made readable since) come after them when they are in the default,
 *   and are hidden otherwise.
 * `defaults` and `personal` are sorted and may contain unavailable objects.
 */
export function arrangeNavigation(
  available: readonly string[],
  defaults: readonly string[],
  personal: readonly UserNavItem[],
): UserNavItem[] {
  const open = new Set(available);
  const own = new Set(personal.map((i) => i.objectId));
  const shown = [
    ...personal.filter((i) => !i.hidden).map((i) => i.objectId),
    ...defaults.filter((id) => !own.has(id)),
  ].filter((id) => open.has(id));
  const inBar = new Set(shown);
  return [
    ...shown.map((objectId) => ({ objectId, hidden: false })),
    ...available.filter((id) => !inBar.has(id)).map((objectId) => ({ objectId, hidden: true })),
  ];
}

/**
 * New order after a save: `next` as sent, plus the previous items it does not
 * mention (objects the user cannot open at the moment), each kept right after
 * the item it followed before.
 */
export function mergeOrder(previous: readonly string[], next: readonly string[]): string[] {
  const result = [...next];
  const known = new Set(next);
  previous.forEach((id, i) => {
    if (known.has(id)) return;
    const before = previous[i - 1];
    result.splice(before === undefined ? 0 : result.indexOf(before) + 1, 0, id);
    known.add(id);
  });
  return result;
}
