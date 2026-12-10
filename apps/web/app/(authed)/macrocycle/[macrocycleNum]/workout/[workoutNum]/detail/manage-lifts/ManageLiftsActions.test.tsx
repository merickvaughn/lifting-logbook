import { render, screen, waitFor, within } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ManageLiftsActions from './ManageLiftsActions';
import { upsertLiftOverride } from '@/lib/client-api';
import { ApiClientError } from '@lifting-logbook/api-client';

jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh: jest.fn() }),
}));

jest.mock('@/lib/client-api', () => ({
  upsertLiftOverride: jest.fn(),
}));

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockUpsert = upsertLiftOverride as jest.MockedFunction<typeof upsertLiftOverride>;

// A day that plans Squat twice lists it twice (#1027).
const lifts = [
  { lift: 'Squat', sets: [], planned: true },
  { lift: 'Bench Press', sets: [], planned: true },
  { lift: 'Squat', sets: [], planned: true, occurrence: 1 },
];

describe('ManageLiftsActions — a lift planned twice in a day (#1027)', () => {
  it('renders each occurrence as its own row, without a duplicate-key error', () => {
    const consoleError = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    try {
      render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={lifts} />);
      expect(screen.getAllByRole('listitem')).toHaveLength(3);
      expect(consoleError).not.toHaveBeenCalled();
    } finally {
      consoleError.mockRestore();
    }
  });

  it('marks only the row being removed as pending', async () => {
    const user = userEvent.setup();
    let finish: () => void = () => undefined;
    mockUpsert.mockReturnValue(new Promise((resolve) => (finish = () => resolve(undefined as never))));
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={lifts} />);

    const [firstSquatRemove] = screen.getAllByRole('button', { name: /^Remove / });
    if (!firstSquatRemove) throw new Error('expected a Remove button per row');
    await user.click(firstSquatRemove);

    expect(screen.getAllByText('…')).toHaveLength(1);
    // The pending button says it's busy, since its "…" isn't in its name (#1868).
    expect(firstSquatRemove).toHaveAttribute('aria-busy', 'true');
    finish();
    await waitFor(() => expect(screen.queryByText('…')).not.toBeInTheDocument());
  });

  // #1868: the row buttons repeat on every row, so each names its lift, and Remove says its scope.
  it('names the lift in each row button, and says Remove is for this workout only', () => {
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={lifts} />);

    const bench = screen.getAllByRole('listitem')[1] as HTMLElement;
    expect(within(bench).getByRole('link', { name: 'Edit Bench Press' })).toBeInTheDocument();
    expect(within(bench).getByRole('link', { name: 'Replace Bench Press' })).toBeInTheDocument();
    expect(within(bench).getByRole('button', { name: 'Remove Bench Press from this workout' })).toBeInTheDocument();
    expect(
      screen.getByText('Remove takes a lift out of this workout only. To bring it back, add it again with Add Lift.'),
    ).toBeInTheDocument();

    // The two Squat rows' buttons name which Squat they act on.
    expect(screen.getByRole('link', { name: 'Replace Squat (1 of 2)' })).toBeInTheDocument();
    expect(screen.getByRole('button', { name: 'Remove Squat (2 of 2) from this workout' })).toBeInTheDocument();
  });

  it('removes and replaces the second Squat by its occurrence, leaving the first alone (#1637)', async () => {
    const user = userEvent.setup();
    mockUpsert.mockResolvedValue(undefined as never);
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={lifts} />);

    const replaces = screen.getAllByRole('link', { name: /^Replace / });
    expect(replaces[0]).toHaveAttribute('href', expect.not.stringContaining('occurrence'));
    expect(replaces[2]).toHaveAttribute('href', expect.stringContaining('&replacing=Squat&occurrence=1'));

    const removes = screen.getAllByRole('button', { name: /^Remove / });
    await user.click(removes[2] as HTMLElement);
    expect(mockUpsert).toHaveBeenLastCalledWith('my-program', 1, 1, { action: 'remove', lift: 'Squat', occurrence: 1 }, undefined);
    await user.click(removes[0] as HTMLElement);
    expect(mockUpsert).toHaveBeenLastCalledWith('my-program', 1, 1, { action: 'remove', lift: 'Squat' }, undefined);
  });
});

