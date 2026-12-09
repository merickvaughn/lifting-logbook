import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import UnitForm from './UnitForm';
import { saveLengthUnit, saveUnit } from './actions';

jest.mock('./actions', () => ({
  saveUnit: jest.fn(),
  saveLengthUnit: jest.fn(),
}));

const mockSave = saveUnit as jest.MockedFunction<typeof saveUnit>;
const mockSaveLength = saveLengthUnit as jest.MockedFunction<typeof saveLengthUnit>;
const SETTINGS = {
  activeProgram: null,
  workoutSchedule: null,
  defaultWeightIncrement: null,
  unit: 'kg' as const,
  lengthUnit: 'cm' as const,
  defaultProgression: null,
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

  it('saves a length unit the lifter changed, and the weight unit with it', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({ ...SETTINGS, unit: 'lbs', lengthUnit: 'in' });
    mockSaveLength.mockResolvedValue({ ...SETTINGS, unit: 'lbs', lengthUnit: 'cm' });
    render(<UnitForm initialUnit="lbs" initialLengthUnit="in" />);
    await user.selectOptions(screen.getByLabelText('Length unit'), 'cm');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSaveLength).toHaveBeenCalledWith('cm'));
    expect(mockSave).toHaveBeenCalledWith('lbs');
    expect(screen.getByLabelText('Length unit')).toHaveValue('cm');
  });

  it('leaves an unchosen length unit unsaved, so it keeps following the weight unit', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue(SETTINGS);
    render(<UnitForm initialUnit="lbs" initialLengthUnit="in" />);
    await user.selectOptions(screen.getByLabelText('Weight unit'), 'kg');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('kg'));
    expect(mockSaveLength).not.toHaveBeenCalled();
    // The API now reads cm for the kg lifter, and the form shows it.
    expect(screen.getByLabelText('Length unit')).toHaveValue('cm');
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
    });

    render(<UnitForm initialUnit="lbs" />);
    await user.selectOptions(screen.getByLabelText('Weight unit'), 'kg');
    await user.click(screen.getByRole('button', { name: 'Save' }));

    await waitFor(() => expect(mockSave).toHaveBeenCalledWith('kg'));
    expect(await screen.findByText(/^Saved at /)).toBeInTheDocument();
  });

  it('shows an error message when the save fails', async () => {
    const user = userEvent.setup();
    mockSave.mockRejectedValue(new Error('network down'));

    render(<UnitForm initialUnit="lbs" />);
    await user.click(screen.getByRole('button', { name: 'Save' }));

    expect(await screen.findByRole('alert')).toHaveTextContent('network down');
  });
});
