import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BodyWeightGate from './BodyWeightGate';

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

// #2873: the session-start prompt refused 177.6 (its step of 0.5 made the browser reject it).
describe('BodyWeightGate', () => {
  it('saves a weigh-in with a decimal, as entered', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(<BodyWeightGate date="2026-12-21" dateError={null} onDateChange={jest.fn()} onSubmit={onSubmit} unit="lbs" />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '177.6');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(177.6));
  });

  it('says, in its own words and tied to the field, when a weight is out of range', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn();
    render(<BodyWeightGate date="2026-12-21" dateError={null} onDateChange={jest.fn()} onSubmit={onSubmit} unit="lbs" />);
    const field = screen.getByLabelText('Body weight (lbs)');

    await user.type(field, '17');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a body weight from 50 to 500 lbs.');
    expect(field).toHaveAttribute('aria-invalid', 'true');
    expect(field).toHaveAccessibleDescription('Enter a body weight from 50 to 500 lbs.');
    // Focus goes back to the field to correct it, not left on Continue.
    expect(field).toHaveFocus();
    expect(onSubmit).not.toHaveBeenCalled();
  });

  it('offers the tenth when a decimal point was missed', async () => {
    const user = userEvent.setup();
    render(<BodyWeightGate date="2026-12-21" dateError={null} onDateChange={jest.fn()} onSubmit={jest.fn()} unit="lbs" />);
    await user.type(screen.getByLabelText('Body weight (lbs)'), '1776');
    await user.click(screen.getByRole('button', { name: 'Continue' }));
    expect(screen.getByRole('alert')).toHaveTextContent('Did you mean 177.6?');
  });

  it('takes a weight at any precision, with a decimal keypad, as History does', () => {
    render(<BodyWeightGate date="2026-12-21" dateError={null} onDateChange={jest.fn()} onSubmit={jest.fn()} unit="kg" />);
    const field = screen.getByLabelText('Body weight (kg)');
    expect(field).toHaveAttribute('step', 'any');
    expect(field).toHaveAttribute('inputmode', 'decimal');
  });

  // #2913: a past workout's weigh-in is saved for that workout's date, which the prompt now says.
  // spec: requirement-259
  it('names the date the weigh-in is saved for', () => {
    render(<BodyWeightGate date="2026-12-21" dateError={null} onDateChange={jest.fn()} onSubmit={jest.fn()} unit="lbs" />);
    expect(screen.getByText(/saved as your weigh-in for Mon, Dec 21, 2026\./)).toBeInTheDocument();
    // A changed date moves the workout as well (#2971), which the usability test found unsaid.
    expect(screen.getByText(/Change the date first: the workout moves to it too\./)).toBeInTheDocument();
  });

  // #2943: the date can be changed before the weigh-in is saved, and says why a change failed.
  // spec: requirement-266
  it('offers the workout’s date to change, with why the last change failed', () => {
    const onDateChange = jest.fn();
    render(
      <BodyWeightGate date="2026-12-21" dateError="Failed to change the date. Try again." onDateChange={onDateChange} onSubmit={jest.fn()} unit="lbs" />,
    );
    const date = screen.getByLabelText('Date');
    expect(date).toHaveValue('2026-12-21');
    fireEvent.change(date, { target: { value: '2026-12-20' } });
    expect(onDateChange).toHaveBeenCalledWith('2026-12-20');
    expect(screen.getByRole('alert')).toHaveTextContent('Failed to change the date. Try again.');
    // The weight field still gets focus first: most lifters keep the date.
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveFocus();
  });
});
