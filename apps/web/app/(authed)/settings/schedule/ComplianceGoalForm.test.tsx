import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import ComplianceGoalForm from './ComplianceGoalForm';
import { saveComplianceGoal } from './actions';

jest.mock('./actions', () => ({ saveComplianceGoal: jest.fn() }));

const mockSave = saveComplianceGoal as jest.MockedFunction<typeof saveComplianceGoal>;

describe('ComplianceGoalForm (#3339)', () => {
  let errorSpy: jest.SpyInstance;

  beforeEach(() => {
    jest.clearAllMocks();
    errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
  });

  afterEach(() => errorSpy.mockRestore());

  // spec: requirement-321
  it('saves the goal typed and says when', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({ complianceGoal: 85 } as Awaited<ReturnType<typeof saveComplianceGoal>>);
    render(<ComplianceGoalForm initialGoal={90} />);
    const field = screen.getByLabelText('Goal, in percent of due workouts done');
    expect(field).toHaveValue(90);
    expect(field).toHaveAccessibleDescription('1 to 100. Leave it empty to use 90.');
    await user.clear(field);
    await user.type(field, '85');
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(mockSave).toHaveBeenCalledWith(85);
    expect(await screen.findByText(/^Saved at /)).toBeInTheDocument();
  });

  it('saves an empty field as no goal of the lifter’s own, and shows the default it reads back', async () => {
    const user = userEvent.setup();
    mockSave.mockResolvedValue({ complianceGoal: 90 } as Awaited<ReturnType<typeof saveComplianceGoal>>);
    render(<ComplianceGoalForm initialGoal={75} />);
    const field = screen.getByLabelText('Goal, in percent of due workouts done');
    await user.clear(field);
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(mockSave).toHaveBeenCalledWith(null);
    expect(await screen.findByText(/^Saved at /)).toBeInTheDocument();
    expect(field).toHaveValue(90);
  });

  it('refuses a goal out of range without saving, and ties the message to the field', async () => {
    const user = userEvent.setup();
    render(<ComplianceGoalForm initialGoal={90} />);
    const field = screen.getByLabelText('Goal, in percent of due workouts done');
    await user.clear(field);
    await user.type(field, '120');
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(mockSave).not.toHaveBeenCalled();
    expect(screen.getByRole('alert')).toHaveTextContent('Enter a whole percent from 1 to 100.');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('1 to 100. Leave it empty to use 90. Enter a whole percent from 1 to 100.');

    // Editing the field moves past the refusal (the usability test, #3466).
    await user.type(field, '{Backspace}');
    expect(screen.queryByRole('alert')).toBeNull();
    expect(field).toHaveAttribute('aria-invalid', 'false');
  });

  it('shows the save failure', async () => {
    const user = userEvent.setup();
    mockSave.mockRejectedValue(new Error('API 500'));
    render(<ComplianceGoalForm initialGoal={90} />);
    await user.click(screen.getByRole('button', { name: 'Save goal' }));
    expect(await screen.findByRole('alert')).toHaveTextContent('API 500');
    expect(screen.queryByText(/^Saved at /)).toBeNull();
  });
});
