import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UnitForm from './UnitForm';
import { logClientError } from '@/lib/log-client-error';
import { saveUnit } from './actions';

jest.mock('./actions', () => ({ saveUnit: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockSave = saveUnit as jest.MockedFunction<typeof saveUnit>;
const SETTINGS = {
  activeProgram: null,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: 'kg' as const,
  lengthUnit: 'cm' as const,
  defaultProgression: null,
  bodyFatFormula: null,
  midThighDistanceCm: 15,
  phaseSuggestionDays: 14,
  complianceGoal: 90,
};

describe('UnitForm', () => {
  beforeEach(() => {
    jest.clearAllMocks();
  });

  it('defaults the select to lbs when no unit is set yet', () => {
    render(<UnitForm initialUnit={null} />);
    expect(screen.getByLabelText('Weight unit')).toHaveValue('lbs');
  });

  it('preselects the stored unit', () => {
    render(<UnitForm initialUnit="kg" />);
    expect(screen.getByLabelText('Weight unit')).toHaveValue('kg');
  });

  it('lists exactly the two allowed units', () => {
    render(<UnitForm initialUnit={null} />);
    const options = (label: string) =>
      [...(screen.getByLabelText(label) as HTMLSelectElement).options].map((o) => o.value);
    expect(options('Weight unit')).toEqual(['lbs', 'kg']);
    expect(options('Length unit')).toEqual(['in', 'cm']);
  });

  it('preselects the length unit the settings read (#1866)', () => {
    render(<UnitForm initialUnit="kg" initialLengthUnit="cm" />);
    expect(screen.getByLabelText('Length unit')).toHaveValue('cm');
  });

  it('saves a length unit the lifter changed, with the weight unit in one write', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({ ...SETTINGS, unit: 'lbs', lengthUnit: 'cm' });
    render(<UnitForm initialUnit="lbs" initialLengthUnit="in" />);
    await user.selectOptions(screen.getByLabelText('Length unit'), 'cm');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('lbs', 'cm'));
    expect(mockSave).toHaveBeenCalledTimes(1);
    expect(screen.getByLabelText('Length unit')).toHaveValue('cm');
  });

  it('leaves an unchanged length unit unsent when the weight unit is unchanged too', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({ ...SETTINGS, unit: 'lbs', lengthUnit: 'in' });
    render(<UnitForm initialUnit="lbs" initialLengthUnit="in" />);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('lbs', undefined));
  });

  it('has the length unit follow a weight-unit change in the form, and saves what it shows', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(SETTINGS);
    render(<UnitForm initialUnit="lbs" initialLengthUnit="in" />);
    await user.selectOptions(screen.getByLabelText('Weight unit'), 'kg');
    expect(screen.getByLabelText('Length unit')).toHaveValue('cm');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('kg', 'cm'));
    expect(screen.getByLabelText('Length unit')).toHaveValue('cm');
  });

  it('keeps a length unit the lifter picked when the weight unit changes', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({ ...SETTINGS, unit: 'kg', lengthUnit: 'in' });
    render(<UnitForm initialUnit="lbs" initialLengthUnit="in" />);
    await user.selectOptions(screen.getByLabelText('Weight unit'), 'kg');
    await user.selectOptions(screen.getByLabelText('Length unit'), 'in');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    // Sent, though it equals what the API read before: with kg, an unsent length unit would read cm.
    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('kg', 'in'));
    expect(screen.getByLabelText('Length unit')).toHaveValue('in');
  });

  it('saves the selected unit and shows a confirmation', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({
      activeProgram: null,
      workoutSchedule: null,
      defaultWeightIncrement: null,
      unit: 'kg',
      lengthUnit: 'cm',
      defaultProgression: null,
      bodyFatFormula: null,
      midThighDistanceCm: 15,
      phaseSuggestionDays: 14,
      complianceGoal: 90,
    });

    render(<UnitForm initialUnit="lbs" />);
    await user.selectOptions(screen.getByLabelText('Weight unit'), 'kg');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('kg', 'cm'));
    expect(await screen.findByText(/^Saved at /)).toBeInTheDocument();
    // Announced by a screen reader (#1889).
    expect(screen.getByRole('status')).toHaveTextContent(/^Saved at /);
  });

  it('shows an error message when the save fails', async () => {
    const user = userEvent.setup();
    mockSave.mockRejectedValue(new Error('network down'));

    render(<UnitForm initialUnit="lbs" />);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('network down');
    expect(logClientError).toHaveBeenCalledWith('saveUnit', expect.any(Error), { unit: 'lbs', lengthUnit: 'in' });
  });
});
