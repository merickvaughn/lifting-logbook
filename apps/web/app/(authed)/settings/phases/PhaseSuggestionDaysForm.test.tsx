import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserSettingsResponse } from '@lifting-logbook/types';
import PhaseSuggestionDaysForm from './PhaseSuggestionDaysForm';
import { logClientError } from '@/lib/log-client-error';
import { savePhaseSuggestionDays } from './actions';

jest.mock('./actions', () => ({ savePhaseSuggestionDays: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockSave = savePhaseSuggestionDays as jest.MockedFunction<typeof savePhaseSuggestionDays>;
const settings = (phaseSuggestionDays: number): UserSettingsResponse => ({
  activeProgram: null,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: null,
  lengthUnit: 'in',
  defaultProgression: null,
  bodyFatFormula: null,
  midThighDistanceCm: 15.24,
  phaseSuggestionDays,
  complianceGoal: 90,
});

const LABEL = 'Suggest a phase’s focus block on Focus work this many days before it starts';

describe('PhaseSuggestionDaysForm (#2478)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the saved days', () => {
    render(<PhaseSuggestionDaysForm initialDays={21} />);
    expect(screen.getByLabelText(LABEL)).toHaveValue(21);
  });

  it('saves the days entered, and shows what the API saved', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(settings(30));
    render(<PhaseSuggestionDaysForm initialDays={14} />);
    const field = screen.getByLabelText(LABEL);
    await user.clear(field);
    await user.type(field, '30');
    await user.click(screen.getByRole('button', { name: 'Save lead time' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith(30));
    expect(await screen.findByText(/Saved at/)).toBeInTheDocument();
    expect(field).toHaveValue(30);
  });

  it('saves 0, which waits for the phase to start, rather than reading it as empty', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(settings(0));
    render(<PhaseSuggestionDaysForm initialDays={14} />);
    const field = screen.getByLabelText(LABEL);
    await user.clear(field);
    await user.type(field, '0');
    await user.click(screen.getByRole('button', { name: 'Save lead time' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith(0));
  });

  it.each(['61', '-1', '1.5'])('refuses %s without saving', async (entered) => {
    const user = userEvent.setup();
    render(<PhaseSuggestionDaysForm initialDays={14} />);
    const field = screen.getByLabelText(LABEL);
    await user.clear(field);
    await user.type(field, entered);
    await user.click(screen.getByRole('button', { name: 'Save lead time' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a whole number of days from 0 to 60.');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('clears to the default when the field is left empty, and shows the default', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(settings(14));
    render(<PhaseSuggestionDaysForm initialDays={30} />);
    const field = screen.getByLabelText(LABEL);
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: 'Save lead time' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith(null));
    await waitFor(() => expect(field).toHaveValue(14));
  });

  it('reports a failed save and logs it without the value', async () => {
    const user = userEvent.setup();
    const down = new Error('API down');
    mockSave.mockRejectedValue(down);
    render(<PhaseSuggestionDaysForm initialDays={14} />);
    await user.click(screen.getByRole('button', { name: 'Save lead time' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('API down');
    expect(logClientError).toHaveBeenCalledWith('savePhaseSuggestionDays', down);
    expect(screen.queryByText(/Saved at/)).toBeNull();
  });
});
