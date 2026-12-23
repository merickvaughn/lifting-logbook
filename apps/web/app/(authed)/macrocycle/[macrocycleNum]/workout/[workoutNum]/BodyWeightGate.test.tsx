import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import BodyWeightGate from './BodyWeightGate';

jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

// #2873: the session-start prompt refused 177.6 (its step of 0.5 made the browser reject it).
describe('BodyWeightGate', () => {
  it('saves a weigh-in with a decimal, as entered', async () => {
    const user = userEvent.setup();
    const onSubmit = jest.fn().mockResolvedValue(undefined);
    render(<BodyWeightGate onSubmit={onSubmit} unit="lbs" />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '177.6');
    await user.click(screen.getByRole('button', { name: 'Continue' }));

    await waitFor(() => expect(onSubmit).toHaveBeenCalledWith(177.6));
  });

  it('takes a weight at any precision, with a decimal keypad, as History does', () => {
    render(<BodyWeightGate onSubmit={jest.fn()} unit="kg" />);
    const field = screen.getByLabelText('Body weight (kg)');
    expect(field).toHaveAttribute('step', 'any');
    expect(field).toHaveAttribute('inputmode', 'decimal');
  });
});
