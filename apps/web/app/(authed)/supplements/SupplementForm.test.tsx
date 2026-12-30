import { act, cleanup, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { SupplementCatalogEntry, SupplementItem } from '@lifting-logbook/types';
import { STACK } from '@lifting-logbook/view-models/test-support/supplementsTestStack';
import SupplementForm, { type FormMode } from './SupplementForm';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({
  createSupplementItem: jest.fn(),
  updateSupplementItem: jest.fn(),
  removeSupplementItem: jest.fn(),
  removeSupplementItems: jest.fn(),
  setSupplementStatus: jest.fn(),
  fetchSupplementCatalog: jest.fn(),
  fetchSupplementLabelLookup: jest.fn(),
  fetchSupplementAiSuggestion: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));
jest.mock('@/lib/calendarDay', () => ({ localToday: () => '2026-11-21' }));

import {
  createSupplementItem,
  fetchSupplementAiSuggestion,
  fetchSupplementCatalog,
  fetchSupplementLabelLookup,
  removeSupplementItem,
  removeSupplementItems,
  setSupplementStatus,
  updateSupplementItem,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

const CREATINE: SupplementCatalogEntry = {
  key: 'creatine-monohydrate',
  name: 'Creatine monohydrate',
  aliases: ['creatine'],
  kind: 'compound',
  keyCompound: 'Creatine monohydrate',
  suggestedDose: '5 g',
  timing: 'Anytime or pre-workout',
  suggestedSlot: 'am',
  ingredients: [{ key: 'creatine', amount: 5, unit: 'g' }],
  reference: { uses: [], evidence: { level: 'strong', reason: 'r' }, cautions: [], typicalRange: '3-5 g', sources: [] },
};

const setup = (mode: FormMode) => {
  const onCancel = jest.fn();
  const onDismiss = jest.fn();
  render(<SupplementForm stack={STACK} mode={mode} dayTypeId="lift" onCancel={onCancel} onDismiss={onDismiss} />);
  return { onCancel, onDismiss, dialog: screen.getByRole('dialog') };
};
const add = (preset: 'workout' | 'daily' | 'pending') => setup({ kind: 'add', preset });
const editItem = (id: string) => setup({ kind: 'edit', item: STACK.items.find((i) => i.id === id) as SupplementItem });
const field = (name: RegExp | string) => screen.getByLabelText(name);
// The form's one live region for lookup messages: always there, empty until it has something to say.
const status = () => screen.getByRole('status');
const filled = () => screen.findByText(/^Filled/);

// The name lookup waits LOOKUP_DELAY_MS on a timer before it asks the catalog. On real timers a
// `findBy` races that wait against its 1 s timeout in wall-clock time, and a loaded Windows run lost
// the race (#1677). On fake timers, `findBy`/`waitFor` advance the clock themselves, so the wait is
// counted in simulated time and no longer depends on how fast the machine is.
let user: ReturnType<typeof userEvent.setup>;

beforeEach(() => {
  jest.useFakeTimers();
  user = userEvent.setup({ advanceTimers: jest.advanceTimersByTime });
  jest.clearAllMocks();
  (fetchSupplementCatalog as jest.Mock).mockResolvedValue([]);
  (fetchSupplementLabelLookup as jest.Mock).mockResolvedValue({ status: 'none' });
});

afterEach(() => {
  jest.useRealTimers();
});

describe('presets by entry point', () => {
  it('+ Add to this day: a pre-workout dose on the shown day type, active, name focused', () => {
    add('workout');
    expect(screen.getByRole('heading', { name: 'Add supplement' })).toBeInTheDocument();
    expect(field('Name')).toHaveFocus();
    expect(field(/^Slot/)).toHaveValue('pre');
    expect(field('Servings')).toHaveValue(1);
    expect(screen.getByRole('checkbox', { name: 'Lift day' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Rest day' })).not.toBeChecked();
    expect(field('Status')).toHaveValue('active');
    expect(screen.getByRole('button', { name: 'Add' })).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Remove' })).toBeNull();
  });

  it('says a new item fills in only when its name is in the shared catalog (#2223)', () => {
    add('daily');
    expect(screen.getByText('Type a name. If it’s in the shared catalog, the rest fills in.')).toBeInTheDocument();
  });

  it('asks for a day type on a workout dose only while none is ticked (#2223)', async () => {
    add('workout');
    // Lift day starts ticked, so there's nothing to ask for.
    expect(screen.queryByText('Pick at least one.')).toBeNull();
    await user.click(screen.getByRole('checkbox', { name: 'Lift day' }));
    expect(screen.getByText('Pick at least one.')).toBeInTheDocument();
    await user.click(screen.getByRole('checkbox', { name: 'Rest day' }));
    expect(screen.queryByText('Pick at least one.')).toBeNull();
  });

  it('+ Add daily item: every day morning, no day type ticked, active', () => {
    add('daily');
    expect(field(/^Slot/)).toHaveValue('am');
    expect(screen.getAllByRole('checkbox').every((c) => !(c as HTMLInputElement).checked)).toBe(true);
    expect(screen.getByText('None ticked = every day.')).toBeInTheDocument();
    expect(field('Status')).toHaveValue('active');
  });

  it('+ Add a pending item: the daily preset with status Pending', () => {
    add('pending');
    expect(field(/^Slot/)).toHaveValue('am');
    expect(field('Status')).toHaveValue('pending');
  });

  // #1884: the helper text named "How you take it", but the detail panel shows links under "Where to buy".
  it('says product links show under the detail panel’s Where to buy heading', () => {
    add('pending');
    expect(screen.getByRole('group', { name: /^Product links/ })).toHaveTextContent(
      '(where you buy it; shown under “Where to buy”)',
    );
  });

  it('Edit: titled for the item, filled from it, with Save and Remove', () => {
    editItem('pre-x');
    expect(screen.getByRole('heading', { name: 'Edit Nutricost Pre-X' })).toBeInTheDocument();
    expect(field('Name')).toHaveValue('Nutricost Pre-X');
    expect(field('Timing')).toHaveValue('30–60 min before');
    expect(screen.getByRole('button', { name: 'Save' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove' })).toBeInTheDocument();
  });

  it('+ Add another time appends a workout row and focuses its amount; the first row can’t be removed alone', async () => {
    add('workout');
    expect(screen.getByRole('button', { name: 'Remove dose 1' })).toBeDisabled();
    await user.click(screen.getByRole('button', { name: '+ Add another time' }));
    expect(screen.getAllByLabelText(/^Amount/)[1]).toHaveFocus();
    expect(screen.getByRole('button', { name: 'Remove dose 1' })).toBeEnabled();
  });

  it('limits the short note to 80 characters', () => {
    add('daily');
    expect(field(/^Short note/)).toHaveAttribute('maxlength', '80');
  });
});

describe('catalog autofill', () => {
  it('fills the empty fields, tags them SUGGESTED, shows the banner and a store-search link row', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    const { dialog } = add('workout');
    await user.type(field('Name'), 'creatine');
    await waitFor(() =>
      expect(status()).toHaveTextContent(
        'Filled 6 fields from the shared catalog; label facts, uses and sources will be attached. Blue fields are suggestions; change anything.',
      ),
    );
    expect(field('Name')).toHaveValue('creatine');
    expect(field(/^Key compound/)).toHaveValue('Creatine monohydrate');
    expect(field(/^Slot/)).toHaveValue('am');
    expect(field(/^Amount/)).toHaveValue('5 g');
    expect(field(/^Typical range/)).toHaveValue('3-5 g');
    expect(field(/^Timing/)).toHaveValue('Anytime or pre-workout');
    expect(within(dialog).getAllByText('SUGGESTED')).toHaveLength(6);
    expect(screen.getByLabelText('Store (link 1)')).toHaveValue('Search Amazon');
    expect(screen.getByLabelText('Web address (link 1)')).toHaveValue('https://www.amazon.com/s?k=creatine');
  });

  it('keeps what the lifter typed when a catalog match arrives later', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    add('workout');
    await user.type(field(/^Amount/), '2 scoops');
    await user.selectOptions(field(/^Slot/), 'post');
    await user.type(field(/^Timing/), 'with food');
    await user.type(field('Name'), 'creatine');
    await filled();
    expect(field(/^Amount/)).toHaveValue('2 scoops');
    expect(field(/^Slot/)).toHaveValue('post');
    expect(field(/^Timing/)).toHaveValue('with food');
    expect(field(/^Key compound/)).toHaveValue('Creatine monohydrate');
    expect(screen.getByRole('status')).toHaveTextContent('Filled 3 fields');
  });

  it('tracks the name in the suggested link until the lifter edits it', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    add('daily');
    await user.type(field('Name'), 'creatine');
    await filled();
    await user.type(field('Name'), ' hcl');
    expect(screen.getByLabelText('Web address (link 1)')).toHaveValue('https://www.amazon.com/s?k=creatine%20hcl');
    await user.type(screen.getByLabelText('Store (link 1)'), '!');
    await user.type(field('Name'), ' x');
    expect(screen.getByLabelText('Web address (link 1)')).toHaveValue('https://www.amazon.com/s?k=creatine%20hcl');
  });

  it('says a name with no match is not in the shared catalog, and fills nothing', async () => {
    add('daily');
    await user.type(field('Name'), 'mag');
    expect(await screen.findByText('Not in the shared catalog.')).toBeInTheDocument();
    expect(field(/^Key compound/)).toHaveValue('');
    expect(screen.queryByText('SUGGESTED')).toBeNull();
  });

  it('on an edit, fills only empty fields and never re-slots', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([{ ...CREATINE, suggestedSlot: 'pm' }]);
    editItem('glycine');
    // Glycine already has a key compound, timing and slot; its dose has no amount.
    await user.clear(field('Name'));
    await user.type(field('Name'), 'creatine');
    await filled();
    expect(field(/^Amount/)).toHaveValue('5 g');
    expect(field(/^Slot/)).toHaveValue('am');
    expect(field(/^Key compound/)).toHaveValue('Glycine');
    expect(field(/^Timing/)).toHaveValue('With food');
    expect(screen.getByRole('status')).toHaveTextContent('Filled 3 fields');
    expect(screen.getByRole('status')).not.toHaveTextContent('label facts');
  });

  it('drops a field’s SUGGESTED tag once the lifter changes it', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    const { dialog } = add('workout');
    await user.type(field('Name'), 'creatine');
    await filled();
    await user.type(field(/^Timing/), '!');
    expect(within(dialog).getAllByText('SUGGESTED')).toHaveLength(5);
    expect(field(/^Timing/).closest('label')).not.toHaveTextContent('SUGGESTED');
  });

  it('re-slotting into a workout slot ticks the shown day type, so the form can still be saved', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([{ ...CREATINE, suggestedSlot: 'post' }]);
    add('daily');
    await user.type(field('Name'), 'creatine');
    await filled();
    expect(field(/^Slot/)).toHaveValue('post');
    expect(screen.getByRole('checkbox', { name: 'Lift day' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Rest day' })).not.toBeChecked();
  });

  it('looks a name up once, however often the lifter comes back to it', async () => {
    (fetchSupplementCatalog as jest.Mock).mockImplementation(async (q: string) => (q === 'creatine' ? [CREATINE] : []));
    add('daily');
    await user.type(field('Name'), 'creatine');
    await screen.findByText(/^Filled/);
    await user.type(field('Name'), 'x');
    await screen.findByText('Not in the shared catalog.');
    await user.type(field('Name'), '{Backspace}');
    // Wait out the lookup delay, so a second request would have been made by now.
    await act(async () => {
      jest.advanceTimersByTime(400);
    });
    expect((fetchSupplementCatalog as jest.Mock).mock.calls.filter(([q]) => q === 'creatine')).toHaveLength(1);
  });

  it('reports a failed lookup once, says so, shows no suggestion, and still saves', async () => {
    (fetchSupplementCatalog as jest.Mock).mockRejectedValue(new Error('API 503'));
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    add('daily');
    await user.type(field('Name'), 'creatine');
    await waitFor(() => expect(logClientError).toHaveBeenCalledWith('supplements.catalogLookup', expect.any(Error)));
    expect(logClientError).toHaveBeenCalledTimes(1);
    await waitFor(() => expect(status()).toHaveTextContent('Couldn’t reach the shared catalog.'));
    expect(screen.queryByText('SUGGESTED')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createSupplementItem).toHaveBeenCalled());
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).toMatchObject({ name: 'creatine', keyCompound: '' });
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).not.toHaveProperty('catalogKey');
  });
});

describe('saving', () => {
  it('adds through the API with the catalog key, then refreshes and closes', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = add('daily');
    await user.type(field('Name'), 'creatine');
    await filled();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(createSupplementItem).toHaveBeenCalledWith(
      expect.objectContaining({
        name: 'creatine',
        catalogKey: 'creatine-monohydrate',
        status: 'active',
        doses: [{ slot: 'am', amount: '5 g', servings: 1, dayTypes: [] }],
        links: [{ label: 'Search Amazon', url: 'https://www.amazon.com/s?k=creatine' }],
      }),
      '2026-11-21',
    );
    expect(refresh).toHaveBeenCalled();
  });

  it('sends protein per serving as an ingredient, and category, on an add', async () => {
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    add('daily');
    await user.type(field('Name'), 'Whey');
    await user.type(field(/^Protein/), '24');
    await user.type(field(/^Category/), 'Recovery');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createSupplementItem).toHaveBeenCalled());
    expect(createSupplementItem).toHaveBeenCalledWith(
      expect.objectContaining({ category: 'Recovery', ingredients: [{ key: 'protein', amount: 24, unit: 'g' }] }),
      '2026-11-21',
    );
  });

  it('sends manufacturer and purpose on an add, trimmed (#2214)', async () => {
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    add('daily');
    await user.type(field('Name'), 'Zinc');
    await user.type(field('Manufacturer'), ' Thorne ');
    await user.type(field(/^Purpose/), 'Immunity');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createSupplementItem).toHaveBeenCalled());
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).toMatchObject({ manufacturer: 'Thorne', purpose: 'Immunity' });
  });

  it('opens an edit with the item’s manufacturer and purpose, and saves a change to them', async () => {
    (updateSupplementItem as jest.Mock).mockResolvedValue({});
    const glycine = STACK.items.find((i) => i.id === 'glycine') as SupplementItem;
    const { onDismiss } = setup({ kind: 'edit', item: { ...glycine, manufacturer: 'NOW', purpose: 'Sleep' } });
    expect(field('Manufacturer')).toHaveValue('NOW');
    expect(field(/^Purpose/)).toHaveValue('Sleep');
    await user.clear(field(/^Purpose/));
    await user.type(field(/^Purpose/), 'Collagen');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect((updateSupplementItem as jest.Mock).mock.calls[0][1]).toMatchObject({ manufacturer: 'NOW', purpose: 'Collagen' });
  });

  it('an edit never sends a catalog key, even after a name that matches the catalog', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    (updateSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = editItem('glycine');
    await user.clear(field('Name'));
    await user.type(field('Name'), 'creatine');
    await filled();
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect((updateSupplementItem as jest.Mock).mock.calls[0][1]).toMatchObject({ name: 'creatine' });
    expect((updateSupplementItem as jest.Mock).mock.calls[0][1]).not.toHaveProperty('catalogKey');
  });

  it('doesn’t save a match made for an earlier name', async () => {
    // The lookup for the new name never answers, so only the old match could be sent.
    (fetchSupplementCatalog as jest.Mock).mockImplementation((q: string) => (q === 'creatine' ? Promise.resolve([CREATINE]) : new Promise(() => {})));
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    add('daily');
    await user.type(field('Name'), 'creatine');
    await filled();
    await user.type(field('Name'), ' blend');
    expect(status()).toBeEmptyDOMElement();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createSupplementItem).toHaveBeenCalled());
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).toMatchObject({ name: 'creatine blend' });
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).not.toHaveProperty('catalogKey');
  });

  it('a mix’s protein comes from its parts, so it can’t be edited', () => {
    const glycine = STACK.items.find((i) => i.id === 'glycine') as SupplementItem;
    setup({ kind: 'edit', item: { ...glycine, parts: [{ itemId: 'a', name: 'A', ingredients: [] }] } });
    expect(field(/^Protein/)).toBeDisabled();
    expect(screen.getByText('(from its parts)')).toBeInTheDocument();
  });

  it('a mix’s edit form lists its parts and says where Split is (#2341)', () => {
    const glycine = STACK.items.find((i) => i.id === 'glycine') as SupplementItem;
    const parts = ['Quest protein', 'Creatine'].map((name) => ({ itemId: name, name, ingredients: [] }));
    setup({ kind: 'edit', item: { ...glycine, name: 'Shake', parts } });
    const inMix = screen.getByRole('heading', { name: 'In this mix' }).closest('section') as HTMLElement;
    expect(within(inMix).getAllByRole('listitem').map((li) => li.textContent)).toEqual(['Quest protein', 'Creatine']);
    expect(inMix).toHaveTextContent(
      'To get these back as separate items, close this form and choose Done, then tap Shake and choose Split into 2 items.',
    );
  });

  it('a plain item’s edit form has no In this mix', () => {
    setup({ kind: 'edit', item: STACK.items.find((i) => i.id === 'glycine') as SupplementItem });
    expect(screen.queryByRole('heading', { name: 'In this mix' })).toBeNull();
  });

  it('on an add, a blank protein keeps the catalog entry’s ingredients', async () => {
    const whey = { ...CREATINE, key: 'whey', name: 'Whey', aliases: [], ingredients: [{ key: 'protein', amount: 25, unit: 'g' as const }] };
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([whey]);
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    add('daily');
    await user.type(field('Name'), 'whey');
    await filled();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createSupplementItem).toHaveBeenCalledTimes(1));
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).not.toHaveProperty('ingredients');
  });

  it('a typed 0 protein on an add sends no protein', async () => {
    const whey = { ...CREATINE, key: 'whey', name: 'Whey', aliases: [], ingredients: [{ key: 'protein', amount: 25, unit: 'g' as const }] };
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([whey]);
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    add('daily');
    await user.type(field('Name'), 'whey');
    await filled();
    await user.type(field(/^Protein/), '0');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(createSupplementItem).toHaveBeenCalled());
    expect((createSupplementItem as jest.Mock).mock.calls[0][0]).toMatchObject({ ingredients: [] });
  });

  it.each([
    ['a host with no dot', 'https://localhost/x'],
    ['a space', 'https://example.com/my product'],
  ])('won’t send a product link with %s, which the API refuses', async (_what, url) => {
    add('daily');
    await user.type(field('Name'), 'X');
    await user.click(screen.getByRole('button', { name: '+ Add link' }));
    await user.type(screen.getByLabelText('Web address (link 1)'), url);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert')).toHaveTextContent('A product link must be a web address');
    expect(createSupplementItem).not.toHaveBeenCalled();
  });

  it('caps each field at what the API takes', () => {
    add('daily');
    expect(field(/^Category/)).toHaveAttribute('maxLength', '200');
    expect(field(/^Typical range/)).toHaveAttribute('maxLength', '200');
  });

  it('says which field is missing when Add is tapped without a name, beside the button (#2344)', async () => {
    add('daily');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    // In the pinned footer, not the browser's own bubble, which names no field.
    const alert = screen.getByRole('alert');
    expect(alert).toHaveTextContent('Name is required.');
    expect(alert.parentElement).toContainElement(screen.getByRole('button', { name: 'Add' }));
    expect(createSupplementItem).not.toHaveBeenCalled();
    // The field says so, names the message, and takes focus, so a screen reader hears which one.
    const name = screen.getByRole('textbox', { name: 'Name' });
    expect(name).toHaveAttribute('aria-invalid', 'true');
    expect(name).toHaveAccessibleDescription('Name is required.');
    expect(name).toHaveFocus();
    await user.type(name, 'M');
    expect(name).not.toHaveAttribute('aria-invalid');
  });

  it('adds an item with a name and no amount: an amount isn’t required', async () => {
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = add('daily');
    await user.type(field('Name'), 'Zinc citrate');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Added Zinc citrate.'));
    expect(createSupplementItem).toHaveBeenCalledWith(expect.objectContaining({ name: 'Zinc citrate', doses: [expect.objectContaining({ amount: '' })] }), '2026-11-21');
  });

  it('won’t send a workout dose with no day type', async () => {
    add('workout');
    await user.type(field('Name'), 'X');
    await user.click(screen.getByRole('checkbox', { name: 'Lift day' }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Pick at least one day type');
    expect(createSupplementItem).not.toHaveBeenCalled();
  });

  it('saves an edit with PATCH, then closes everything', async () => {
    (updateSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = editItem('glycine');
    await user.type(field(/^Category/), 'Sleep');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(updateSupplementItem).toHaveBeenCalledWith('glycine', expect.objectContaining({ name: 'Glycine', category: 'Sleep' }), '2026-11-21');
    expect(refresh).toHaveBeenCalled();
  });

  it('Remove asks again, then removes', async () => {
    (removeSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = editItem('glycine');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    expect(removeSupplementItem).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Tap again to remove' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(removeSupplementItem).toHaveBeenCalledWith('glycine', '2026-11-21');
  });

  it('Cancel goes back, × closes everything', async () => {
    const { onCancel, onDismiss } = editItem('glycine');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(onCancel).toHaveBeenCalled();
  });
});

describe('write failures', () => {
  const boom = new Error('API 500');

  it('add: logs, says so, and keeps the input', async () => {
    (createSupplementItem as jest.Mock).mockRejectedValue(boom);
    const { onDismiss } = add('daily');
    await user.type(field('Name'), 'Whey');
    await user.type(field(/^Short note/), 'in milk');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t add');
    expect(logClientError).toHaveBeenCalledWith('supplements.addItem', boom, undefined);
    expect(field('Name')).toHaveValue('Whey');
    expect(field(/^Short note/)).toHaveValue('in milk');
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Add' })).toBeEnabled();
  });

  it('edit: logs, says so, and keeps the input', async () => {
    (updateSupplementItem as jest.Mock).mockRejectedValue(boom);
    const { onDismiss } = editItem('glycine');
    await user.type(field(/^Category/), 'Sleep');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save');
    expect(logClientError).toHaveBeenCalledWith('supplements.editItem', boom, { itemId: 'glycine' });
    expect(field(/^Category/)).toHaveValue('Sleep');
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('remove: logs, says so, and keeps the form', async () => {
    (removeSupplementItem as jest.Mock).mockRejectedValue(boom);
    const { onDismiss } = editItem('glycine');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Tap again to remove' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t remove');
    expect(logClientError).toHaveBeenCalledWith('supplements.removeItem', boom, { itemId: 'glycine' });
    expect(field('Name')).toHaveValue('Glycine');
    expect(onDismiss).not.toHaveBeenCalled();
  });
});

describe('Replace with… (#1411)', () => {
  const caffeine = (amount: number): SupplementCatalogEntry => ({
    ...CREATINE,
    key: 'caffeine',
    name: 'Caffeine',
    aliases: [],
    suggestedSlot: 'pre',
    ingredients: [{ key: 'caffeine', amount, unit: 'mg' }],
  });
  const replace = (id: string) => setup({ kind: 'replace', item: STACK.items.find((i) => i.id === id) as SupplementItem });
  const typeName = async (name: string) => {
    await user.click(field('Name'));
    await user.paste(name);
    await screen.findByText(/Filled \d+ fields? from the shared catalog/);
  };
  const group = () => screen.getByRole('group', { name: 'Replace what you already take?' });
  const row = (name: string) => within(group()).getByRole('checkbox', { name: new RegExp(`^${name}`) });

  beforeEach(() => {
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    (setSupplementStatus as jest.Mock).mockResolvedValue({});
    (removeSupplementItems as jest.Mock).mockResolvedValue({});
  });

  it('opens the Add form on the item’s first dose slot and day types, listing the item being replaced', () => {
    replace('pre-x');
    expect(screen.getByRole('heading', { name: 'Add supplement' })).toBeInTheDocument();
    expect(field(/^Slot/)).toHaveValue('pre');
    expect(screen.getByRole('checkbox', { name: 'Lift day' })).toBeChecked();
    expect(screen.getByRole('checkbox', { name: 'Rest day' })).not.toBeChecked();
    expect(row('Nutricost Pre-X')).toBeChecked();
    expect(within(group()).getByText('SAME SLOT')).toBeInTheDocument();
    expect(within(group()).getByText('You chose to replace this')).toBeInTheDocument();
    expect(screen.getByRole('radio', { name: /Move them to Pending/ })).toBeChecked();
  });

  it('pre-selects only same-slot overlaps it supplies at least as much of, same-slot ones first', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    add('workout');
    // No match yet, nothing shared: no group.
    expect(screen.queryByRole('group', { name: 'Replace what you already take?' })).not.toBeInTheDocument();
    await typeName('Caffeine');
    const boxes = within(group()).getAllByRole('checkbox');
    expect(boxes.map((b) => b.closest('label')?.querySelector('strong')?.textContent)).toEqual(['Nutricost Pre-X', 'EVL Trans4orm']);
    expect(row('Nutricost Pre-X')).toBeChecked();
    expect(row('EVL Trans4orm')).not.toBeChecked();
    expect(within(group()).getAllByText('SAME SLOT')).toHaveLength(1);
    expect(within(group()).getByText('Shares caffeine (300 mg now; 400 mg in this)')).toBeInTheDocument();
  });

  it('leaves a same-slot overlap unticked when it supplies less than the stack already has', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(100)]);
    add('workout');
    await typeName('Caffeine');
    expect(row('Nutricost Pre-X')).not.toBeChecked();
    expect(within(group()).getAllByText('SAME SLOT')).toHaveLength(1);
  });

  it('Move them to Pending (the default) adds, then marks the ticked items pending', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    const { onDismiss } = replace('pre-x');
    await typeName('Caffeine');
    await user.click(row('EVL Trans4orm'));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(createSupplementItem).toHaveBeenCalledTimes(1);
    expect(setSupplementStatus).toHaveBeenCalledWith(['pre-x', 'trans4orm'], 'pending', '2026-11-21');
    expect(removeSupplementItems).not.toHaveBeenCalled();
  });

  it('Remove them removes the ticked item instead', async () => {
    const { onDismiss } = replace('pre-x');
    await user.click(screen.getByRole('radio', { name: /Remove them/ }));
    await user.click(field('Name'));
    await user.paste('Pre-Y');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(removeSupplementItems).toHaveBeenCalledWith(['pre-x'], '2026-11-21');
    expect(removeSupplementItem).not.toHaveBeenCalled();
    expect(setSupplementStatus).not.toHaveBeenCalled();
  });

  it('an untick keeps the item out of the replacement', async () => {
    const { onDismiss } = replace('pre-x');
    await user.click(row('Nutricost Pre-X'));
    await user.click(field('Name'));
    await user.paste('Pre-Y');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(setSupplementStatus).not.toHaveBeenCalled();
    expect(removeSupplementItems).not.toHaveBeenCalled();
  });

  it('a failed add is logged, keeps the input, and replaces nothing', async () => {
    (createSupplementItem as jest.Mock).mockRejectedValue(new Error('down'));
    const { onDismiss } = replace('pre-x');
    await user.click(field('Name'));
    await user.paste('Pre-Y');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('What you entered is still here');
    expect(logClientError).toHaveBeenCalledWith('supplements.addItem', expect.any(Error), undefined);
    expect(field('Name')).toHaveValue('Pre-Y');
    expect(setSupplementStatus).not.toHaveBeenCalled();
    expect(onDismiss).not.toHaveBeenCalled();
  });

  it('says so when the add worked but the replacement failed, and Try again does not add twice', async () => {
    (setSupplementStatus as jest.Mock).mockRejectedValueOnce(new Error('down'));
    const { onDismiss } = replace('pre-x');
    await user.click(field('Name'));
    await user.paste('Pre-Y');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Added Pre-Y, but couldn’t move the items it replaces');
    expect(logClientError).toHaveBeenCalledWith('supplements.replaceItems', expect.any(Error), { items: 1, how: 'pending' });
    expect(onDismiss).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Try again' })).toHaveFocus();
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Added Pre-Y; moved 1 item to Pending.'));
    expect(createSupplementItem).toHaveBeenCalledTimes(1);
    expect(setSupplementStatus).toHaveBeenCalledTimes(2);
  });

  it('Remove them with two ticked removes both in one call, and says how many', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    const { onDismiss } = replace('pre-x');
    await typeName('Caffeine');
    await user.click(row('EVL Trans4orm'));
    await user.click(screen.getByRole('radio', { name: /Remove them/ }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Added Caffeine; removed 2 items.'));
    expect((removeSupplementItems as jest.Mock).mock.calls).toEqual([[['pre-x', 'trans4orm'], '2026-11-21']]);
    expect(removeSupplementItem).not.toHaveBeenCalled();
  });

  it('after a remove fails, Try again sends every replaced item again, since none were removed', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    (removeSupplementItems as jest.Mock).mockRejectedValueOnce(new Error('down'));
    const { onDismiss } = replace('pre-x');
    await typeName('Caffeine');
    await user.click(row('EVL Trans4orm'));
    await user.click(screen.getByRole('radio', { name: /Remove them/ }));
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('couldn’t remove the items it replaces. None of them changed');
    expect(logClientError).toHaveBeenCalledWith('supplements.replaceItems', expect.any(Error), { items: 2, how: 'remove' });
    await user.click(screen.getByRole('button', { name: 'Try again' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Added Caffeine; removed 2 items.'));
    expect((removeSupplementItems as jest.Mock).mock.calls).toEqual([
      [['pre-x', 'trans4orm'], '2026-11-21'],
      [['pre-x', 'trans4orm'], '2026-11-21'],
    ]);
    expect(removeSupplementItem).not.toHaveBeenCalled();
    expect(createSupplementItem).toHaveBeenCalledTimes(1);
  });

  it('locks Close and Esc while the add and its replacement are in flight', async () => {
    let finish: (v: unknown) => void = () => {};
    (createSupplementItem as jest.Mock).mockReturnValue(new Promise((r) => (finish = r)));
    const { onDismiss, onCancel, dialog } = replace('pre-x');
    await user.click(field('Name'));
    await user.paste('Pre-Y');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    expect(dialog).toHaveAttribute('aria-busy', 'true');
    expect(screen.getByRole('button', { name: 'Close' })).toBeDisabled();
    const esc = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    expect(onDismiss).not.toHaveBeenCalled();
    expect(onCancel).not.toHaveBeenCalled();
    await act(async () => finish({}));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
  });

  it('keeps the replaced item’s slot when a catalog match suggests another', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    replace('pre-x');
    await typeName('Creatine');
    expect(field(/^Slot/)).toHaveValue('pre');
  });

  it('marks the replaced item SAME SLOT only while the new one shares its slot', async () => {
    replace('trans4orm');
    expect(field(/^Slot/)).toHaveValue('am');
    expect(within(group()).getByText('SAME SLOT')).toBeInTheDocument();
    await user.selectOptions(field(/^Slot/), 'pm');
    expect(within(group()).queryByText('SAME SLOT')).not.toBeInTheDocument();
    expect(row('EVL Trans4orm')).toBeChecked();
  });

  it('ticks nothing for an item added as pending, though it would replace a same-slot one', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    add('workout');
    await user.selectOptions(field(/^Status/), 'pending');
    await typeName('Caffeine');
    expect(row('Nutricost Pre-X')).not.toBeChecked();
    expect(within(group()).getAllByText('SAME SLOT')).toHaveLength(1);
  });

  it('lists same-slot overlaps first whatever order the stack is in', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    const reordered = { ...STACK, items: [...STACK.items].reverse() };
    render(<SupplementForm stack={reordered} mode={{ kind: 'add', preset: 'workout' }} dayTypeId="lift" onCancel={jest.fn()} onDismiss={jest.fn()} />);
    await typeName('Caffeine');
    const boxes = within(group()).getAllByRole('checkbox');
    expect(boxes.map((b) => b.closest('label')?.querySelector('strong')?.textContent)).toEqual(['Nutricost Pre-X', 'EVL Trans4orm']);
  });

  it('never offers to replace an item that arrived on the stack after the form opened', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([caffeine(400)]);
    const mode: FormMode = { kind: 'add', preset: 'workout' };
    const props = { mode, dayTypeId: 'lift', onCancel: jest.fn(), onDismiss: jest.fn() };
    const { rerender } = render(<SupplementForm stack={STACK} {...props} />);
    await typeName('Caffeine');
    const arrived = { ...(STACK.items[0] as SupplementItem), id: 'just-added', name: 'Caffeine (just added)' };
    rerender(<SupplementForm stack={{ ...STACK, items: [...STACK.items, arrived] }} {...props} />);
    expect(within(group()).queryByRole('checkbox', { name: /^Caffeine \(just added\)/ })).not.toBeInTheDocument();
    expect(row('Nutricost Pre-X')).toBeInTheDocument();
  });
});

