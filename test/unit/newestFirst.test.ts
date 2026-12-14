// The Violations list (src/renderer/lib/newestFirst.ts): its first page asked again, older pages from "Load more", and
// nothing lost between the two when newer items arrive.
import assert from 'node:assert/strict';
import { describe, it } from 'node:test';
import { listOf, loadingMore, placeItem, withFirstPage, withOlderPage, type Listed, type Page } from '../../src/renderer/lib/newestFirst';

interface Item {
  id: number;
  status?: string;
}

/** Items from `from` down to `to` (newest first). */
function ids(from: number, to: number): Item[] {
  const out: Item[] = [];
  for (let id = from; id >= to; id--) out.push({ id });
  return out;
}

/** The website's page of 20: ids up to `top` that exist, newest first; `next` = the last one's when there are more. */
function website(all: Item[], before: number | null = null, limit = 20): Page<Item> {
  const rows = all.filter((i) => before === null || i.id < before).sort((a, b) => b.id - a.id);
  const items = rows.slice(0, limit);
  return { items, next: rows.length > limit ? items[items.length - 1].id : null };
}

const idsOf = (l: Listed<Item>) => l.items.map((i) => i.id);

describe('the Violations list', () => {
  it('new ones arriving after "Load more" never hide the ones between the pages (the review’s case)', () => {
    const all = ids(100, 1);
    // The newest 20: 100–81, next 81.
    let listed = withFirstPage(null, website(all));
    assert.deepEqual([idsOf(listed)[0], idsOf(listed).at(-1), listed.next], [100, 81, 81]);
    // Load more: 80–61.
    listed = loadingMore(listed);
    listed = withOlderPage(listed, website(all, listed.next));
    assert.equal(listed.items.length, 40);
    assert.equal(listed.next, 61);
    // Violation 101 arrives: the first page is 101–82 now. 81 stays listed.
    all.unshift({ id: 101 });
    listed = withFirstPage(listed, website(all));
    assert.deepEqual(idsOf(listed), ids(101, 61).map((i) => i.id));
    assert.equal(listed.next, 61, 'Load more goes on where it was');
    // Five more: 106–87 on the first page, and still nothing missing.
    for (let id = 102; id <= 106; id++) all.unshift({ id });
    listed = withFirstPage(listed, website(all));
    assert.deepEqual(idsOf(listed), ids(106, 61).map((i) => i.id));
    // And the next page follows on.
    listed = withOlderPage(listed, website(all, listed.next));
    assert.deepEqual(idsOf(listed), ids(106, 41).map((i) => i.id));
    assert.equal(listed.next, 41);
  });

  it('without older pages the first page is the list (the newest ones)', () => {
    const all = ids(100, 1);
    let listed = withFirstPage(null, website(all));
    all.unshift({ id: 101 });
    listed = withFirstPage(listed, website(all));
    assert.deepEqual(idsOf(listed), ids(101, 82).map((i) => i.id));
    assert.equal(listed.next, 82);
    assert.equal(listed.more, false);
  });

  it('the first page is the truth down to its last item: one reviewed elsewhere leaves the list', () => {
    const all = ids(100, 1);
    let listed = withFirstPage(null, website(all));
    listed = withOlderPage(loadingMore(listed), website(all, listed.next));
    // Another admin confirmed 90 (it's no longer open) and 70.
    const now = all.filter((i) => i.id !== 90 && i.id !== 70);
    listed = withFirstPage(listed, website(now));
    assert.ok(!idsOf(listed).includes(90), 'gone: the first page covers it');
    // 70 is below the first page: what was listed stays (it's corrected when the page is opened again).
    assert.ok(idsOf(listed).includes(70));
    assert.ok(idsOf(listed).includes(80), '80 dropped onto the first page and is still listed');
  });

  it('a first page with nothing after it is the whole list', () => {
    const all = ids(100, 1);
    let listed = withFirstPage(null, website(all));
    listed = withOlderPage(loadingMore(listed), website(all, listed.next));
    // Most were deleted (an account removed): 12 left.
    listed = withFirstPage(listed, website(ids(12, 1)));
    assert.deepEqual(idsOf(listed), ids(12, 1).map((i) => i.id));
    assert.equal(listed.next, null);
    assert.equal(listed.more, false);
  });

  it('new ones arriving while "Load more" is on its way leave no hole either', () => {
    const all = ids(100, 1);
    let listed = withFirstPage(null, website(all));
    // Load more is pressed (it asks for before 81)…
    listed = loadingMore(listed);
    const asked = listed.next;
    // …and before its answer the first page comes again with 3 new ones (103–84).
    for (let id = 101; id <= 103; id++) all.unshift({ id });
    listed = withFirstPage(listed, website(all));
    listed = withOlderPage(listed, website(all, asked));
    assert.deepEqual(idsOf(listed), ids(103, 61).map((i) => i.id));
  });

  it('the first page reaching past what was loaded: Load more carries on from its end', () => {
    const all = ids(100, 1);
    let listed = withFirstPage(null, website(all));
    listed = withOlderPage(loadingMore(listed), website(all, listed.next));
    // 100–61 listed; 35 of the newest were deleted: the first page is 65–46 now.
    listed = withFirstPage(listed, website(ids(65, 1)));
    assert.deepEqual([idsOf(listed)[0], idsOf(listed).at(-1)], [65, 46]);
    assert.equal(listed.next, 46);
  });

  it('a reviewed one: replaced, taken out when it no longer belongs, put back by an undo', () => {
    const items: Item[] = [{ id: 9, status: 'open' }, { id: 7, status: 'open' }, { id: 5, status: 'open' }];
    assert.deepEqual(placeItem(items, { id: 7, status: 'confirmed' }, true)[1], { id: 7, status: 'confirmed' });
    const taken = placeItem(items, { id: 7, status: 'confirmed' }, false);
    assert.deepEqual(taken.map((i) => i.id), [9, 5]);
    assert.deepEqual(placeItem(taken, { id: 7, status: 'open' }, true).map((i) => i.id), [9, 7, 5], 'an undo puts it back in its place');
    assert.equal(placeItem(taken, { id: 8 }, false), taken, 'nothing to take out: the same list');
    // A reviewed one at the first page's end isn't brought back by the next first page.
    const all = ids(100, 1);
    let listed = withOlderPage(loadingMore(withFirstPage(null, website(all))), website(all, 81));
    listed = { ...listed, items: placeItem(listed.items, { id: 81, status: 'confirmed' }, false) };
    const open = all.filter((i) => i.id !== 81);
    listed = withFirstPage(listed, website(open));
    assert.ok(!idsOf(listed).includes(81));
    assert.deepEqual([idsOf(listed)[0], idsOf(listed).at(-1), listed.items.length], [100, 61, 39]);
  });

  it('an older page adds each item once, in order', () => {
    const listed = withOlderPage({ items: ids(20, 11), next: 11, more: true }, { items: ids(12, 3), next: 3 });
    assert.deepEqual(idsOf(listed), ids(20, 3).map((i) => i.id));
    assert.equal(listed.next, 3);
    assert.deepEqual(listOf({ items: ids(3, 1), next: null }), { items: ids(3, 1), next: null, more: false });
  });
});
