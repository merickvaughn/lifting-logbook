import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftEquipmentMark } from '@lifting-logbook/view-models';
import { patchLiftMetadata } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import EquipmentNote, { EquipmentSwapsProvider } from './EquipmentSwaps';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({ useRouter: () => ({ refresh }) }));
jest.mock('@/lib/client-api', () => ({ patchLiftMetadata: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const patch = patchLiftMetadata as unknown as jest.Mock;

const OPEN: LiftEquipmentMark = {
  lift: 'Squat',
  needs: 'a barbell and a squat rack',
  suggestions: ['Goblet Squat', 'Reverse Lunge', 'Step-Up', 'Split Squat', 'Wall Sit', 'Air Squat'],
  metadataLift: 'squat',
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

beforeEach(() => {
  jest.clearAllMocks();
  patch.mockResolvedValue({});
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
    expect(patch).toHaveBeenCalledWith('squat', { substitutions: ['Goblet Squat', 'Front Squat'] });
    expect(refresh).toHaveBeenCalledTimes(1);
    expect(await screen.findByText('Saved: Goblet Squat takes Squat’s place.')).toBeInTheDocument();

    // The refreshed row keeps the keyboard's place.
    rerender(ui(SWAPPED, { stoodIn: true }));
    expect(screen.getByText('In place of Squat, which needs a barbell and a squat rack.')).toBeInTheDocument();
    await waitFor(() => expect(screen.getByRole('button', { name: 'Change the swap for Squat' })).toHaveFocus());
  });

  it('goes back to the lift by taking off the swap only', async () => {
    const user = userEvent.setup();
    render(ui(SWAPPED));
    expect(
      screen.getByText('Needs a barbell and a squat rack. Your workouts use Goblet Squat instead.'),
    ).toBeInTheDocument();
    await user.click(screen.getByRole('button', { name: 'Change the swap for Squat' }));
    await user.click(screen.getByRole('button', { name: 'Go back to Squat' }));
    expect(patch).toHaveBeenCalledWith('squat', { substitutions: ['Front Squat'] });
    expect(await screen.findByText('Saved: Squat is back in your workouts.')).toBeInTheDocument();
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
    expect(logClientError).toHaveBeenCalledWith('patchLiftMetadata', expect.any(Error), { lift: 'squat' });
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
