import { fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@/lib/__tests__/fastUserEvent';
import { STACK, dose, item } from '@lifting-logbook/view-models/test-support/supplementsTestStack';
import type { Stack } from '@lifting-logbook/view-models/supplements';
import SupplementsView from './SupplementsView';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({
  updateSupplementItem: jest.fn(),
  createSupplementItem: jest.fn(),
  removeSupplementItem: jest.fn().mockResolvedValue({}),
  removeSupplementItems: jest.fn().mockResolvedValue({}),
  fetchSupplementCatalog: jest.fn().mockResolvedValue([]),
  moveSupplementDoses: jest.fn().mockResolvedValue({}),
  setSupplementStatus: jest.fn().mockResolvedValue({}),
  createSupplementMix: jest.fn().mockResolvedValue({}),
  addToSupplementMix: jest.fn().mockResolvedValue({}),
  splitSupplementMix: jest.fn().mockResolvedValue({}),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

import { addToSupplementMix, createSupplementMix, moveSupplementDoses, removeSupplementItem, removeSupplementItems, setSupplementStatus } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';

const DATE = expect.stringMatching(/^\d{4}-\d{2}-\d{2}$/);
const escape = (s: string) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
/** The checkbox for an item's row; `slot` picks one row of an item that has several. */
const checkbox = (name: string, slot?: string) =>
  screen.getByRole('checkbox', { name: new RegExp(`^Select ${escape(name)}${slot ? `, ${escape(slot)}$` : '(, |$)'}`) });
const tick = (name: string, slot?: string) => user.click(checkbox(name, slot));
const bar = () => screen.getByRole('region', { name: 'Selected items' });
const announcement = () => screen.getByTestId('supp-announcement');
/**
 * Waits for a write to settle, by what it announces. A click returns while the write it starts is
 * still settling (#2420), so check what the write changes after this or inside a `waitFor`.
 */
const announced = (text: string) => waitFor(() => expect(announcement()).toHaveTextContent(text));
const barGone = () => waitFor(() => expect(screen.queryByRole('region', { name: 'Selected items' })).toBeNull());
/** The error a failed write shows, once the write has settled. */
const failure = (where: HTMLElement) => within(where).findByRole('alert');

async function enterEditMode(stack: Stack = STACK) {
  const view = render(<SupplementsView stack={stack} />);
  await user.click(screen.getByRole('button', { name: 'Edit stack' }));
  return view;
}

let user: ReturnType<typeof userEvent.setup>;
beforeEach(() => {
  jest.clearAllMocks();
  user = userEvent.setup();
});

describe('Edit stack mode', () => {
  it('swaps Edit stack for Done, shows the banner, and gives every row a checkbox and Edit', async () => {
    await enterEditMode();
    expect(screen.queryByRole('button', { name: 'Edit stack' })).toBeNull();
    expect(screen.getByRole('button', { name: 'Done' })).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Editing: tap any item to change it, or tick several');
    expect(screen.getByRole('checkbox', { name: 'Select Nutricost Pre-X, Pre-workout' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Edit Nutricost Pre-X' })).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select Magnesium glycinate, Night' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Done' }));
    expect(screen.queryByRole('checkbox')).toBeNull();
    expect(screen.getByRole('button', { name: 'Edit stack' })).toBeInTheDocument();
  });

  it('names the slot on each checkbox of an item with rows in two slots, and not on a pending row', async () => {
    await enterEditMode();
    expect(checkbox('Creatine monohydrate', 'Pre-workout')).toBeInTheDocument();
    expect(checkbox('Creatine monohydrate', 'Throughout the day')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Select Hydrolyzed collagen peptides' })).toBeInTheDocument();
  });

  it('opens the form, not the detail panel, when a row or its Edit button is tapped', async () => {
    await enterEditMode();
    await user.click(screen.getAllByRole('button', { name: /Quest protein/ })[0]);
    expect(screen.getByRole('dialog', { name: 'Edit Quest protein (vanilla milkshake)' })).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    await user.click(screen.getByRole('button', { name: 'Edit Nutricost Pre-X' }));
    expect(screen.getByRole('dialog', { name: 'Edit Nutricost Pre-X' })).toBeInTheDocument();
  });

  it('Cancel on the form returns focus to the row’s Edit button, since no panel is open', async () => {
    await enterEditMode();
    const edit = screen.getByRole('button', { name: 'Edit Nutricost Pre-X' });
    await user.click(edit);
    await user.click(screen.getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(edit).toHaveFocus();
  });

  it('opens Pending, with a Start button on each pending row, and its toggle disabled', async () => {
    await enterEditMode();
    const pending = screen.getByRole('region', { name: 'Pending' });
    expect(within(pending).getByText('Hydrolyzed collagen peptides')).toBeInTheDocument();
    expect(within(pending).getByRole('button', { name: 'Start Hydrolyzed collagen peptides' })).toBeInTheDocument();
    expect(within(pending).getByRole('button', { name: /Pending · 1/ })).toBeDisabled();
    expect(screen.queryByRole('button', { name: 'Start Nutricost Pre-X' })).toBeNull();
  });

  it('shows no bulk bar until a row is ticked, then counts the selection and Clear empties it', async () => {
    await enterEditMode();
    expect(screen.queryByRole('region', { name: 'Selected items' })).toBeNull();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    expect(bar()).toHaveTextContent('2 selected');
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Selected items' })).toBeNull();
  });

  it('counts rows and items apart when one item has two rows selected', async () => {
    await enterEditMode();
    await tick('Creatine monohydrate', 'Pre-workout');
    await tick('Creatine monohydrate', 'Throughout the day');
    expect(bar()).toHaveTextContent('2 rows selected (1 item)');
  });

  it('unticks a row the day-type switch hides, so it isn’t acted on unseen', async () => {
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Fish oil');
    await user.click(screen.getByRole('button', { name: 'Rest day' }));
    expect(bar()).toHaveTextContent('1 selected');
    await user.click(screen.getByRole('button', { name: 'Lift day' }));
    expect(checkbox('Nutricost Pre-X')).not.toBeChecked();
    expect(bar()).toHaveTextContent('1 selected');
  });

  it('unticks a pending row once a refresh shows it started, so it isn’t ticked again if it goes back', async () => {
    const { rerender } = await enterEditMode();
    await tick('Hydrolyzed collagen peptides');
    await tick('Fish oil');
    const started: Stack = { ...STACK, items: STACK.items.map((i) => (i.id === 'collagen' ? { ...i, status: 'active' } : i)) };
    rerender(<SupplementsView stack={started} />);
    expect(checkbox('Hydrolyzed collagen peptides')).not.toBeChecked();
    expect(bar()).toHaveTextContent('1 selected');
    rerender(<SupplementsView stack={STACK} />);
    expect(checkbox('Hydrolyzed collagen peptides')).not.toBeChecked();
    expect(bar()).toHaveTextContent('1 selected');
  });
});

describe('bulk actions', () => {
  beforeEach(async () => {
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
  });

  it('Move to… names exactly the selected doses, in one request, to the chosen slot and day types', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog', { name: 'Move 2 rows' });
    expect(dialog).toHaveTextContent('Each selected row is one time an item is taken; only those times move.');
    await user.selectOptions(within(dialog).getByLabelText('Slot'), 'am');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Rest day' }));
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(moveSupplementDoses).toHaveBeenCalledTimes(1);
    expect(moveSupplementDoses).toHaveBeenCalledWith(
      {
        itemIds: ['pre-x', 'quest'],
        doses: [
          { itemId: 'pre-x', index: 0, slot: 'pre' },
          { itemId: 'quest', index: 0, slot: 'pre' },
        ],
        to: 'am',
        dayTypes: ['rest'],
      },
      DATE,
    );
    await announced('Moved 2 rows.');
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
    await barGone();
    // The row after the ones moved, not Done at the top of the page (#2660).
    await waitFor(() => expect(checkbox('Creatine monohydrate', 'Pre-workout')).toHaveFocus());
  });

  it('Move to… with no day type ticked means every day, and needs one for a workout slot', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Slot'), 'pm');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(moveSupplementDoses).toHaveBeenCalledWith(expect.objectContaining({ to: 'pm', dayTypes: [] }), DATE);
    expect(moveSupplementDoses).toHaveBeenCalledTimes(1);
  });

  it('Move to… refuses a workout slot with no day type, without calling the API', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Slot'), 'post');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Pick at least one day type');
    expect(moveSupplementDoses).not.toHaveBeenCalled();
  });

  it('Cancel on a bulk dialog returns focus to the button that opened it', async () => {
    const move = within(bar()).getByRole('button', { name: 'Move to…' });
    await user.click(move);
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    expect(screen.queryByRole('dialog')).toBeNull();
    expect(move).toHaveFocus();
    expect(bar()).toHaveTextContent('2 selected');
  });

  it('Combine into mix… sends the name and the selected items, once the name is filled in', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog', { name: 'Combine into a mix' });
    expect(dialog).toHaveTextContent('Nutricost Pre-X, Quest protein (vanilla milkshake) become one row');
    // It names the item whose doses the mix takes, which is page order, not tick order (#2314 usability).
    expect(dialog).toHaveTextContent('The mix takes the doses and times of Nutricost Pre-X, the first listed unless you choose another.');
    await user.type(within(dialog).getByLabelText('Mix name'), 'Shake');
    await user.click(within(dialog).getByRole('button', { name: 'Combine' }));
    expect(createSupplementMix).toHaveBeenCalledWith('Shake', ['pre-x', 'quest'], DATE);
    await announced('Combined 2 items into a mix.');
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Combine into mix… lets the lifter choose whose doses and place the mix takes, and sends that item first (#2345)', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog', { name: 'Combine into a mix' });
    const place = within(dialog).getByRole('group', { name: 'Takes the doses and times of' });
    // The first in page order is chosen to start with; each choice says when that item is taken.
    expect(within(place).getByRole('radio', { name: /^Nutricost Pre-X — Workout/ })).toBeChecked();
    await user.click(within(place).getByRole('radio', { name: /^Quest protein \(vanilla milkshake\) — Workout/ }));
    expect(dialog).toHaveTextContent('The mix takes the doses and times of Quest protein (vanilla milkshake), the first listed unless you choose another.');
    await user.type(within(dialog).getByLabelText('Mix name'), 'Shake');
    await user.click(within(dialog).getByRole('button', { name: 'Combine' }));
    expect(createSupplementMix).toHaveBeenCalledWith('Shake', ['quest', 'pre-x'], DATE);
    await announced('Combined 2 items into a mix.');
  });

  it('Combine into mix… refuses a name that is only spaces, without calling the API', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Mix name'), '   ');
    await user.click(within(dialog).getByRole('button', { name: 'Combine' }));
    expect(within(dialog).getByRole('alert')).toHaveTextContent('Give the mix a name.');
    expect(createSupplementMix).not.toHaveBeenCalled();
  });

  it('Mark active and Mark pending send the distinct item ids with the status', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Mark pending' }));
    expect(setSupplementStatus).toHaveBeenLastCalledWith(['pre-x', 'quest'], 'pending', DATE);
    await announced('Marked 2 items pending.');
    await tick('Nutricost Pre-X');
    await user.click(within(bar()).getByRole('button', { name: 'Mark active' }));
    expect(setSupplementStatus).toHaveBeenLastCalledWith(['pre-x'], 'active', DATE);
  });

  it('Remove asks twice, reading Tap again to remove N items, then removes them in one call', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    expect(removeSupplementItems).not.toHaveBeenCalled();
    await user.click(within(bar()).getByRole('button', { name: 'Tap again to remove 2 items' }));
    expect(removeSupplementItems).toHaveBeenCalledTimes(1);
    expect(removeSupplementItems).toHaveBeenCalledWith(['pre-x', 'quest'], DATE);
    expect(removeSupplementItem).not.toHaveBeenCalled();
    await announced('Removed 2 items.');
  });

  it('Remove’s first tap is undone by Clear, and by changing the selection, even back to the same count', async () => {
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    await tick('Quest protein (vanilla milkshake)');
    await tick('Fish oil');
    // Still two items, but not the two the first tap was for.
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    expect(removeSupplementItems).not.toHaveBeenCalled();
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }));
    expect(screen.queryByRole('region', { name: 'Selected items' })).toBeNull();
    expect(removeSupplementItems).not.toHaveBeenCalled();
  });

  it('a double-click on Remove doesn’t confirm it', async () => {
    const remove = within(bar()).getByRole('button', { name: 'Remove' });
    fireEvent.click(remove, { detail: 1 });
    fireEvent.click(within(bar()).getByRole('button', { name: 'Tap again to remove 2 items' }), { detail: 2 });
    expect(removeSupplementItems).not.toHaveBeenCalled();
  });
});

