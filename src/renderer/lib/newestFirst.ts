/*
  A list the website gives newest first, a page at a time (GET /violations: `next` = the `before` of the next page): its
  first page is asked again every so often (newer items arrive at its top), and "Load more" adds older pages. Plain
  code with no React in it, unit-tested; the Violations page keeps its list with it.

  Why the list is more than "the first page + the older pages": when newer items arrive, the first page asked again
  ends higher up, and the items that dropped off its end are in neither part. Kept from what was listed, they never go
  missing from the middle of the list.
*/

interface WithId {
  id: number;
}

/** A page as the website gives it. */
export interface Page<T> {
  /** Newest first. */
  items: T[];
  /** Where the next older page starts (its `before`); null: nothing older. */
  next: number | null;
}

/** What's listed. */
export interface Listed<T> extends Page<T> {
  /** Older pages were asked for ("Load more"): the list goes on past the first page. */
  more: boolean;
}

const byNewest = <T extends WithId>(a: T, b: T) => b.id - a.id;

/** The first page on its own. */
export function listOf<T extends WithId>(page: Page<T>): Listed<T> {
  return { items: page.items, next: page.next, more: false };
}

/**
 * The first page came again from the website. Without older pages it is the list (the newest ones). With them, it's
 * what the website says down to its last item, and what's listed below that stays: the older pages, and the items
 * newer ones pushed off the first page's end. A first page with nothing after it is the whole list.
 */
export function withFirstPage<T extends WithId>(listed: Listed<T> | null, page: Page<T>): Listed<T> {
  if (!listed?.more || page.next === null || !page.items.length) return listOf(page);
  const last = page.items[page.items.length - 1].id;
  const onPage = new Set(page.items.map((item) => item.id));
  const below = listed.items.filter((item) => item.id < last && !onPage.has(item.id));
  return {
    items: [...page.items, ...below].sort(byNewest),
    // "Load more" goes on below the last item listed: the older pages' place, or the first page's own when it now
    // reaches past everything that was loaded.
    next: below.length ? listed.next : page.next,
    more: true,
  };
}

/** "Load more" is on its way: from now on, the items newer ones push off the first page stay listed. */
export function loadingMore<T extends WithId>(listed: Listed<T>): Listed<T> {
  return listed.more ? listed : { ...listed, more: true };
}

/** An older page arrived ("Load more"): added below (each item once), and where the next one starts. */
export function withOlderPage<T extends WithId>(listed: Listed<T>, page: Page<T>): Listed<T> {
  const listedIds = new Set(listed.items.map((item) => item.id));
  const added = page.items.filter((item) => !listedIds.has(item.id));
  return { items: [...listed.items, ...added].sort(byNewest), next: page.next, more: true };
}

/**
 * One item changed here (a violation confirmed or dismissed): replaced where it is, added in its place when it belongs
 * in this list and wasn't in it (an undo), taken out when it no longer belongs (another tab's now).
 */
export function placeItem<T extends WithId>(items: T[], item: T, belongs: boolean): T[] {
  const here = items.some((i) => i.id === item.id);
  if (!belongs) return here ? items.filter((i) => i.id !== item.id) : items;
  if (here) return items.map((i) => (i.id === item.id ? item : i));
  return [...items, item].sort(byNewest);
}