describe('ManageLiftsActions — a complex slot (#1495)', () => {
  const withComplex = [
    { lift: 'Squat', sets: [], planned: true },
    { lift: 'complex:c-bear', sets: [], planned: true },
  ];

  it('names the complex, and offers no lift-metadata Edit for it', () => {
    render(
      <ManageLiftsActions
        program="my-program"
        macrocycleNum={1}
        workoutNum={1}
        lifts={withComplex}
        complexes={[{ id: 'c-bear', name: 'Bear' }]}
      />,
    );
    const [squat, bear] = screen.getAllByRole('listitem');
    expect(bear).toHaveTextContent('Bear');
    expect(screen.queryByText(/complex:/)).not.toBeInTheDocument();
    expect(within(squat as HTMLElement).getByRole('link', { name: /^Edit / })).toBeInTheDocument();
    expect(within(bear as HTMLElement).queryByRole('link', { name: /^Edit / })).not.toBeInTheDocument();
    expect(within(bear as HTMLElement).getByRole('link', { name: /^Replace / })).toBeInTheDocument();
  });

  it('calls a complex it wasn’t given unknown, not by its id', () => {
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={withComplex} />);
    expect(screen.getByText('Unknown complex')).toBeInTheDocument();
    expect(screen.queryByText(/complex:/)).not.toBeInTheDocument();
  });
});

describe('ManageLiftsActions — a lift stored under an id (#1807)', () => {
  // Import stores a custom lift's sets under its id (#1291) and a catalog lift under its catalog
  // id (#1118).
  const byId = [
    { lift: 'custom-lift-zc', sets: [], planned: true },
    { lift: 'barbell-row', sets: [], planned: true },
  ];
  const customLifts = [{ id: 'custom-lift-zc', name: 'Zercher Carry' }];

  it('lists each row by its name, keeping the stored lift in its links', () => {
    render(
      <ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={byId} customLifts={customLifts} />,
    );
    const [custom, row] = screen.getAllByRole('listitem') as HTMLElement[];
    expect(custom).toHaveTextContent('Zercher Carry');
    expect(row).toHaveTextContent('Barbell Row');
    expect(screen.queryByText(/custom-lift-zc|barbell-row/)).not.toBeInTheDocument();

    expect(within(custom as HTMLElement).getByRole('link', { name: /^Edit / })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/1/detail/manage-lifts/edit/custom-lift-zc',
    );
    expect(within(row as HTMLElement).getByRole('link', { name: /^Edit / })).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/1/detail/manage-lifts/edit/barbell-row',
    );
    expect(within(custom as HTMLElement).getByRole('link', { name: /^Replace / })).toHaveAttribute(
      'href',
      expect.stringContaining('&replacing=custom-lift-zc'),
    );
  });

  it.each([
    ['custom-lift-zc', 0, 'Zercher Carry'],
    ['barbell-row', 1, 'Barbell Row'],
  ])('removes %s by the stored lift and names it in a failure', async (lift, row, name) => {
    const user = userEvent.setup();
    mockUpsert.mockRejectedValue(new Error('down'));
    render(
      <ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={byId} customLifts={customLifts} />,
    );

    await user.click(screen.getAllByRole('button', { name: /^Remove / })[row] as HTMLElement);

    expect(mockUpsert).toHaveBeenLastCalledWith('my-program', 1, 1, { action: 'remove', lift }, undefined);
    expect(await screen.findByText(`Failed to remove ${name}. Please try again.`)).toBeInTheDocument();
  });

  it('shows a custom lift by its id when it wasn’t given the custom lifts', () => {
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={byId} />);
    expect(screen.getAllByRole('listitem')[0]).toHaveTextContent('custom-lift-zc');
  });
});

describe('ManageLiftsActions — a lift the workout no longer lists (#1777)', () => {
  it('shows the API’s reload message when the remove names a lift the page is out of date about', async () => {
    const user = userEvent.setup();
    const message = 'That lift is no longer on this workout. Reload the page to see its lifts.';
    mockUpsert.mockRejectedValue(new ApiClientError(message, 409, 'lift-occurrence-not-listed'));
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} workoutNum={1} lifts={lifts} />);

    await user.click(screen.getByRole('button', { name: 'Remove Squat (2 of 2) from this workout' }));

    expect(await screen.findByText(message)).toBeInTheDocument();
    expect(screen.queryByText(/Please try again/)).not.toBeInTheDocument();
  });
});

describe('ManageLiftsActions — the macrocycle id (#1198)', () => {
  it('links Replace to the picker with the macrocycle id, so the picker needs no workout read', () => {
    render(<ManageLiftsActions program="my-program" macrocycleNum={1} macrocycleId="mc-a" workoutNum={1} lifts={lifts} />);
    const [replace] = screen.getAllByRole('link', { name: /^Replace / });
    expect(replace).toHaveAttribute(
      'href',
      '/macrocycle/1/workout/1/detail/manage-lifts/pick?action=replace&replacing=Squat&macrocycleId=mc-a',
    );
  });
});