describe('the selection bar keeps its place, and the page keeps the lifter’s (#2660, #2667, #2710)', () => {
  it('Remove keeps its label after the first tap; the line above, and its name, say what the second does', async () => {
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    const remove = within(bar()).getByRole('button', { name: 'Remove' });
    await user.click(remove);
    expect(remove).toHaveTextContent(/^Remove$/);
    expect(remove).toHaveAccessibleName('Tap again to remove 2 items');
    expect(within(bar()).getByRole('status')).toHaveTextContent('Tap Remove again to remove 2 items.');
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }));
    await tick('Fish oil');
    expect(within(bar()).getByRole('status')).toHaveTextContent(/^$/);
  });

  it('after Remove, focus goes to the nearest row of another item, past an unticked row of the removed one', async () => {
    await enterEditMode();
    // Creatine's Throughout the day row is next, but Remove takes the whole item.
    await tick('Creatine monohydrate', 'Pre-workout');
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    await user.click(within(bar()).getByRole('button', { name: 'Tap again to remove 1 item' }));
    await announced('Removed 1 item.');
    // Focus moves in an effect after the render that shows the announcement, so wait for it (#3357).
    await waitFor(() => expect(checkbox('L-Citrulline malate')).toHaveFocus());
  });

  it('focus goes to Done when no other item has a row', async () => {
    await enterEditMode({ ...STACK, items: [item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] })] });
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Mark pending' }));
    await announced('Marked 1 item pending.');
    await waitFor(() => expect(screen.getByRole('button', { name: 'Done' })).toHaveFocus());
  });

  it('a ticked row is followed by Go to actions, which takes focus to the bar’s first button', async () => {
    await enterEditMode();
    expect(screen.queryByRole('button', { name: 'Go to actions' })).toBeNull();
    await tick('Nutricost Pre-X');
    checkbox('Nutricost Pre-X').focus();
    await user.tab();
    expect(screen.getByRole('button', { name: 'Go to actions' })).toHaveFocus();
    await user.keyboard('{Enter}');
    expect(within(bar()).getByRole('button', { name: 'Move to…' })).toHaveFocus();
  });
});

