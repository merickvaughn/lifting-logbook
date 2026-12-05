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
const squat = [{ lift: 'Squat', name: 'Squat' }];

describe('DuplicateLiftAdvisory (#1109)', () => {
  beforeEach(() => {
    mockUpsert.mockReset();
    refresh.mockReset();
  });

  it('renders nothing without a duplicate', () => {
    const { container } = render(<DuplicateLiftAdvisory {...props} lifts={[]} />);
    expect(container).toBeEmptyDOMElement();
  });

  it('names a complex by its name, and saves the answer under the stored lift', async () => {
    mockUpsert.mockResolvedValue(undefined as never);
    render(<DuplicateLiftAdvisory {...props} lifts={[{ lift: 'complex:c1', name: 'Bear' }]} />);
    expect(screen.getByRole('status')).toHaveTextContent('Bear is listed more than once');
    await userEvent.setup().click(screen.getByRole('button', { name: 'Combine Bear' }));
    expect(mockUpsert).toHaveBeenCalledWith('p', 1, 3, { action: 'combine', lift: 'complex:c1' }, 'm1');
  });

  it('saves Combine as a combine override for the lift and refreshes', async () => {
    mockUpsert.mockResolvedValue(undefined as never);
    render(<DuplicateLiftAdvisory {...props} lifts={squat} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Combine Squat' }));
    expect(mockUpsert).toHaveBeenCalledWith('p', 1, 3, { action: 'combine', lift: 'Squat' }, 'm1');
    await waitFor(() => expect(refresh).toHaveBeenCalled());
  });

  it('saves Leave as-is as a keep override', async () => {
    mockUpsert.mockResolvedValue(undefined as never);
    render(<DuplicateLiftAdvisory {...props} lifts={squat} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Leave Squat as-is' }));
    expect(mockUpsert).toHaveBeenCalledWith('p', 1, 3, { action: 'keep', lift: 'Squat' }, 'm1');
  });

  it('says so when the answer could not be saved, and does not refresh', async () => {
    mockUpsert.mockRejectedValue(new Error('boom'));
    render(<DuplicateLiftAdvisory {...props} lifts={squat} />);
    await userEvent.setup().click(screen.getByRole('button', { name: 'Combine Squat' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('Failed to save your answer for Squat');
    expect(refresh).not.toHaveBeenCalled();
  });
});
