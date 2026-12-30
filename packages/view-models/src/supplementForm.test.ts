import type { SupplementCatalogEntry, SupplementSuggestion } from '@lifting-logbook/types';
import { dose, item, STACK } from './supplementsTestStack.test-support';
import {
  AI_UNAVAILABLE,
  aiAnswerMessage,
  candidateItem,
  catalogFilledText,
  missSentences,
  overlapsFor,
  presetValues,
  replacedText,
  replaceRows,
  sharesLine,
  sharesSlotWith,
  tierFilledText,
  withAiFill,
  withoutAiFill,
  withoutField,
  type FormState,
} from './supplementForm';

/** The first overlap, which each of these cases has; failing here says the overlap was missed. */
function firstOverlap(...args: Parameters<typeof overlapsFor>) {
  const [o] = overlapsFor(...args);
  if (!o) throw new Error('expected an overlap');
  return o;
}

describe('supplementForm overlap helpers', () => {
  const citrulline = (amount: number, unit: 'mg' | 'g') => [{ key: 'l-citrulline', amount, unit }];

  it('states each side in the unit that item lists the ingredient in', () => {
    const stack = item('malate', 'L-Citrulline malate', { ingredients: citrulline(4.3, 'g'), doses: [dose('all', '6–7 g')] });
    const candidate = item('', '', { ingredients: citrulline(4000, 'mg'), doses: [dose('pre', '1 scoop', ['lift'])] });
    const o = firstOverlap(candidate, [stack]);
    expect(sharesLine(o, candidate, 'lift')).toBe('Shares l-citrulline (4.3 g now; 4,000 mg in this)');
  });

  it('counts only doses with an amount, times their servings, on the day type shown', () => {
    const stack = item('two', 'Two doses', {
      ingredients: citrulline(2, 'g'),
      doses: [dose('am', '1 scoop'), { ...dose('pre', '2 scoops', ['lift']), servings: 2 }, dose('pm', '')],
    });
    const candidate = item('', '', { ingredients: citrulline(1, 'g'), doses: [dose('am', '1 scoop')] });
    const o = firstOverlap(candidate, [stack]);
    // Lift day: am 2 g + pre 2 × 2 g; the blank pm dose adds nothing.
    expect(sharesLine(o, candidate, 'lift')).toBe('Shares l-citrulline (6 g now; 1 g in this)');
    // Rest day: only the every-day am dose applies.
    expect(sharesLine(o, candidate, 'rest')).toBe('Shares l-citrulline (2 g now; 1 g in this)');
  });

  it('counts the candidate the same way, even while it is pending', () => {
    const stack = item('malate', 'L-Citrulline malate', { ingredients: citrulline(4, 'g'), doses: [dose('all', '1 scoop')] });
    const candidate = { ...item('', '', { ingredients: citrulline(5, 'g'), doses: [dose('pm', '')] }), status: 'pending' as const };
    const o = firstOverlap(candidate, [stack]);
    expect(sharesLine(o, candidate, 'lift')).toBe('Shares l-citrulline (4 g now; 0 g in this)');
  });

  it('candidateItem takes protein from the field, replacing a catalog entry’s, and drops it at 0', () => {
    const entry: SupplementCatalogEntry = {
      key: 'whey',
      name: 'Whey protein',
      aliases: [],
      kind: 'product',
      keyCompound: 'Whey',
      suggestedDose: '1 scoop',
      timing: 'Post-workout',
      suggestedSlot: 'post',
      ingredients: [
        { key: 'protein', amount: 24, unit: 'g' },
        { key: 'leucine', amount: 2, unit: 'g' },
      ],
      reference: { uses: [], evidence: { level: 'strong', reason: 'r' }, cautions: [], typicalRange: '', sources: [] },
    };
    const keyed = (protein: string) => candidateItem({ doses: [], status: 'active', protein }, entry).ingredients;
    expect(keyed('')).toEqual(entry.ingredients);
    expect(keyed('30')).toEqual([{ key: 'leucine', amount: 2, unit: 'g' }, { key: 'protein', amount: 30, unit: 'g' }]);
    expect(keyed('0')).toEqual([{ key: 'leucine', amount: 2, unit: 'g' }]);
  });

  it('sharesSlotWith follows the slot and, in a workout slot, the day types', () => {
    const pre = item('a', 'A', { doses: [dose('pre', '1', ['lift'])] });
    expect(sharesSlotWith(item('', '', { doses: [dose('pre', '1', ['lift'])] }), pre)).toBe(true);
    expect(sharesSlotWith(item('', '', { doses: [dose('pre', '1', ['rest'])] }), pre)).toBe(false);
    expect(sharesSlotWith(item('', '', { doses: [dose('am', '1')] }), pre)).toBe(false);
  });
});