describe('Move to… on a stack', () => {
  const slotOf = (dialog: HTMLElement) => within(dialog).getByLabelText<HTMLSelectElement>('Slot');

  it('starts Slot at the ticked row’s own slot (#2667)', async () => {
    await enterEditMode();
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    expect(slotOf(dialog)).toHaveValue('am');
    expect(dialog).not.toHaveTextContent('different slots');
  });

  it('starts Slot at the rows’ slot when they share one, and at the first row’s, saying so, when they don’t (#2667)', async () => {
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    expect(slotOf(screen.getByRole('dialog'))).toHaveValue('pre');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Cancel' }));
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }));

    await tick('Fish oil');
    await tick('Magnesium glycinate');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    expect(slotOf(dialog)).toHaveValue('am');
    expect(slotOf(dialog)).toHaveAccessibleDescription('These rows are in different slots. Slot shows the first row’s: choose where they should all go.');
  });

  it('moves one of two doses an item has in one slot, not both', async () => {
    // Pre-workout on lift days and on rest days: two doses in one slot, one row on each day.
    const stack: Stack = {
      ...STACK,
      items: [item('beta', 'Beta-alanine', { doses: [dose('pre', '3 g', ['lift']), dose('pre', '1.6 g', ['rest'])] })],
    };
    await enterEditMode(stack);
    await tick('Beta-alanine');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    await user.selectOptions(within(screen.getByRole('dialog')).getByLabelText('Slot'), 'pm');
    await user.click(within(screen.getByRole('dialog')).getByRole('button', { name: 'Move' }));
    expect(moveSupplementDoses).toHaveBeenCalledWith(
      { itemIds: ['beta'], doses: [{ itemId: 'beta', index: 0, slot: 'pre' }], to: 'pm', dayTypes: [] },
      DATE,
    );
  });

  it('with no day types offers only the daily slots, and says why', async () => {
    const stack: Stack = { ...STACK, dayTypes: [], items: [item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] })] };
    await enterEditMode(stack);
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    const options = within(within(dialog).getByLabelText('Slot')).getAllByRole('option').map((o) => o.getAttribute('value'));
    expect(options).toEqual(['all', 'am', 'noon', 'pm']);
    expect(within(dialog).queryByRole('group', { name: 'Day types' })).toBeNull();
    expect(dialog).toHaveTextContent('Add day types in Settings to move items into a workout slot.');
  });

  it('can’t be closed with × or Esc while the move is saving', async () => {
    let finish: (v: unknown) => void = () => undefined;
    (moveSupplementDoses as jest.Mock).mockReturnValueOnce(new Promise((r) => (finish = r)));
    await enterEditMode();
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(within(dialog).getByRole('button', { name: 'Close' })).toBeDisabled();
    const esc = new Event('cancel', { cancelable: true });
    dialog.dispatchEvent(esc);
    expect(esc.defaultPrevented).toBe(true);
    finish({});
    await screen.findByText('Moved 1 row.');
  });
});

