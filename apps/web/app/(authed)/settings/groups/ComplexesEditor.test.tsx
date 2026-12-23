import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { BarbellComplexResponse } from '@lifting-logbook/types';
import { createBarbellComplex, deleteBarbellComplex, updateBarbellComplex } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import ComplexesEditor from './ComplexesEditor';

jest.mock('@/lib/client-api', () => ({
  createBarbellComplex: jest.fn(),
  updateBarbellComplex: jest.fn(),
  deleteBarbellComplex: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const BEAR: BarbellComplexResponse = {
  id: 'c-bear',
  name: 'Bear',
  components: [
    { lift: 'Deadlift', reps: 5, name: 'Deadlift' },
    { lift: 'Front Squat', reps: 5, name: 'Front Squat' },
  ],
  interval: null,
  trainingMax: null,
  createdAt: '2026-11-27T00:00:00.000Z',
};

const HANG_CLEAN = { id: 'custom-1', name: 'Hang Clean' };

beforeEach(() => jest.clearAllMocks());

describe('ComplexesEditor (#1495)', () => {
  const JAVOREK: BarbellComplexResponse = {
    ...BEAR,
    id: 'javorek-1',
    name: 'Javorek Complex 1',
    components: [
      { lift: 'Upright Row', reps: 6, name: 'Upright Row' },
      { lift: 'Barbell Row', reps: 6, name: 'Barbell Row' },
    ],
    builtIn: true,
  };

  it('lists built-in complexes apart, with Copy but no Edit or Delete, and keeps "No complexes of your own yet." for the lifter’s own (#1818, #2088)', () => {
    render(<ComplexesEditor initialComplexes={[JAVOREK]} customLifts={[]} />);

    expect(screen.getByText('No complexes of your own yet.')).toBeInTheDocument();
    expect(screen.queryByRole('list', { name: 'Your complexes' })).toBeNull();
    const builtIns = within(screen.getByRole('list', { name: 'Built-in complexes' }));
    expect(builtIns.getByText('Javorek Complex 1')).toBeInTheDocument();
    expect(builtIns.getAllByRole('button').map((b) => b.textContent)).toEqual(['Copy Javorek Complex 1']);
  });

  // #2096: one sentence each, the rest a tap away, so the lists aren't pushed down on a phone.
  it('says what a complex is and that built-ins can’t be changed in one sentence each, with the rest on demand', async () => {
    const user = userEvent.setup();
    render(<ComplexesEditor initialComplexes={[JAVOREK]} customLifts={[]} />);

    expect(screen.getByText('A complex is a run of lifts done back to back with one bar, such as a Bear.')).toBeVisible();
    const howToAdd = screen.getByText(/^Add one to a program day from the Programs editor/);
    expect(howToAdd).not.toBeVisible();
    await user.click(screen.getByText('More about complexes'));
    expect(howToAdd).toBeVisible();

    expect(screen.getByText('These come with the app and can’t be changed; copy one to change it.')).toBeVisible();
    const builtInDetail = screen.getByText(/^They are there for the programs that plan them/);
    expect(builtInDetail).not.toBeVisible();
    await user.click(screen.getByText('More about built-in complexes'));
    expect(builtInDetail).toBeVisible();
  });

  it('describes the training max field by both hint sentences, though the second waits behind a control', async () => {
    const user = userEvent.setup();
    render(<ComplexesEditor initialComplexes={[]} customLifts={[]} />);
    await user.click(screen.getByRole('button', { name: 'New complex' }));

    const field = screen.getByLabelText(/Training max/);
    expect(field).toHaveAccessibleDescription(
      'Left empty, the complex is planned from the lowest training max among its lifts. A program row’s percentages apply to whichever it uses.',
    );
    expect(screen.getByText('A program row’s percentages apply to whichever it uses.')).not.toBeVisible();
    await user.click(screen.getByText('More about the training max'));
    expect(screen.getByText('A program row’s percentages apply to whichever it uses.')).toBeVisible();
  });

  describe('copying a built-in complex (#2088)', () => {
    it('opens the new-complex form with its lifts and reps, under a "(copy)" name, focused on the name', async () => {
      const user = userEvent.setup();
      render(<ComplexesEditor initialComplexes={[JAVOREK]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Copy Javorek Complex 1' }));

      const form = within(screen.getByRole('form', { name: 'New complex' }));
      expect(form.getByLabelText('Complex name')).toHaveValue('Javorek Complex 1 (copy)');
      expect(form.getByLabelText('Complex name')).toHaveFocus();
      expect(form.getByLabelText('Lift 1')).toHaveValue('Upright Row');
      expect(form.getByLabelText('Lift 2')).toHaveValue('Barbell Row');
      expect(form.getByLabelText('Reps 1')).toHaveValue(6);
      expect(form.getByLabelText('Reps 2')).toHaveValue(6);
      expect(createBarbellComplex).not.toHaveBeenCalled();
    });

    it('picks a name none of the lifter’s complexes has, ignoring case as the API does', async () => {
      const user = userEvent.setup();
      const taken = (name: string, id: string): BarbellComplexResponse => ({ ...BEAR, id, name });
      render(
        <ComplexesEditor
          initialComplexes={[taken('Javorek Complex 1 (copy)', 'c1'), taken('javorek complex 1 (COPY 2)', 'c2'), JAVOREK]}
          customLifts={[]}
        />,
      );

      await user.click(screen.getByRole('button', { name: 'Copy Javorek Complex 1' }));

      expect(screen.getByLabelText('Complex name')).toHaveValue('Javorek Complex 1 (copy 3)');
    });

    it('saves the copy as the lifter’s own complex, with the edits made, and leaves the built-in as it was', async () => {
      const user = userEvent.setup();
      const created: BarbellComplexResponse = {
        id: 'c-new',
        name: 'Javorek 8s',
        components: [
          { lift: 'Upright Row', reps: 8, name: 'Upright Row' },
          { lift: 'Barbell Row', reps: 6, name: 'Barbell Row' },
        ],
        interval: null,
        trainingMax: null,
        createdAt: '2026-12-11T00:00:00.000Z',
      };
      jest.mocked(createBarbellComplex).mockResolvedValue({ ok: true, data: created });
      render(<ComplexesEditor initialComplexes={[JAVOREK]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Copy Javorek Complex 1' }));
      await user.clear(screen.getByLabelText('Complex name'));
      await user.type(screen.getByLabelText('Complex name'), 'Javorek 8s');
      await user.clear(screen.getByLabelText('Reps 1'));
      await user.type(screen.getByLabelText('Reps 1'), '8');
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      // A new complex, not an update of the built-in, with no timing or max of its own.
      expect(createBarbellComplex).toHaveBeenCalledWith({
        name: 'Javorek 8s',
        components: [
          { lift: 'Upright Row', reps: 8 },
          { lift: 'Barbell Row', reps: 6 },
        ],
      });
      expect(updateBarbellComplex).not.toHaveBeenCalled();
      const own = within(await screen.findByRole('list', { name: 'Your complexes' }));
      expect(own.getByText('Javorek 8s')).toBeInTheDocument();
      const builtIns = within(screen.getByRole('list', { name: 'Built-in complexes' }));
      expect(builtIns.getByText('Upright Row × 6 → Barbell Row × 6')).toBeInTheDocument();
    });
  });

  it('creates a complex from the lifter’s lifts, sending a custom lift by its id, and lists it', async () => {
    const user = userEvent.setup();
    const created: BarbellComplexResponse = {
      id: 'c-new',
      name: 'Morning',
      components: [
        { lift: 'custom-1', reps: 3, name: 'Hang Clean' },
        { lift: 'Front Squat', reps: 4, name: 'Front Squat' },
      ],
      interval: null,
      trainingMax: null,
      createdAt: '2026-11-27T00:00:00.000Z',
    };
    jest.mocked(createBarbellComplex).mockResolvedValue({ ok: true, data: created });
    render(<ComplexesEditor initialComplexes={[]} customLifts={[HANG_CLEAN]} />);

    expect(screen.getByText('No complexes of your own yet.')).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'New complex' }));
    await user.type(screen.getByLabelText('Complex name'), 'Morning');
    await user.selectOptions(screen.getByLabelText('Lift 1'), 'Hang Clean');
    await user.clear(screen.getByLabelText('Reps 1'));
    await user.type(screen.getByLabelText('Reps 1'), '3');
    await user.selectOptions(screen.getByLabelText('Lift 2'), 'Front Squat');
    await user.clear(screen.getByLabelText('Reps 2'));
    await user.type(screen.getByLabelText('Reps 2'), '4');
    await user.click(screen.getByRole('button', { name: 'Save complex' }));

    await waitFor(() =>
      expect(createBarbellComplex).toHaveBeenCalledWith({
        name: 'Morning',
        components: [
          { lift: 'custom-1', reps: 3 },
          { lift: 'Front Squat', reps: 4 },
        ],
      }),
    );
    const list = within(await screen.findByRole('list', { name: 'Your complexes' }));
    expect(list.getByText('Morning')).toBeInTheDocument();
    expect(list.getByText('Hang Clean × 3 → Front Squat × 4')).toBeInTheDocument();
    expect(screen.queryByRole('form')).not.toBeInTheDocument();
  });

  it('edits a complex: renames it, adds a lift, and shows the saved version', async () => {
    const user = userEvent.setup();
    const saved: BarbellComplexResponse = {
      ...BEAR,
      name: 'Big Bear',
      components: [...BEAR.components, { lift: 'Push Press', reps: 2, name: 'Push Press' }],
    };
    jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: saved });
    render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
    expect(screen.getByLabelText('Lift 1')).toHaveValue('Deadlift');
    await user.clear(screen.getByLabelText('Complex name'));
    await user.type(screen.getByLabelText('Complex name'), 'Big Bear');
    await user.click(screen.getByRole('button', { name: 'Add lift' }));
    await user.selectOptions(screen.getByLabelText('Lift 3'), 'Push Press');
    await user.clear(screen.getByLabelText('Reps 3'));
    await user.type(screen.getByLabelText('Reps 3'), '2');
    await user.click(screen.getByRole('button', { name: 'Save complex' }));

    await waitFor(() =>
      expect(updateBarbellComplex).toHaveBeenCalledWith('c-bear', {
        name: 'Big Bear',
        components: saved.components.map(({ lift, reps }) => ({ lift, reps })),
      }),
    );
    expect(await screen.findByText('Big Bear')).toBeInTheDocument();
    expect(screen.queryByText('Bear', { exact: true })).not.toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Saved Big Bear.');
    // Opening the form again clears it, so it can't describe a later edit.
    await user.click(screen.getByRole('button', { name: 'Edit Big Bear' }));
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('flags a lift that is no longer a lift, and still sends it as stored', async () => {
    const user = userEvent.setup();
    const stale: BarbellComplexResponse = {
      ...BEAR,
      components: [
        { lift: 'custom-gone', reps: 3, name: 'Deleted lift' },
        { lift: 'Front Squat', reps: 5, name: 'Front Squat' },
      ],
    };
    jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: { ...stale, name: 'Old bear' } });
    render(<ComplexesEditor initialComplexes={[stale]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
    expect(screen.getByLabelText('Lift 1')).toHaveDisplayValue('Deleted lift (no longer a lift)');
    await user.clear(screen.getByLabelText('Complex name'));
    await user.type(screen.getByLabelText('Complex name'), 'Old bear');
    await user.click(screen.getByRole('button', { name: 'Save complex' }));

    await waitFor(() =>
      expect(updateBarbellComplex).toHaveBeenCalledWith('c-bear', {
        name: 'Old bear',
        components: [
          { lift: 'custom-gone', reps: 3 },
          { lift: 'Front Squat', reps: 5 },
        ],
      }),
    );
  });

  it('deletes a complex once confirmed', async () => {
    const user = userEvent.setup();
    jest.mocked(deleteBarbellComplex).mockResolvedValue(undefined);
    render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
    expect(deleteBarbellComplex).not.toHaveBeenCalled();
    await user.click(screen.getByRole('button', { name: 'Yes, delete Bear' }));

    await waitFor(() => expect(deleteBarbellComplex).toHaveBeenCalledWith('c-bear'));
    expect(await screen.findByText('No complexes of your own yet.')).toBeInTheDocument();
    expect(screen.getByRole('status')).toHaveTextContent('Deleted Bear.');
  });

  it('shows a name clash from the API on the name field and keeps the form open', async () => {
    const user = userEvent.setup();
    jest
      .mocked(createBarbellComplex)
      .mockResolvedValue({ ok: false, conflictMessage: 'You already have a complex named "Bear"' });
    render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'New complex' }));
    await user.type(screen.getByLabelText('Complex name'), 'Bear');
    await user.selectOptions(screen.getByLabelText('Lift 1'), 'Deadlift');
    await user.selectOptions(screen.getByLabelText('Lift 2'), 'Front Squat');
    await user.click(screen.getByRole('button', { name: 'Save complex' }));

    const alert = await screen.findByRole('alert');
    expect(alert).toHaveTextContent('You already have a complex named "Bear"');
    expect(screen.getByLabelText('Complex name')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Complex name')).toHaveAccessibleDescription('You already have a complex named "Bear"');
    expect(screen.getByLabelText('Complex name')).toHaveFocus();
  });

  it('refuses a complex with an unchosen lift before sending it, pointing at that lift', async () => {
    const user = userEvent.setup();
    render(<ComplexesEditor initialComplexes={[]} customLifts={[]} />);
    await user.click(screen.getByRole('button', { name: 'New complex' }));
    await user.type(screen.getByLabelText('Complex name'), 'Half');
    await user.selectOptions(screen.getByLabelText('Lift 1'), 'Deadlift');
    await user.click(screen.getByRole('button', { name: 'Save complex' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Choose lift 2.');
    expect(screen.getByLabelText('Lift 2')).toHaveAttribute('aria-invalid', 'true');
    expect(screen.getByLabelText('Lift 2')).toHaveAccessibleDescription('Choose lift 2.');
    expect(screen.getByLabelText('Lift 2')).toHaveFocus();
    expect(screen.getByLabelText('Lift 1')).not.toHaveAttribute('aria-invalid');
    expect(createBarbellComplex).not.toHaveBeenCalled();
    expect(screen.getByRole('button', { name: 'Remove lift 1' })).toBeDisabled();
  });

  it('logs a failed delete and says so', async () => {
    const user = userEvent.setup();
    const err = new Error('network');
    jest.mocked(deleteBarbellComplex).mockRejectedValue(err);
    render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

    await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
    await user.click(screen.getByRole('button', { name: 'Yes, delete Bear' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t delete the complex. Try again.');
    expect(logClientError).toHaveBeenCalledWith('deleteBarbellComplex', err, { complexId: 'c-bear' });
    expect(screen.getByText('Bear')).toBeInTheDocument();
  });

  describe('interval timing (#1556)', () => {
    const TIMED: BarbellComplexResponse = { ...BEAR, interval: { workSeconds: 60, restSeconds: 30, rounds: 10 } };

    it('sets a complex’s timing, sends it and lists it', async () => {
      const user = userEvent.setup();
      jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: TIMED });
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      expect(screen.queryByLabelText('Work (seconds)')).not.toBeInTheDocument();
      await user.click(screen.getByLabelText('Time each round, with rest between'));
      for (const [label, value] of [
        ['Work (seconds)', '60'],
        ['Rest (seconds)', '30'],
        ['Rounds, at most', '10'],
      ] as const) {
        await user.clear(screen.getByLabelText(label));
        await user.type(screen.getByLabelText(label), value);
      }
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      await waitFor(() =>
        expect(updateBarbellComplex).toHaveBeenCalledWith('c-bear', {
          name: 'Bear',
          components: BEAR.components.map(({ lift, reps }) => ({ lift, reps })),
          interval: { workSeconds: 60, restSeconds: 30, rounds: 10 },
        }),
      );
      const list = within(await screen.findByRole('list', { name: 'Your complexes' }));
      expect(list.getByText(/60 s work, 30 s rest, up to 10 rounds/)).toBeInTheDocument();
    });

    it('opens a timed complex with its timing, and clears it when turned off', async () => {
      const user = userEvent.setup();
      jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: BEAR });
      render(<ComplexesEditor initialComplexes={[TIMED]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      expect(screen.getByLabelText('Time each round, with rest between')).toBeChecked();
      expect(screen.getByLabelText('Work (seconds)')).toHaveValue(60);
      expect(screen.getByLabelText('Rest (seconds)')).toHaveValue(30);
      expect(screen.getByLabelText('Rounds, at most')).toHaveValue(10);
      await user.click(screen.getByLabelText('Time each round, with rest between'));
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      await waitFor(() =>
        expect(updateBarbellComplex).toHaveBeenCalledWith('c-bear', expect.objectContaining({ interval: null })),
      );
    });

    // An empty field: the browser's own `min`/`max` check stops an out-of-range value first.
    it('refuses a missing timing field before sending it, pointing at the field', async () => {
      const user = userEvent.setup();
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      await user.click(screen.getByLabelText('Time each round, with rest between'));
      await user.clear(screen.getByLabelText('Rounds, at most'));
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      expect(screen.getByRole('alert')).toHaveTextContent('Rounds, at most must be a whole number from 1 to 25.');
      expect(screen.getByLabelText('Rounds, at most')).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByLabelText('Rounds, at most')).toHaveFocus();
      expect(updateBarbellComplex).not.toHaveBeenCalled();
    });

    it('allows only as many rounds as the complex’s lifts can log', async () => {
      const user = userEvent.setup();
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      await user.click(screen.getByLabelText('Time each round, with rest between'));
      expect(screen.getByLabelText('Rounds, at most')).toHaveAttribute('max', '25');
      await user.click(screen.getByRole('button', { name: 'Add lift' }));
      await user.click(screen.getByRole('button', { name: 'Add lift' }));
      // Four lifts take four set numbers a round, and set numbers stop at 50.
      expect(screen.getByLabelText('Rounds, at most')).toHaveAttribute('max', '12');
      await user.clear(screen.getByLabelText('Rounds, at most'));
      await user.selectOptions(screen.getByLabelText('Lift 3'), 'Push Press');
      await user.selectOptions(screen.getByLabelText('Lift 4'), 'Back Squat');
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      expect(screen.getByRole('alert')).toHaveTextContent('Rounds, at most must be a whole number from 1 to 12.');
      expect(updateBarbellComplex).not.toHaveBeenCalled();
    });
  });

  describe('own training max (#1571)', () => {
    const OWN: BarbellComplexResponse = { ...BEAR, trainingMax: 67.5 };
    const MAX_LABEL = 'Training max (lbs), optional';

    it('sets a complex’s own training max, sends it and lists it', async () => {
      const user = userEvent.setup();
      jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: OWN });
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      expect(screen.getByLabelText(MAX_LABEL)).toHaveValue(null);
      await user.type(screen.getByLabelText(MAX_LABEL), '67.5');
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      await waitFor(() =>
        expect(updateBarbellComplex).toHaveBeenCalledWith('c-bear', {
          name: 'Bear',
          components: BEAR.components.map(({ lift, reps }) => ({ lift, reps })),
          trainingMax: 67.5,
        }),
      );
      const list = within(await screen.findByRole('list', { name: 'Your complexes' }));
      expect(list.getByText(/training max 67\.5 lbs/)).toBeInTheDocument();
    });

    it('opens a complex with its own max, and clears it when emptied', async () => {
      const user = userEvent.setup();
      jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: BEAR });
      render(<ComplexesEditor initialComplexes={[OWN]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      expect(screen.getByLabelText(MAX_LABEL)).toHaveValue(67.5);
      await user.clear(screen.getByLabelText(MAX_LABEL));
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      await waitFor(() =>
        expect(updateBarbellComplex).toHaveBeenCalledWith('c-bear', expect.objectContaining({ trainingMax: null })),
      );
    });

    it('refuses a max of 0 before sending it, pointing at the field', async () => {
      const user = userEvent.setup();
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      await user.type(screen.getByLabelText(MAX_LABEL), '0');
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      expect(screen.getByRole('alert')).toHaveTextContent('Training max must be a number above 0, up to 10000.');
      expect(screen.getByLabelText(MAX_LABEL)).toHaveAttribute('aria-invalid', 'true');
      expect(screen.getByLabelText(MAX_LABEL)).toHaveFocus();
      expect(updateBarbellComplex).not.toHaveBeenCalled();
    });
  });

  it('gives every button a class, since globals.css strips a bare button’s border and background', async () => {
    const user = userEvent.setup();
    render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);
    const classed = () => {
      for (const button of screen.getAllByRole('button')) expect(button.className).not.toBe('');
    };
    await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
    classed();
    await user.click(screen.getByRole('button', { name: 'Keep it' }));
    await user.click(screen.getByRole('button', { name: 'New complex' }));
    classed();
  });

  describe('focus', () => {
    it('moves to the name when the form opens, and back to New complex on cancel and on save', async () => {
      const user = userEvent.setup();
      jest.mocked(updateBarbellComplex).mockResolvedValue({ ok: true, data: BEAR });
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'New complex' }));
      expect(screen.getByLabelText('Complex name')).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Cancel' }));
      expect(screen.getByRole('button', { name: 'New complex' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      expect(screen.getByLabelText('Complex name')).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Save complex' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'New complex' })).toHaveFocus());
    });

    it('moves to the confirm button when Delete asks, back to Delete on Keep it, and to New complex once deleted', async () => {
      const user = userEvent.setup();
      jest.mocked(deleteBarbellComplex).mockResolvedValue(undefined);
      render(<ComplexesEditor initialComplexes={[BEAR]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
      expect(screen.getByRole('button', { name: 'Yes, delete Bear' })).toHaveFocus();
      await user.click(screen.getByRole('button', { name: 'Keep it' }));
      expect(screen.getByRole('button', { name: 'Delete Bear' })).toHaveFocus();

      await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Bear' }));
      await waitFor(() => expect(screen.getByRole('button', { name: 'New complex' })).toHaveFocus());
    });

    it('moves to the lift now in the removed one’s place, or the last lift', async () => {
      const user = userEvent.setup();
      const three: BarbellComplexResponse = {
        ...BEAR,
        components: [...BEAR.components, { lift: 'Push Press', reps: 3, name: 'Push Press' }],
      };
      render(<ComplexesEditor initialComplexes={[three]} customLifts={[]} />);
      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));

      await user.click(screen.getByRole('button', { name: 'Remove lift 1' }));
      expect(screen.getByLabelText('Lift 1')).toHaveFocus();
      expect(screen.getByLabelText('Lift 1')).toHaveDisplayValue('Front Squat');
      await user.click(screen.getByRole('button', { name: 'Add lift' }));
      await user.click(screen.getByRole('button', { name: 'Remove lift 3' }));
      expect(screen.getByLabelText('Lift 2')).toHaveFocus();
    });

    it('moves to the lift added', async () => {
      const user = userEvent.setup();
      render(<ComplexesEditor initialComplexes={[]} customLifts={[]} />);
      await user.click(screen.getByRole('button', { name: 'New complex' }));

      await user.click(screen.getByRole('button', { name: 'Add lift' }));
      expect(screen.getByLabelText('Lift 3')).toHaveFocus();
    });
  });

  describe('a complex deleted while its form is open', () => {
    const PRESS: BarbellComplexResponse = { ...BEAR, id: 'c-press', name: 'Press flow' };

    it('closes the form when the open complex is deleted, and focuses New complex', async () => {
      const user = userEvent.setup();
      jest.mocked(deleteBarbellComplex).mockResolvedValue(undefined);
      render(<ComplexesEditor initialComplexes={[BEAR, PRESS]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Bear' }));

      await waitFor(() => expect(screen.getByRole('button', { name: 'New complex' })).toHaveFocus());
      expect(screen.queryByRole('form')).not.toBeInTheDocument();
    });

    it('keeps another complex’s form open, and focuses its name', async () => {
      const user = userEvent.setup();
      jest.mocked(deleteBarbellComplex).mockResolvedValue(undefined);
      render(<ComplexesEditor initialComplexes={[BEAR, PRESS]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Press flow' }));
      await user.click(screen.getByRole('button', { name: 'Delete Bear' }));
      await user.click(screen.getByRole('button', { name: 'Yes, delete Bear' }));

      await waitFor(() => expect(screen.getByLabelText('Complex name')).toHaveFocus());
      expect(screen.getByLabelText('Complex name')).toHaveValue('Press flow');
    });

    it('drops a complex deleted elsewhere when its save gets a 404, closing the form and saying why', async () => {
      const user = userEvent.setup();
      jest.mocked(updateBarbellComplex).mockRejectedValue(new ApiClientError("Complex 'c-bear' not found", 404));
      render(<ComplexesEditor initialComplexes={[BEAR, PRESS]} customLifts={[]} />);

      await user.click(screen.getByRole('button', { name: 'Edit Bear' }));
      await user.click(screen.getByRole('button', { name: 'Save complex' }));

      expect(await screen.findByRole('alert')).toHaveTextContent('That complex was deleted elsewhere, so it wasn’t saved.');
      expect(screen.queryByRole('form')).not.toBeInTheDocument();
      expect(screen.queryByText('Bear', { exact: true })).not.toBeInTheDocument();
      expect(screen.getByText('Press flow')).toBeInTheDocument();
      expect(screen.getByRole('button', { name: 'New complex' })).toHaveFocus();
    });
  });
});
