import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { UserSettingsResponse } from '@lifting-logbook/types';
import MidThighDistanceForm from './MidThighDistanceForm';
import { logClientError } from '@/lib/log-client-error';
import { saveMidThighDistance } from './actions';

jest.mock('./actions', () => ({ saveMidThighDistance: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockSave = saveMidThighDistance as jest.MockedFunction<typeof saveMidThighDistance>;
const settings = (midThighDistanceCm: number): UserSettingsResponse => ({
  activeProgram: null,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: null,
  lengthUnit: 'in',
  defaultProgression: null,
  bodyFatFormula: null,
  midThighDistanceCm,
  phaseSuggestionDays: 14,
  complianceGoal: 90,
});

describe('MidThighDistanceForm (#2272)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('shows the distance in the length unit', () => {
    render(<MidThighDistanceForm initialDistanceCm={15.24} lengthUnit="in" />);
    expect(screen.getByLabelText('Distance above the kneecap (in)')).toHaveValue(6);
  });

  it('converts the shown distance when the length unit changes on the page', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(settings(15));
    const { rerender } = render(<MidThighDistanceForm initialDistanceCm={15.24} lengthUnit="in" />);
    rerender(<MidThighDistanceForm initialDistanceCm={15} lengthUnit="cm" />);
    expect(screen.getByLabelText('Distance above the kneecap (cm)')).toHaveValue(15);
    await user.click(screen.getByRole('button', { name: 'Save distance' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith(15));
  });

  it('saves a distance entered in inches as cm, and shows what the API saved', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(settings(17.78));
    render(<MidThighDistanceForm initialDistanceCm={15.24} lengthUnit="in" />);
    const field = screen.getByLabelText('Distance above the kneecap (in)');
    await user.clear(field);
    await user.type(field, '7');
    await user.click(screen.getByRole('button', { name: 'Save distance' }));
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith(17.78));
    expect(await screen.findByText(/Saved at/)).toBeInTheDocument();
    expect(field).toHaveValue(7);
  });

  it('refuses a distance outside the limits without saving', async () => {
    const user = userEvent.setup();
    render(<MidThighDistanceForm initialDistanceCm={15} lengthUnit="cm" />);
    const field = screen.getByLabelText('Distance above the kneecap (cm)');
    await user.clear(field);
    await user.type(field, '40');
    await user.click(screen.getByRole('button', { name: 'Save distance' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a distance from 5 to 30 cm.');
    expect(mockSave).not.toHaveBeenCalled();
  });

  it('reports a failed save and logs it without the value', async () => {
    const user = userEvent.setup();
    mockSave.mockRejectedValue(new Error('API down'));
    render(<MidThighDistanceForm initialDistanceCm={15} lengthUnit="cm" />);
    await user.click(screen.getByRole('button', { name: 'Save distance' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('API down');
    expect(logClientError).toHaveBeenCalledWith('saveMidThighDistance', expect.any(Error));
  });
});