describe('Start', () => {
  it('moves a pending item to active in one tap, and moves focus to the nearest other row', async () => {
    await enterEditMode();
    await user.click(screen.getByRole('button', { name: 'Start Hydrolyzed collagen peptides' }));
    expect(setSupplementStatus).toHaveBeenCalledWith(['collagen'], 'active', DATE);
    await announced('Started Hydrolyzed collagen peptides.');
    expect(refresh).toHaveBeenCalled();
    // Pending is the last card, so the nearest row is the one before it (#2660).
    await waitFor(() => expect(checkbox('Ashwagandha')).toHaveFocus());
  });
});

describe('a failed write', () => {
  it('Move keeps the selection and the dialog’s input, and reports the error', async () => {
    (moveSupplementDoses as jest.Mock).mockRejectedValueOnce(new Error('stale'));
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    const dialog = screen.getByRole('dialog');
    await user.selectOptions(within(dialog).getByLabelText('Slot'), 'am');
    await user.click(within(dialog).getByRole('checkbox', { name: 'Lift day' }));
    await user.click(within(dialog).getByRole('button', { name: 'Move' }));
    expect(await failure(dialog)).toHaveTextContent('Couldn’t move them. Nothing was changed');
    expect(logClientError).toHaveBeenCalledWith('supplements.bulkMove', expect.any(Error), expect.objectContaining({ rows: 2, to: 'am' }));
    expect(within(dialog).getByLabelText('Slot')).toHaveValue('am');
    expect(within(dialog).getByRole('checkbox', { name: 'Lift day' })).toBeChecked();
    await waitFor(() => expect(within(dialog).getByRole('button', { name: 'Close' })).toBeEnabled());
    expect(refresh).not.toHaveBeenCalled();
    expect(bar()).toHaveTextContent('2 selected');
  });

  it('Combine keeps the selection and the typed name, and reports the error', async () => {
    (createSupplementMix as jest.Mock).mockRejectedValueOnce(new Error('nope'));
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Mix name'), 'Shake');
    await user.click(within(dialog).getByRole('button', { name: 'Combine' }));
    expect(await failure(dialog)).toHaveTextContent('Couldn’t combine them');
    expect(logClientError).toHaveBeenCalledWith('supplements.combine', expect.any(Error), { items: 2, toMix: false });
    expect(within(dialog).getByLabelText('Mix name')).toHaveValue('Shake');
    expect(bar()).toHaveTextContent('2 selected');
  });

  it('Combine with a single item and no mix on the page asks for a second item, and calls nothing', async () => {
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog');
    expect(dialog).toHaveTextContent('Tick a second item to combine with Nutricost Pre-X.');
    expect(within(dialog).queryByLabelText('Mix name')).toBeNull();
    expect(within(dialog).getByRole('button', { name: 'Combine' })).toBeDisabled();
    expect(createSupplementMix).not.toHaveBeenCalled();
  });

  it('Combine with one plain item ticked offers the page’s mixes, and adds it to the one chosen (#2314)', async () => {
    const stack: Stack = {
      ...STACK,
      items: [
        item('broth', 'Broth', { parts: [], doses: [dose('am', '1 cup')] }),
        item('shake', 'Shake', { parts: [], doses: [dose('am', '1 scoop')] }),
        item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] }),
      ],
    };
    await enterEditMode(stack);
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    // No mix is chosen for the lifter, so a quick submit can't add to the wrong one (usability round 3).
    let dialog = screen.getByRole('dialog', { name: 'Add to a mix' });
    const choices = within(dialog).getByRole('group', { name: 'Add Fish oil to' });
    expect(within(choices).getAllByRole('radio').filter((r) => (r as HTMLInputElement).checked)).toHaveLength(0);
    expect(within(dialog).getByRole('button', { name: 'Add to mix' })).toBeDisabled();
    expect(dialog).toHaveTextContent('To start a new mix instead, tick a second item.');
    await user.click(within(choices).getByRole('radio', { name: 'Shake' }));
    dialog = screen.getByRole('dialog', { name: 'Add to Shake' });
    expect(dialog).toHaveTextContent('Fish oil joins Shake');
    await user.click(within(dialog).getByRole('button', { name: 'Add to Shake' }));
    expect(addToSupplementMix).toHaveBeenCalledWith('shake', ['fish-oil'], DATE);
    await announced('Added Fish oil to Shake.');
  });

  it('Combine with only a mix ticked asks for the items to add, and calls nothing (#2314 review 2)', async () => {
    const stack: Stack = {
      ...STACK,
      items: [item('broth', 'Broth', { parts: [], doses: [dose('am', '1 cup')] }), item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] })],
    };
    await enterEditMode(stack);
    await tick('Broth');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog', { name: 'Combine into a mix' });
    expect(dialog).toHaveTextContent('To add to this mix, tick the items to add with it.');
    expect(within(dialog).getByRole('button', { name: 'Combine' })).toBeDisabled();
    expect(addToSupplementMix).not.toHaveBeenCalled();
  });

  it('Combine with one plain item and one mix on the page adds it there, with no choice to make (#2314)', async () => {
    const stack: Stack = {
      ...STACK,
      items: [item('broth', 'Broth', { parts: [], doses: [dose('am', '1 cup')] }), item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] })],
    };
    await enterEditMode(stack);
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog', { name: 'Add to Broth' });
    expect(within(dialog).queryByRole('radio')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Add to Broth' }));
    expect(addToSupplementMix).toHaveBeenCalledWith('broth', ['fish-oil'], DATE);
  });

  it('Combine with a mix selected adds the others to it, with no name to type (#2314)', async () => {
    const stack: Stack = {
      ...STACK,
      items: [
        item('broth', 'Broth', { parts: [], doses: [dose('am', '1 cup')] }),
        item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] }),
      ],
    };
    await enterEditMode(stack);
    await tick('Fish oil');
    await tick('Broth');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog', { name: 'Add to Broth' });
    expect(dialog).toHaveTextContent('Fish oil joins Broth; totals and overlaps still count each one.');
    // Says the joining item takes the mix's schedule (usability round 4: Creatine moved without warning).
    expect(dialog).toHaveTextContent('Broth keeps its name, doses and place, so what joins it is taken on Broth’s schedule.');
    expect(within(dialog).queryByLabelText('Mix name')).toBeNull();
    await user.click(within(dialog).getByRole('button', { name: 'Add to Broth' }));
    expect(addToSupplementMix).toHaveBeenCalledWith('broth', ['fish-oil'], DATE);
    expect(createSupplementMix).not.toHaveBeenCalled();
    await announced('Added Fish oil to Broth.');
    expect(refresh).toHaveBeenCalled();
    await waitFor(() => expect(screen.queryByRole('dialog')).toBeNull());
  });

  it('Combine with two mixes selected merges the second into the first (#2314)', async () => {
    const stack: Stack = {
      ...STACK,
      items: [
        item('broth', 'Broth', { parts: [], doses: [dose('am', '1 cup')] }),
        item('stim', 'Stim', { parts: [], doses: [dose('am', '1 scoop')] }),
        item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] }),
      ],
    };
    await enterEditMode(stack);
    await tick('Broth');
    await tick('Stim');
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog', { name: 'Add to Broth' });
    expect(dialog).toHaveTextContent('Stim and Fish oil join Broth');
    expect(dialog).toHaveTextContent('Stim is a mix too: its parts move into Broth, and it goes.');
    await user.click(within(dialog).getByRole('button', { name: 'Add to Broth' }));
    expect(addToSupplementMix).toHaveBeenCalledWith('broth', ['stim', 'fish-oil'], DATE);
    await announced('Added 2 items to Broth.');
  });

  it('Add to a mix reports the error, keeps the selection, and logs it (#2314)', async () => {
    (addToSupplementMix as jest.Mock).mockRejectedValueOnce(new Error('down'));
    const stack: Stack = {
      ...STACK,
      items: [
        item('broth', 'Broth', { parts: [], doses: [dose('am', '1 cup')] }),
        item('fish-oil', 'Fish oil', { doses: [dose('am', '1,000 mg')] }),
      ],
    };
    await enterEditMode(stack);
    await tick('Broth');
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog');
    await user.click(within(dialog).getByRole('button', { name: 'Add to Broth' }));
    expect(await failure(dialog)).toHaveTextContent('Couldn’t add them to Broth. Check the page, then try again.');
    expect(logClientError).toHaveBeenCalledWith('supplements.combine', expect.any(Error), { items: 2, toMix: true });
    expect(refresh).toHaveBeenCalled();
    expect(bar()).toHaveTextContent('2 selected');
  });

  it('Start reports the error and keeps the selection', async () => {
    (setSupplementStatus as jest.Mock).mockRejectedValueOnce(new Error('down'));
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await user.click(screen.getByRole('button', { name: 'Start Hydrolyzed collagen peptides' }));
    expect(await failure(bar())).toHaveTextContent('Couldn’t save that');
    expect(logClientError).toHaveBeenCalledWith('supplements.start', expect.any(Error), { itemId: 'collagen' });
    expect(bar()).toHaveTextContent('1 selected');
    expect(refresh).not.toHaveBeenCalled();
  });

  it('Remove failure makes one call, is logged, keeps the selection, and doesn’t re-read the stack', async () => {
    (removeSupplementItems as jest.Mock).mockRejectedValueOnce(new Error('down'));
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    await user.click(within(bar()).getByRole('button', { name: 'Tap again to remove 2 items' }));
    expect(removeSupplementItems).toHaveBeenCalledTimes(1);
    expect(await failure(bar())).toHaveTextContent('Couldn’t save that');
    expect(logClientError).toHaveBeenCalledWith('supplements.bulkRemove', expect.any(Error), { items: 2 });
    expect(refresh).not.toHaveBeenCalled();
    expect(bar()).toHaveTextContent('2 selected');
  });

  it('a later success clears the error, and so does Clear', async () => {
    (setSupplementStatus as jest.Mock).mockRejectedValueOnce(new Error('down'));
    await enterEditMode();
    await tick('Nutricost Pre-X');
    await user.click(within(bar()).getByRole('button', { name: 'Mark pending' }));
    expect(await failure(bar())).toBeInTheDocument();
    await user.click(within(bar()).getByRole('button', { name: 'Clear' }));
    await barGone();
    await tick('Nutricost Pre-X');
    (setSupplementStatus as jest.Mock).mockRejectedValueOnce(new Error('down'));
    await user.click(within(bar()).getByRole('button', { name: 'Mark pending' }));
    expect(await failure(bar())).toBeInTheDocument();
    await user.click(within(bar()).getByRole('button', { name: 'Mark active' }));
    await barGone();
  });
});

