import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import DuplicateLiftAdvisory from './DuplicateLiftAdvisory';
import { upsertLiftOverride } from '@/lib/client-api';

const refresh = jest.fn();
jest.mock('next/navigation', () => ({
  useRouter: () => ({ refresh }),
}));
jest.mock('@/lib/client-api', () => ({
  upsertLiftOverride: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockUpsert = upsertLiftOverride as jest.MockedFunction<typeof upsertLiftOverride>;

const props = { program: 'p', macrocycleNum: 1, macrocycleId: 'm1', workoutNum: 3 };

describe('DuplicateLiftAdvisory (#1109)', () => {
  beforeEach(() => {
    mockUpsert.mockReset();
    refresh.mockReset();
  });

  it('renders nothing without a duplicate', () => {
    const { container } = render(<DuplicateLiftAdvisory {...props} lifts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('saves Combine as a combine override for the lift and refreshes', async () => {
    mockUpsert.mockResolvedValue(undefined as never);
    render(<DuplicateLiftAdvisory {...props} lifts={['Squat']} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Combine Squat' }));
    expect(mockUpsert).toHaveBeenCalledWith('p', 1, 3, { action: 'combine', lift: 'Squat' }, 'm1');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('saves Leave as-is as a keep override', async () => {
    mockUpsert.mockResolvedValue(undefined as never);
    render(<DuplicateLiftAdvisory {...props} lifts={['Squat']} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Leave Squat as-is' }));
    expect(mockUpsert).toHaveBeenCalledWith('p', 1, 3, { action: 'keep', lift: 'Squat' }, 'm1');
  });

  it('says so when the answer could not be saved, and does not refresh', async () => {
    mockUpsert.mockRejectedValue(new Error('boom'));
    render(<DuplicateLiftAdvisory {...props} lifts={['Squat']} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Combine Squat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save your answer for Squat');
    expect(refresh).not.toHaveBeenCalled();
  });
});
