import {
  anchorFirst,
  anchorText,
  combinedText,
  combineFailedText,
  combineHeading,
  combinePlan,
  listNames,
  markedText,
  movedText,
  moveRequest,
  moveSlots,
  removeAgainText,
  removedText,
  rowSlots,
  selectedText,
  selectionKey,
  slotTimes,
  startedText,
} from './supplementBulk';
import { buildView, type RowModel } from './supplementsView';
import { dose, item, STACK } from './supplementsTestStack.test-support';

const view = buildView(STACK, 'lift');
const all: RowModel[] = [
  ...view.workout.slots.flatMap((s) => s.rows),
  ...view.daily.slots.flatMap((s) => s.rows),
  ...view.unscheduled,
  ...view.pending,
];
const rowsOf = (...ids: string[]) => all.filter((r) => ids.includes(r.item.id));

describe('supplement bulk rules (#3306)', () => {
  it('lists names in words', () => {
    expect(listNames([])).toBe('');
    expect(listNames(['A'])).toBe('A');
    expect(listNames(['A', 'B'])).toBe('A and B');
    expect(listNames(['A', 'B', 'C'])).toBe('A, B and C');
  });

  it('says when an item is taken', () => {
    expect(slotTimes(item('x', 'X', { doses: [dose('am', '1'), dose('pre', '1', ['lift']), dose('am', '2')] }))).toBe(
      'Every day · morning, Workout · pre-workout',
    );
    expect(slotTimes(item('x', 'X'))).toBe('no set time');
  });

  it('offers workout slots only with day types, and starts at the rows’ slots', () => {
    expect(moveSlots(STACK)).toContain('pre');
    expect(moveSlots({ ...STACK, dayTypes: [] })).toEqual(['all', 'am', 'noon', 'pm']);
    expect(rowSlots(rowsOf('creatine'), moveSlots(STACK))).toEqual(['pre', 'all']);
    expect(rowSlots(rowsOf('creatine'), moveSlots({ ...STACK, dayTypes: [] }))).toEqual(['all']);
  });

  it('moves only the rows’ doses, by position, and checks first', () => {
    const creatineDaily = rowsOf('creatine').filter((r) => r.slot === 'all');
    expect(moveRequest(creatineDaily, 'post', [])).toEqual({ error: 'Pick at least one day type for Workout · post-workout.' });
    expect(moveRequest(creatineDaily, 'pm', [])).toEqual({
      body: { itemIds: ['creatine'], doses: [{ itemId: 'creatine', index: 1, slot: 'all' }], to: 'pm', dayTypes: [] },
    });
    const undosed = creatineDaily.map((r) => ({ ...r, slot: undefined, doseIndex: undefined }));
    expect(moveRequest(undosed, 'pm', [])).toEqual({ error: 'None of the selected items has a time to move.' });
  });

  it('creates a mix from two plain items, the chosen one first', () => {
    const plan = combinePlan(STACK, rowsOf('fish-oil', 'glycine'), undefined);
    expect(plan.mode).toBe('create');
    expect(combineHeading(plan)).toEqual({
      title: 'Combine into a mix',
      subtitle: 'Fish oil, Glycine become one row; totals and overlaps still count each one.',
    });
    expect(anchorFirst(plan.items, plan.items[1]).map((i) => i.id)).toEqual(['glycine', 'fish-oil']);
    // It says "first listed" only while the first is the one taken (the #3382 tester read it as wrong after picking another).
    expect(anchorText(plan.items, plan.items[0])).toBe('The mix takes the doses and times of Fish oil, the first listed unless you choose another.');
    expect(anchorText(plan.items, plan.items[1])).toBe('The mix takes the doses and times of Glycine, the one you chose.');
    expect(combinedText(plan)).toBe('Combined 2 items into a mix.');
    expect(combineFailedText(plan, 'list')).toBe('Couldn’t combine them. The name is still here; check the list, then try again.');
  });

  it('adds to a mix: the one on the page for a lone item, or one picked from several', () => {
    const mix = (id: string, name: string) => item(id, name, { parts: [{ itemId: `${id}-p`, name: 'P', ingredients: [] }], doses: [dose('pm', '1')] });
    const one = { ...STACK, items: [...STACK.items, mix('m1', 'Night mix')] };
    const lone = combinePlan(one, rowsOf('glycine'), undefined);
    expect(lone.mode).toBe('add');
    expect(combineHeading(lone).title).toBe('Add to Night mix');
    expect(combinedText(lone)).toBe('Added Glycine to Night mix.');
    expect(combineFailedText(lone)).toBe('Couldn’t add them to Night mix. Check the page, then try again.');

    const two = { ...one, items: [...one.items, mix('m2', 'Day mix')] };
    expect(combinePlan(two, rowsOf('glycine'), undefined).mode).toBe('pick');
    expect(combinePlan(two, rowsOf('glycine'), 'm2').target?.name).toBe('Day mix');

    // A mix ticked alone has nothing to combine with.
    const mixRows = buildView(one, 'lift').daily.slots.flatMap((s) => s.rows).filter((r) => r.item.id === 'm1');
    expect(combinePlan(one, mixRows, undefined).mode).toBe('needSecond');
  });

  it('says what the bar holds and what each write did', () => {
    expect(selectedText(2, 2)).toBe('2 selected');
    expect(selectedText(3, 2)).toBe('3 rows selected (2 items)');
    expect(movedText(1)).toBe('Moved 1 row.');
    expect(movedText(3)).toBe('Moved 3 rows.');
    expect(markedText(1, 'active')).toBe('Marked 1 item active.');
    expect(markedText(2, 'pending')).toBe('Marked 2 items pending.');
    expect(removedText(2)).toBe('Removed 2 items.');
    expect(removeAgainText(1)).toBe('Tap Remove again to remove 1 item.');
    expect(startedText('Zinc')).toBe('Started Zinc.');
  });

  it('keys a tick by the row, its slot and its status', () => {
    const [row] = rowsOf('fish-oil');
    expect(row && selectionKey(row)).toBe(`${row?.key}|am|active`);
    expect(row && selectionKey({ ...row, item: { ...row.item, status: 'pending' } })).toBe(`${row?.key}|am|pending`);
  });

  it('says there is nothing left when a re-read unticked everything', () => {
    const plan = combinePlan(STACK, [], undefined);
    expect(plan.mode).toBe('needSecond');
    expect(combineHeading(plan).subtitle).toBe('Nothing ticked is left to combine.');
  });
});