describe('what closing the form announces', () => {
  it('an add says what was added', async () => {
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = add('daily');
    await user.click(field('Name'));
    await user.paste('Glycine 2');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Added Glycine 2.'));
  });

  it('an edit says it saved', async () => {
    (updateSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = editItem('glycine');
    await user.click(screen.getByRole('button', { name: 'Save' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Saved Glycine.'));
  });

  it('a remove says it removed', async () => {
    (removeSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = editItem('glycine');
    await user.click(screen.getByRole('button', { name: 'Remove' }));
    await user.click(screen.getByRole('button', { name: 'Tap again to remove' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalledWith('Removed Glycine.'));
  });

  it('× says nothing', async () => {
    const { onDismiss } = editItem('glycine');
    await user.click(screen.getByRole('button', { name: 'Close' }));
    expect(onDismiss).toHaveBeenCalledWith();
  });
});

describe('tiers 2 and 3: product label and AI suggestion (#1381)', () => {
  const LABEL = {
    name: 'Zorblax Powder',
    keyCompound: 'Zorblaxine',
    suggestedDose: '1 scoop',
    timing: '',
    suggestedSlot: 'all',
    typicalRange: '',
    ingredients: [{ key: 'zorblaxine', amount: 5, unit: 'g' }],
    productType: 'Botanical',
    sources: [{ label: 'NIH Dietary Supplement Label Database', url: 'https://dsld.od.nih.gov/label/1' }],
  };
  const AI = { ...LABEL, keyCompound: 'AI compound', sources: [{ label: 'Example', url: 'https://example.org/z' }] };
  const aiButton = () => screen.queryByRole('button', { name: 'Suggest with AI' });

  it('says the shared catalog filled the form, and offers no AI button, when the catalog matches', async () => {
    (fetchSupplementCatalog as jest.Mock).mockResolvedValue([CREATINE]);
    add('daily');
    await user.type(field('Name'), 'creatine');
    await waitFor(() => expect(status()).toHaveTextContent('from the shared catalog'));
    expect(fetchSupplementLabelLookup).not.toHaveBeenCalled();
    expect(aiButton()).toBeNull();
  });

  it('after a catalog miss, fills from a product label, says so, links the label, and offers no AI button', async () => {
    (fetchSupplementLabelLookup as jest.Mock).mockResolvedValue({ status: 'ready', suggestions: [LABEL] });
    add('daily');
    await user.type(field('Name'), 'zorblax');
    expect(await screen.findByText(/from a product label/)).toBeInTheDocument();
    expect(field(/^Key compound/)).toHaveValue('Zorblaxine');
    expect(field(/^Amount/)).toHaveValue('1 scoop');
    expect(screen.getByRole('link', { name: 'NIH Dietary Supplement Label Database' })).toHaveAttribute('href', 'https://dsld.od.nih.gov/label/1');
    expect(screen.queryByText('AI · unverified')).toBeNull();
    expect(aiButton()).toBeNull();
  });

  it('saves a label suggestion with its ingredients, verified and with no catalog key', async () => {
    (fetchSupplementLabelLookup as jest.Mock).mockResolvedValue({ status: 'ready', suggestions: [LABEL] });
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = add('daily');
    await user.type(field('Name'), 'zorblax');
    await screen.findByText(/from a product label/);
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    const body = (createSupplementItem as jest.Mock).mock.calls[0]?.[0] as Record<string, unknown>;
    expect(body.ingredients).toEqual([{ key: 'zorblaxine', amount: 5, unit: 'g' }]);
    expect(body).not.toHaveProperty('catalogKey');
    expect(body).not.toHaveProperty('unverified');
  });

  it.each([
    ['no label matches', { status: 'none' }, 'No matching product label either.'],
    ['the label database is down', { status: 'unavailable' }, 'The product label database didn’t answer.'],
    ['the lifter has used this hour’s label lookups', { status: 'limited', retryAfterMinutes: 5 }, 'Product label lookups are paused for 5 minutes.'],
    ['the label lookups resume in a minute', { status: 'limited', retryAfterMinutes: 1 }, 'Product label lookups are paused for 1 minute.'],
  ])('offers Suggest with AI only once the catalog and %s', async (_label, answer, message) => {
    (fetchSupplementLabelLookup as jest.Mock).mockResolvedValue(answer);
    add('daily');
    expect(aiButton()).toBeNull();
    await user.type(field('Name'), 'zorblax');
    expect(await screen.findByRole('button', { name: 'Suggest with AI' })).toBeEnabled();
    expect(status()).toHaveTextContent(message);
    expect(fetchSupplementAiSuggestion).not.toHaveBeenCalled();
  });

  it('offers Suggest with AI when the label lookup request itself fails, and logs it', async () => {
    (fetchSupplementLabelLookup as jest.Mock).mockRejectedValue(new Error('network'));
    add('daily');
    await user.type(field('Name'), 'zorblax');
    expect(await screen.findByRole('button', { name: 'Suggest with AI' })).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('supplements.labelLookup', expect.any(Error));
  });

  it('never offers it on an edit', async () => {
    editItem(STACK.items[0]?.id ?? '');
    await user.type(field('Name'), ' x');
    await screen.findByText('Not in the shared catalog.');
    expect(aiButton()).toBeNull();
    expect(fetchSupplementLabelLookup).not.toHaveBeenCalled();
  });

  it('fills from the AI with the "AI · unverified" tag and purple banner, and saves the item unverified', async () => {
    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue({ status: 'ready', provider: 'Anthropic (test)', suggestion: AI });
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { dialog, onDismiss } = add('daily');
    await user.type(field('Name'), 'zorblax');
    await user.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    expect(await screen.findByText(/from an AI suggestion/)).toHaveTextContent('isn’t counted in totals until you press Confirm');
    expect(fetchSupplementAiSuggestion).toHaveBeenCalledWith('zorblax');
    expect(field(/^Key compound/)).toHaveValue('AI compound');
    expect(within(dialog).getAllByText('AI · unverified').length).toBeGreaterThan(0);
    // Only the store-search link keeps the blue tag: it's the app's own suggestion, not the AI's.
    expect(within(dialog).getAllByText('SUGGESTED')).toHaveLength(1);
    expect(aiButton()).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(createSupplementItem).toHaveBeenCalledWith(
      expect.objectContaining({ unverified: true, ingredients: [{ key: 'zorblaxine', amount: 5, unit: 'g' }] }),
      '2026-11-21',
    );
  });

  it.each([
    [{ status: 'off' }, 'AI suggestions aren’t turned on.'],
    [{ status: 'none' }, 'The AI had no suggestion for this name.'],
    [{ status: 'limited', retryAfterMinutes: 12 }, 'You’ve used this hour’s AI suggestions; try again in 12 minutes.'],
    [{ status: 'unavailable', reason: 'timeout' }, 'AI suggestions aren’t available right now.'],
  ])('says what happened when the AI answers %j, and fills nothing', async (answer, message) => {
    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue(answer);
    add('daily');
    await user.type(field('Name'), 'zorblax');
    await user.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(field(/^Key compound/)).toHaveValue('');
  });

  it('reports a failed AI request through logClientError', async () => {
    (fetchSupplementAiSuggestion as jest.Mock).mockRejectedValue(new Error('boom'));
    add('daily');
    await user.type(field('Name'), 'zorblax');
    await user.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    expect(await screen.findByText('AI suggestions aren’t available right now.')).toBeInTheDocument();
    expect(logClientError).toHaveBeenCalledWith('supplements.aiSuggestion', expect.any(Error));
  });

  const aiReady = (suggestion = AI) => ({ status: 'ready', provider: 'Anthropic (test)', suggestion });
  const askAi = async (name = 'zorblax') => {
    await user.type(field('Name'), name);
    await user.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    await screen.findByText(/from an AI suggestion/);
  };
  const sent = () => (createSupplementItem as jest.Mock).mock.calls[0]?.[0] as Record<string, unknown>;
  const tag = (label: RegExp) => field(label).closest('label');

  it('doesn’t offer Suggest with AI while the product label lookup is still out', async () => {
    (fetchSupplementLabelLookup as jest.Mock).mockReturnValue(new Promise(() => {}));
    add('daily');
    await user.type(field('Name'), 'zorblax');
    await screen.findByText('Not in the shared catalog.');
    await waitFor(() => expect(fetchSupplementLabelLookup).toHaveBeenCalledWith('zorblax'));
    expect(aiButton()).toBeNull();
  });

  it('goes on to the product label when the catalog lookup fails', async () => {
    (fetchSupplementCatalog as jest.Mock).mockRejectedValue(new Error('API 503'));
    (fetchSupplementLabelLookup as jest.Mock).mockResolvedValue({ status: 'ready', suggestions: [LABEL] });
    add('daily');
    await user.type(field('Name'), 'zorblax');
    expect(await screen.findByText(/from a product label/)).toBeInTheDocument();
    expect(field(/^Key compound/)).toHaveValue('Zorblaxine');
  });

  it('offers Suggest with AI after a failed catalog lookup and no label', async () => {
    (fetchSupplementCatalog as jest.Mock).mockRejectedValue(new Error('API 503'));
    add('daily');
    await user.type(field('Name'), 'zorblax');
    expect(await screen.findByRole('button', { name: 'Suggest with AI' })).toBeInTheDocument();
    expect(status()).toHaveTextContent('Couldn’t reach the shared catalog. No matching product label.');
  });

  it('asks the label database about a name once, however often the lifter comes back to it', async () => {
    add('daily');
    await user.type(field('Name'), 'zorblax');
    await screen.findByRole('button', { name: 'Suggest with AI' });
    await user.type(field('Name'), 'x');
    await waitFor(() => expect(fetchSupplementLabelLookup).toHaveBeenCalledWith('zorblaxx'));
    await user.type(field('Name'), '{Backspace}');
    await screen.findByRole('button', { name: 'Suggest with AI' });
    expect((fetchSupplementLabelLookup as jest.Mock).mock.calls.filter(([q]) => q === 'zorblax')).toHaveLength(1);
  });

  it('asks again about a name whose label lookup was paused, rather than keeping the pause', async () => {
    (fetchSupplementLabelLookup as jest.Mock).mockResolvedValue({ status: 'limited', retryAfterMinutes: 5 });
    add('daily');
    await user.type(field('Name'), 'zorblax');
    await screen.findByRole('button', { name: 'Suggest with AI' });
    await user.type(field('Name'), 'x');
    await waitFor(() => expect(fetchSupplementLabelLookup).toHaveBeenCalledWith('zorblaxx'));
    await user.type(field('Name'), '{Backspace}');
    await waitFor(() => expect((fetchSupplementLabelLookup as jest.Mock).mock.calls.filter(([q]) => q === 'zorblax')).toHaveLength(2));
  });

  it('says it is asking while the AI answers, takes no second press, then focuses the banner in the same live region', async () => {
    let answer: (v: unknown) => void = () => {};
    (fetchSupplementAiSuggestion as jest.Mock).mockReturnValue(new Promise((r) => (answer = r)));
    add('daily');
    await user.type(field('Name'), 'zorblax');
    const button = await screen.findByRole('button', { name: 'Suggest with AI' });
    const region = status();
    await user.click(button);
    expect(region).toHaveTextContent('Asking the AI…');
    expect(button).toHaveAttribute('aria-disabled', 'true');
    await user.click(button);
    expect(fetchSupplementAiSuggestion).toHaveBeenCalledTimes(1);
    await act(async () => answer(aiReady()));
    expect(status()).toBe(region);
    expect(region).not.toHaveTextContent('Asking the AI');
    expect(within(region).getByText(/from an AI suggestion/)).toHaveFocus();
  });

  it('leaves focus where the lifter moved it while the AI answered', async () => {
    let answer: (v: unknown) => void = () => {};
    (fetchSupplementAiSuggestion as jest.Mock).mockReturnValue(new Promise((r) => (answer = r)));
    add('daily');
    await user.type(field('Name'), 'zorblax');
    await user.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    await user.click(field(/^Short note/));
    await act(async () => answer(aiReady()));
    await screen.findByText(/from an AI suggestion/);
    expect(field(/^Short note/)).toHaveFocus();
  });

  it('drops an AI answer that arrives after the name changed: the new name’s catalog fill stays and nothing AI is saved', async () => {
    let answer: (v: unknown) => void = () => {};
    (fetchSupplementAiSuggestion as jest.Mock).mockReturnValue(new Promise((r) => (answer = r)));
    (fetchSupplementCatalog as jest.Mock).mockImplementation(async (q: string) => (q === 'creatine' ? [CREATINE] : []));
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { dialog, onDismiss } = add('daily');
    await user.type(field('Name'), 'zorblax');
    await user.click(await screen.findByRole('button', { name: 'Suggest with AI' }));
    await user.clear(field('Name'));
    await user.type(field('Name'), 'creatine');
    await filled();
    await act(async () => answer(aiReady()));
    expect(field(/^Key compound/)).toHaveValue('Creatine monohydrate');
    expect(within(dialog).queryByText('AI · unverified')).toBeNull();
    expect(status()).not.toHaveTextContent('an AI suggestion');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(sent()).toMatchObject({ name: 'creatine', catalogKey: 'creatine-monohydrate', keyCompound: 'Creatine monohydrate' });
    expect(sent()).not.toHaveProperty('unverified');
  });

  it('takes back what the AI filled when the name changes, so no AI value is saved as verified', async () => {
    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue(aiReady());
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { dialog, onDismiss } = add('daily');
    const amountBefore = (field(/^Amount/) as HTMLInputElement).value;
    await askAi();
    expect(field(/^Key compound/)).toHaveValue('AI compound');
    expect(field(/^Slot/)).toHaveValue('all');
    await user.type(field('Name'), 'z');
    expect(field(/^Key compound/)).toHaveValue('');
    expect(field(/^Amount/)).toHaveValue(amountBefore);
    expect(field(/^Slot/)).toHaveValue('am');
    expect(within(dialog).queryByText('AI · unverified')).toBeNull();
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    expect(sent()).toMatchObject({ name: 'zorblaxz', keyCompound: '', doses: [{ slot: 'am', amount: amountBefore, servings: 1, dayTypes: [] }] });
    expect(sent()).not.toHaveProperty('unverified');
    expect(sent()).not.toHaveProperty('ingredients');
  });

  it('tags only the fields the AI filled, not one left over from an earlier catalog fill', async () => {
    (fetchSupplementCatalog as jest.Mock).mockImplementation(async (q: string) => (q === 'creatine' ? [CREATINE] : []));
    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue(aiReady());
    add('daily');
    await user.type(field('Name'), 'creatine');
    await filled();
    await askAi(' zorb');
    // The AI suggested no timing, so the catalog's stays, still blue.
    expect(field(/^Timing/)).toHaveValue('Anytime or pre-workout');
    expect(tag(/^Timing/)).toHaveTextContent('SUGGESTED');
    expect(tag(/^Timing/)).not.toHaveTextContent('AI · unverified');
    expect(tag(/^Key compound/)).toHaveTextContent('AI · unverified');
    expect(tag(/^Key compound/)).not.toHaveTextContent('SUGGESTED');
  });

  it('a field the lifter changes after an AI fill is theirs, and the item still saves unverified', async () => {
    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue(aiReady());
    (createSupplementItem as jest.Mock).mockResolvedValue({});
    const { onDismiss } = add('daily');
    await askAi();
    await user.type(field(/^Key compound/), '!');
    expect(tag(/^Key compound/)).not.toHaveTextContent('AI · unverified');
    expect(tag(/^Amount/)).toHaveTextContent('AI · unverified');
    await user.click(screen.getByRole('button', { name: 'Add' }));
    await waitFor(() => expect(onDismiss).toHaveBeenCalled());
    // The AI's ingredients and amount are still in it, so it isn't counted until confirmed.
    expect(sent()).toMatchObject({ keyCompound: 'AI compound!', unverified: true, ingredients: [{ key: 'zorblaxine', amount: 5, unit: 'g' }] });
  });

  it('a changed name keeps what the lifter changed after an AI fill and takes back the rest', async () => {
    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue(aiReady());
    add('daily');
    await askAi();
    await user.type(field(/^Key compound/), '!');
    await user.type(field('Name'), 'z');
    expect(field(/^Key compound/)).toHaveValue('AI compound!');
    expect(field(/^Amount/)).toHaveValue('');
  });

  it('never ticks a same-slot item to replace for an AI suggestion, as it would for a product label', async () => {
    const caffeine = { ...AI, suggestedSlot: 'pre', ingredients: [{ key: 'caffeine', amount: 400, unit: 'mg' }] };
    const preX = () => within(screen.getByRole('group', { name: 'Replace what you already take?' })).getByRole('checkbox', { name: /^Nutricost Pre-X/ });
    (fetchSupplementLabelLookup as jest.Mock).mockResolvedValueOnce({ status: 'ready', suggestions: [caffeine] });
    add('workout');
    await user.type(field('Name'), 'zorblax');
    await screen.findByText(/from a product label/);
    expect(preX()).toBeChecked();
    cleanup();

    (fetchSupplementAiSuggestion as jest.Mock).mockResolvedValue(aiReady(caffeine));
    add('workout');
    await askAi();
    expect(preX()).not.toBeChecked();
  });

  it('the Edit form of an unverified item says it isn’t counted until confirmed; a verified one says nothing', () => {
    const note = 'AI suggestion, not counted until you confirm it in the details.';
    const glycine = STACK.items.find((i) => i.id === 'glycine') as SupplementItem;
    setup({ kind: 'edit', item: { ...glycine, unverified: true } });
    expect(screen.getByText(note)).toBeInTheDocument();
    cleanup();
    editItem('glycine');
    expect(screen.queryByText(note)).toBeNull();
  });
});