describe('after a bulk action or a split (#2333, #2340)', () => {
  const part = (itemId: string) => ({ itemId, name: itemId, ingredients: [] });
  const WITH_MIX: Stack = { ...STACK, items: [...STACK.items, item('broth', 'Broth', { parts: [part('a'), part('b')], doses: [dose('am', '1 cup')] })] };
  /** The message is in view (the `saved` style, not the screen-reader-only one) with `text`. */
  const shown = (text: string) =>
    waitFor(() => {
      expect(announcement()).toHaveTextContent(text);
      expect(announcement()).toHaveClass('saved');
      expect(announcement()).not.toHaveClass('srOnly');
    });
  /** The next tap anywhere on the page clears it. */
  const clearedByNextTap = async () => {
    await user.click(screen.getByRole('heading', { name: 'Supplemental protein' }));
    expect(announcement().textContent).toBe('');
    expect(announcement()).toHaveClass('srOnly');
  };
  /**
   * Records how many dialogs were on the page each time one of `targets` (a row, later Edit stack) was
   * focused. jsdom doesn't make the page inert behind a modal dialog, so this stands in for the browser,
   * where focusing the page while a dialog is still there does nothing and focus falls to the page body.
   */
  const dialogsWhenFocused = (...targets: HTMLElement[]) => {
    const seen: number[] = [];
    const focus = HTMLElement.prototype.focus;
    jest.spyOn(HTMLElement.prototype, 'focus').mockImplementation(function (this: HTMLElement, options) {
      if (targets.includes(this)) seen.push(document.querySelectorAll('dialog').length);
      focus.call(this, options);
    });
    return seen;
  };

  it('shows each result in view, Combine, Add to a mix, Move, Remove and Split, until the next tap', async () => {
    await enterEditMode(WITH_MIX);
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    await user.type(screen.getByLabelText('Mix name'), 'Shake');
    await user.click(screen.getByRole('button', { name: 'Combine' }));
    await shown('Combined 2 items into a mix.');
    await clearedByNextTap();

    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    await user.click(screen.getByRole('button', { name: 'Add to Broth' }));
    await shown('Added Fish oil to Broth.');
    await clearedByNextTap();

    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await shown('Moved 1 row.');
    await clearedByNextTap();

    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    await user.click(within(bar()).getByRole('button', { name: 'Tap again to remove 1 item' }));
    await shown('Removed 1 item.');
    await clearedByNextTap();

    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: /^Broth/ }));
    await user.click(screen.getByRole('button', { name: 'Split into 2 items' }));
    await shown('Split Broth into 2 items.');
    await clearedByNextTap();
  });

  it('leaves no earlier success in the live region once a new action starts, or fails', async () => {
    await enterEditMode();
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await shown('Moved 1 row.');

    // A write still in flight: the old message has gone already.
    let finish: (v: unknown) => void = () => {};
    (setSupplementStatus as jest.Mock).mockReturnValueOnce(new Promise((resolve) => (finish = resolve)));
    await tick('Fish oil');
    // From the keyboard, as well as by a tap.
    within(bar()).getByRole('button', { name: 'Mark pending' }).focus();
    await user.keyboard('{Enter}');
    expect(setSupplementStatus).toHaveBeenCalledTimes(1);
    expect(announcement().textContent).toBe('');
    finish({});
    await shown('Marked 1 item pending.');

    (removeSupplementItems as jest.Mock).mockRejectedValueOnce(new Error('down'));
    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Remove' }));
    await user.click(within(bar()).getByRole('button', { name: 'Tap again to remove 1 item' }));
    expect(await failure(bar())).toHaveTextContent('Couldn’t save that');
    expect(announcement().textContent).toBe('');

    (createSupplementMix as jest.Mock).mockRejectedValueOnce(new Error('down'));
    await tick('Nutricost Pre-X');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    const dialog = screen.getByRole('dialog');
    await user.type(within(dialog).getByLabelText('Mix name'), 'Shake{Enter}');
    expect(await failure(dialog)).toHaveTextContent('Couldn’t combine them');
    expect(announcement().textContent).toBe('');
  });

  it('moves focus to the nearest row, or Edit stack, only once a bulk dialog or the detail panel has left the page', async () => {
    await enterEditMode(WITH_MIX);
    const seen = dialogsWhenFocused(checkbox('Creatine monohydrate', 'Pre-workout'), checkbox('Glycine'), screen.getByRole('button', { name: 'Done' }));
    await tick('Nutricost Pre-X');
    await tick('Quest protein (vanilla milkshake)');
    await user.click(within(bar()).getByRole('button', { name: 'Combine into mix…' }));
    await user.type(screen.getByLabelText('Mix name'), 'Shake');
    await user.click(screen.getByRole('button', { name: 'Combine' }));
    await waitFor(() => expect(checkbox('Creatine monohydrate', 'Pre-workout')).toHaveFocus());

    await tick('Fish oil');
    await user.click(within(bar()).getByRole('button', { name: 'Move to…' }));
    await user.click(screen.getByRole('button', { name: 'Move' }));
    await waitFor(() => expect(checkbox('Glycine')).toHaveFocus());

    await user.click(screen.getByRole('button', { name: 'Done' }));
    await user.click(screen.getByRole('button', { name: /^Broth/ }));
    await user.click(screen.getByRole('button', { name: 'Split into 2 items' }));
    await waitFor(() => expect(screen.getByRole('button', { name: 'Edit stack' })).toHaveFocus());
    // Focused at least once, and never with a dialog still on the page.
    expect(seen.length).toBeGreaterThan(0);
    expect(seen.filter((dialogs) => dialogs > 0)).toEqual([]);
  });
});

