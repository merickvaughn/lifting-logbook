import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import type { LiftEquipmentMark } from '@lifting-logbook/view-models';
import { fetchAllLiftMetadata, patchLiftMetadata } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import EquipmentNote, { EquipmentSwapsProvider } from './EquipmentSwaps';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({ fetchAllLiftMetadata: jest.fn(), patchLiftMetadata: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const patch = patchLiftMetadata as unknown as jest.Mock;
const read = fetchAllLiftMetadata as unknown as jest.Mock;

const OPEN: LiftEquipmentMark = {
  lift: 'Squat',
  needs: 'a barbell and a squat rack',
  suggestions: ['Goblet Squat', 'Reverse Lunge', 'Step-Up', 'Split Squat', 'Wall Sit', 'Air Squat'],
  metadataLift: 'Back Squat',
  storedUnder: 'Back Squat',
  substitutions: ['Front Squat'],
  withoutSwaps: ['Front Squat'],
};
const SWAPPED: LiftEquipmentMark = {
  ...OPEN,
  swap: 'Goblet Squat',
  suggestions: ['Reverse Lunge'],
  substitutions: ['Goblet Squat', 'Front Squat'],
};

type NoteProps = Partial<Parameters<typeof EquipmentNote>[0]>;
const ui = (mark: LiftEquipmentMark, props: NoteProps = {}) => (
  <EquipmentSwapsProvider>
    <EquipmentNote slot="0" mark={mark} name="Squat" {...props} />
  </EquipmentSwapsProvider>
);

let stored: string[] = [];
/** Rows stored besides the lift's own, read back before a save. */
let others: { lift: string; substitutions: string[] }[] = [];

/** The message is read out from a live region, and shown under the lift the save changed. */
async function expectSaved(text: string) {
  await waitFor(() => expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent(text));
  expect(document.querySelector('[data-equipment-slot="0"]')).toHaveTextContent(text);
}

beforeEach(() => {
  jest.clearAllMocks();
  patch.mockResolvedValue({});
  // The stored list is what the page showed, unless a test says otherwise.
  read.mockImplementation(async () => [{ lift: 'Back Squat', substitutions: stored }, ...others]);
  stored = OPEN.substitutions;
  others = [];
});

describe('EquipmentNote (#2288)', () => {
  it('says what the lift needs, and saves a chosen swap first, keeping the other substitutions', async () => {
    const user = userEvent.setup();
    const { rerender } = render(ui(OPEN));
    expect(screen.getByText('Needs a barbell and a squat rack.')).toBeInTheDocument();
    expect(screen.queryByRole('button', { name: 'Goblet Squat' })).not.toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    expect(screen.queryByRole('button', { name: 'Air Squat' })).not.toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Show all 6' }));
    expect(screen.getByRole('button', { name: 'Air Squat' })).toBeInTheDocument();

    await user.click(screen.getByRole('button', { name: 'Goblet Squat' }));
    expect(read).toHaveBeenCalledTimes(1);
    // The list the page showed goes with it, so the API saves nothing over a changed one (#2536).
    expect(patch).toHaveBeenCalledWith('Back Squat', {
      substitutions: ['Goblet Squat', 'Front Squat'],
      expectedSubstitutions: ['Front Squat'],
    });
    expect(refresh).toHaveBeenCalledTimes(1);
    await expectSaved('Saved: Goblet Squat takes Squat’s place.');

    // The refreshed row keeps the keyboard's place.
    rerender(ui(SWAPPED, { stoodIn: true }));
    expect(screen.getByText('In place of Squat, which needs a barbell and a squat rack.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change swap for Squat' })).toHaveFocus());
  });

  it('goes back to the lift by taking off the swap only', async () => {
    stored = SWAPPED.substitutions;
    const user = userEvent.setup();
    render(ui(SWAPPED));
    expect(
      screen.getByText('Needs a barbell and a squat rack. Your workouts use Goblet Squat instead.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Go back to Squat' }));
    expect(patch).toHaveBeenCalledWith('Back Squat', {
      substitutions: ['Front Squat'],
      expectedSubstitutions: ['Goblet Squat', 'Front Squat'],
    });
    await expectSaved('Saved: Squat is back in your workouts.');
  });

  it('keeps the choices open, with the keyboard where it was, when the save fails', async () => {
    patch.mockRejectedValue(new Error('API down'));
    const user = userEvent.setup();
    render(ui(OPEN));
    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Goblet Squat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save the swap. Please try again.');
    expect(screen.getByRole('button', { name: 'Goblet Squat' })).toHaveFocus();
    expect(refresh).not.toHaveBeenCalled();
    expect(logClientError).toHaveBeenCalledWith('saveEquipmentSwap', expect.any(Error), { lift: 'Back Squat' });
  });

  it('saves nothing over a list changed since the page loaded, and shows it as saved', async () => {
    stored = ['Front Squat', 'Leg Press'];
    const user = userEvent.setup();
    render(ui(OPEN));
    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Goblet Squat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This lift’s substitutions changed since the page loaded.');
    expect(patch).not.toHaveBeenCalled();
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('saves nothing when the lift now reads another row, as one saved from its own page under its own name', async () => {
    others = [{ lift: 'Squat', substitutions: ['Leg Press'] }];
    const user = userEvent.setup();
    render(ui(OPEN));
    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Goblet Squat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('This lift’s substitutions changed since the page loaded.');
    expect(patch).not.toHaveBeenCalled();
  });

  it('shows a list changed between the read and the save as saved, when the API refuses it (#2536)', async () => {
    patch.mockRejectedValue(new ApiClientError('changed', 409, 'lift-substitutions-changed'));
    const user = userEvent.setup();
    render(ui(OPEN));
    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Goblet Squat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent(
      'This lift’s substitutions changed since the page loaded. They now show as saved; please choose again.',
    );
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(logClientError).not.toHaveBeenCalled();
    expect(document.querySelector('[aria-live="polite"]')).toHaveTextContent('');
  });

  it('says what going back takes off, besides the swap', async () => {
    const mark = { ...SWAPPED, substitutions: ['Goblet Squat', 'Split Squat', 'Front Squat'] };
    const user = userEvent.setup();
    render(ui(mark));
    await user.click(screen.getByRole('button', { name: 'Change swap for Squat' }));
    expect(screen.getByText('Now Goblet Squat takes its place.')).toBeInTheDocument();
    expect(screen.getByText('Going back also takes Split Squat off Squat’s substitutions, since it would take its place.')).toBeInTheDocument();
  });

  it('moves the keyboard to the first lift "Show all" adds', async () => {
    const user = userEvent.setup();
    render(ui(OPEN));
    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    screen.getByRole('button', { name: 'Show all 6' }).focus();
    await user.keyboard('{Enter}');
    expect(screen.getByRole('button', { name: 'Air Squat' })).toHaveFocus();
  });

  it('saves once when pressed twice', async () => {
    patch.mockReturnValue(new Promise(() => undefined));
    const user = userEvent.setup();
    render(ui(OPEN));
    await user.click(screen.getByRole('button', { name: 'Choose a swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Goblet Squat' }));
    await user.click(screen.getByRole('button', { name: 'Reverse Lunge' }));
    expect(patch).toHaveBeenCalledTimes(1);
  });

  it('says so when nothing fits, offering no choices', () => {
    render(ui({ ...OPEN, suggestions: [] }));
    expect(screen.getByText(/No lift for the same muscles fits the equipment you have\./)).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });

  it('sends a slot changed by hand to Manage Lifts, and offers no change while locked', () => {
    const { rerender } = render(ui(SWAPPED, { manageHref: '/manage' }));
    expect(screen.getByRole('link', { name: 'Swap it in Manage Lifts' })).toHaveAttribute('href', '/manage');
    expect(screen.queryByText(/Your workouts use/)).not.toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();

    rerender(ui(OPEN, { locked: true }));
    expect(screen.getByText('Needs a barbell and a squat rack.')).toBeInTheDocument();
    expect(screen.queryByRole('button')).not.toBeInTheDocument();
  });
});
