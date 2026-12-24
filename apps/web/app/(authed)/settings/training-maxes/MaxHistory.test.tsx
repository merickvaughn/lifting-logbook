import { render, screen, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { TrainingMaxHistoryEntryResponse } from '@lifting-logbook/types';
import MaxHistory from './MaxHistory';

jest.mock('./actions', () => ({
  toggleHistoryPR: jest.fn(),
  toggleHistoryGoalMet: jest.fn(),
}));

const entry = (id: string, lift: string, weight: number): TrainingMaxHistoryEntryResponse => ({
  id,
  lift,
  weight,
  unit: 'lbs',
  date: '2026-06-01',
  isPR: false,
  source: 'program',
  goalMet: false,
});

const liftFilter = () => screen.getByRole('combobox', { name: 'Filter by lift' });
const options = () => within(liftFilter()).getAllByRole('option').map((option) => option.textContent);

// #1135: an entry stored under a catalog id is the same lift as one under its name.
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

// #1889: a failed mark used to leave the button as it was, with no word of why.
describe('MaxHistory when a mark fails', () => {
  it('says so and logs the failure', async () => {
    const user = userEvent.setup();
    const { toggleHistoryPR } = jest.requireMock('./actions') as { toggleHistoryPR: jest.Mock };
    const { logClientError } = jest.requireMock('@/lib/log-client-error') as { logClientError: jest.Mock };
    toggleHistoryPR.mockRejectedValueOnce(new Error('Not found'));
    render(<MaxHistory initialEntries={[entry('a', 'bench-press', 200)]} program="5-3-1" unit="lbs" />);
    await user.click(screen.getByRole('button', { name: /Mark as PR for Bench Press/ }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      "Couldn't mark Bench Press on 2026-06-01 as a PR. Try again.",
    );
    expect(logClientError).toHaveBeenCalledWith('toggleHistoryPR', expect.any(Error), { entryId: 'a' });
  });
});

describe('MaxHistory across stored spellings', () => {
  const renderHistory = (entries: TrainingMaxHistoryEntryResponse[]) =>
    render(<MaxHistory initialEntries={entries} program="5-3-1" unit="lbs" />);

  it('lists Bench Press once, and filters to its bench-press entries too', async () => {
    const user = userEvent.setup();
    renderHistory([entry('a', 'Bench Press', 200), entry('b', 'bench-press', 210), entry('c', 'Deadlift', 300)]);
    expect(options()).toEqual(['All Lifts', 'Bench Press', 'Deadlift']);

    await user.selectOptions(liftFilter(), 'Bench Press');
    // Both spellings' entries, each named Bench Press (#1889).
    expect(screen.getAllByRole('button', { name: /Mark as PR for Bench Press/ })).toHaveLength(2);
    expect(screen.queryByRole('button', { name: /Mark as PR for bench-press/ })).not.toBeInTheDocument();
    expect(screen.queryByRole('button', { name: /Mark as PR for Deadlift/ })).not.toBeInTheDocument();
  });

  // #1500: import stores built-in lifts by catalog id, so a lift can have no named entries.
  it('lists a lift stored only by its id under its name', () => {
    renderHistory([entry('a', 'bench-press', 210), entry('b', 'Deadlift', 300)]);
    expect(options()).toEqual(['All Lifts', 'Bench Press', 'Deadlift']);
    // The row names it too, not by its id (#1889).
    expect(screen.getByRole('cell', { name: 'Bench Press' })).toBeInTheDocument();
    expect(screen.queryByRole('cell', { name: 'bench-press' })).not.toBeInTheDocument();
  });

  it('keeps two names for one lift as two options', () => {
    renderHistory([entry('a', 'Lateral Raises', 20), entry('b', 'Lateral Raise', 40)]);
    expect(options()).toEqual(['All Lifts', 'Lateral Raise', 'Lateral Raises']);
  });
});