// The form's state rules, shared by the web dialog and the phone's form screen (#3306).
describe('supplementForm lookup state', () => {
  const stack = { ...STACK, items: [] };
  const suggestion: SupplementSuggestion = {
    name: 'Beet root',
    keyCompound: 'Nitrates',
    suggestedDose: '1 scoop',
    timing: 'Before training',
    suggestedSlot: 'pre',
    typicalRange: '',
    ingredients: [],
    productType: '',
    sources: [],
  };
  const start = (): FormState => ({ values: { ...presetValues('daily', 'lift'), name: 'Beet root' }, suggested: new Set() });

  it('fills from an AI answer as an add, and puts back what it filled when the name changes', () => {
    const filled = withAiFill(start(), new Set(), 'Beet root', suggestion, stack, 'lift');
    expect(filled.values.keyCompound).toBe('Nitrates');
    expect(filled.values.doses[0]).toMatchObject({ slot: 'pre', amount: '1 scoop', dayTypes: ['lift'] });
    // The store search is the app's own suggestion, not the AI's.
    expect([...(filled.ai?.fields ?? [])].sort()).toEqual(['amount', 'keyCompound', 'slot', 'timing']);
    expect(filled.suggested.has('links')).toBe(true);
    const back = withoutAiFill(filled);
    expect(back.ai).toBeUndefined();
    expect(back.values.keyCompound).toBe('');
    expect(back.values.doses[0]).toMatchObject({ slot: 'am', amount: '', dayTypes: [] });
  });

  it('keeps a field the lifter changed after the AI filled it', () => {
    const filled = withAiFill(start(), new Set(), 'Beet root', suggestion, stack, 'lift');
    const changed: FormState = {
      ...filled,
      values: { ...filled.values, keyCompound: 'Nitrate' },
      ai: filled.ai && { ...filled.ai, fields: withoutField(filled.ai.fields, 'keyCompound') },
    };
    expect(withoutAiFill(changed).values.keyCompound).toBe('Nitrate');
  });

  it('words a miss one sentence per tier, and the AI’s other answers', () => {
    expect(missSentences({ name: 'x', filled: 0 }, false)).toEqual(['Not in the shared catalog.']);
    expect(missSentences({ name: 'x', filled: 0, label: 'none' }, true)).toEqual(['Not in the shared catalog.', 'No matching product label either.']);
    expect(missSentences({ name: 'x', filled: 0, catalogFailed: true, label: 'none' }, true)).toEqual([
      'Couldn’t reach the shared catalog.',
      'No matching product label.',
    ]);
    expect(missSentences({ name: 'x', filled: 0, label: 'limited', retryAfterMinutes: 1 }, true)[1]).toBe('Product label lookups are paused for 1 minute.');
    expect(missSentences({ name: 'x', filled: 0, label: 'unavailable' }, true)[1]).toBe('The product label database didn’t answer.');
    expect(aiAnswerMessage({ status: 'off' })).toBe('AI suggestions aren’t turned on.');
    expect(aiAnswerMessage({ status: 'none' })).toBe('The AI had no suggestion for this name.');
    expect(aiAnswerMessage({ status: 'limited', retryAfterMinutes: 2 })).toBe('You’ve used this hour’s AI suggestions; try again in 2 minutes.');
    expect(aiAnswerMessage({ status: 'unavailable', reason: 'timeout' })).toBe(AI_UNAVAILABLE);
  });

  it('lists the replaced item first, ticked, and leaves overlaps unticked for a pending or AI add', () => {
    const replacing = item('old', 'Old pre', { ingredients: [{ key: 'caffeine', amount: 100, unit: 'mg' }], doses: [dose('pre', '1', ['lift'])] });
    const other = item('other', 'Other caffeine', { ingredients: [{ key: 'caffeine', amount: 100, unit: 'mg' }], doses: [dose('pre', '1', ['lift'])] });
    const candidate = item('', '', { ingredients: [{ key: 'caffeine', amount: 200, unit: 'mg' }], doses: [dose('pre', '1', ['lift'])] });
    const overlaps = overlapsFor(candidate, [other]);
    const rows = (over: Partial<Parameters<typeof replaceRows>[0]>) =>
      replaceRows({ replacing, candidate, overlaps, ticks: {}, status: 'active', dayTypeId: 'lift', aiFilled: false, ...over });
    expect(rows({}).map((r) => [r.item.id, r.on, r.sameSlot])).toEqual([
      ['old', true, true],
      ['other', true, true],
    ]);
    expect(rows({})[0]?.line).toBe('You chose to replace this');
    expect(rows({ status: 'pending' }).map((r) => r.on)).toEqual([true, false]);
    expect(rows({ aiFilled: true }).map((r) => r.on)).toEqual([true, false]);
    expect(rows({ ticks: { old: false, other: false } }).map((r) => r.on)).toEqual([false, false]);
    expect(replacedText('New pre', 2, 'pending')).toBe('Added New pre; moved 2 items to Pending.');
    expect(replacedText('New pre', 1, 'remove')).toBe('Added New pre; removed 1 item.');
  });
});

describe('supplementForm fill banners', () => {
  it('names the mark each form shows: the web’s colors, the phone’s label tags', () => {
    expect(catalogFilledText(5, false)).toMatch(/\. Blue fields are suggestions; change anything\.$/);
    expect(catalogFilledText(5, false, 'label')).toMatch(/\. Fields marked “suggested” are suggestions; change anything\.$/);
    expect(catalogFilledText(1, true, 'label')).toBe(
      'Filled 1 field from the shared catalog. Fields marked “suggested” are suggestions; change anything.',
    );
    expect(tierFilledText(6, 'ai')).toMatch(/^Filled 6 fields from an AI suggestion\. Purple fields are the AI’s\./);
    expect(tierFilledText(6, 'ai', 'label')).toMatch(/^Filled 6 fields from an AI suggestion\. Fields marked “AI, unverified” are the AI’s\./);
    // A label fill has no mark to name, so both forms say the same.
    expect(tierFilledText(4, 'label', 'label')).toBe(tierFilledText(4, 'label'));
  });
});