describe('Select all in a card (#2309)', () => {
  const selectAll = (card: string) => screen.getByRole<HTMLInputElement>('checkbox', { name: `Select all in ${card}` });
  const workoutRows = ['Nutricost Pre-X', 'Quest protein (vanilla milkshake)'];

  it('isn’t shown outside Edit stack mode', () => {
    render(<SupplementsView stack={STACK} />);
    expect(screen.queryByRole('checkbox', { name: /^Select all/ })).toBeNull();
  });

  it('shows one per card with rows', async () => {
    await enterEditMode();
    for (const card of ['Workout', 'Every day', 'Pending']) expect(selectAll(card)).toBeInTheDocument();
    // Every active item has a dose on some day, so Not scheduled has no rows and no card.
    expect(screen.queryByRole('checkbox', { name: 'Select all in Not scheduled' })).toBeNull();
  });

  it('ticks every row in its card and none in another, says how many, and a second click clears them', async () => {
    await enterEditMode();
    await user.click(selectAll('Workout'));
    for (const name of workoutRows) expect(checkbox(name)).toBeChecked();
    expect(checkbox('Creatine monohydrate', 'Pre-workout')).toBeChecked();
    expect(checkbox('Creatine monohydrate', 'Throughout the day')).not.toBeChecked();
    expect(checkbox('Magnesium glycinate')).not.toBeChecked();
    expect(selectAll('Workout')).toBeChecked();
    expect(announcement()).toHaveTextContent('3 selected');
    expect(bar()).toHaveTextContent('3 selected');

    await user.click(selectAll('Workout'));
    for (const name of workoutRows) expect(checkbox(name)).not.toBeChecked();
    expect(announcement()).toHaveTextContent('Selection cleared');
    expect(screen.queryByRole('region', { name: 'Selected items' })).toBeNull();
  });

  it('is mixed when some of its rows are ticked, and a click then ticks them all', async () => {
    await enterEditMode();
    await tick('Nutricost Pre-X');
    expect(selectAll('Workout').checked).toBe(false);
    expect(selectAll('Workout').indeterminate).toBe(true);
    expect(selectAll('Every day').indeterminate).toBe(false);
    await user.click(selectAll('Workout'));
    expect(selectAll('Workout').checked).toBe(true);
    expect(selectAll('Workout').indeterminate).toBe(false);
    for (const name of workoutRows) expect(checkbox(name)).toBeChecked();
  });

  it('clearing one card keeps the ticks in another, and the count covers the page', async () => {
    await enterEditMode();
    await user.click(selectAll('Workout'));
    await user.click(selectAll('Pending'));
    expect(announcement()).toHaveTextContent('4 selected');
    await user.click(selectAll('Workout'));
    expect(announcement()).toHaveTextContent('1 selected');
    expect(screen.getByRole('checkbox', { name: 'Select Hydrolyzed collagen peptides' })).toBeChecked();
  });

  it('says a repeated count again: the message is replaced, not left as it was', async () => {
    await enterEditMode();
    await user.click(selectAll('Workout'));
    const first = within(announcement()).getByText('3 selected');
    await tick('Nutricost Pre-X');
    await user.click(selectAll('Workout'));
    const second = within(announcement()).getByText('3 selected');
    expect(second).not.toBe(first);
  });

  it('a whole card ticked feeds the bulk actions', async () => {
    await enterEditMode();
    await user.click(selectAll('Pending'));
    await user.click(within(bar()).getByRole('button', { name: 'Mark active' }));
    expect(setSupplementStatus).toHaveBeenCalledWith(['collagen'], 'active', DATE);
  });
});
