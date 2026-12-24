import { render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { ApiClientError } from '@lifting-logbook/api-client';
import { recordBodyWeight } from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import BodyWeightRow from './BodyWeightRow';

jest.mock('@/lib/client-api', () => ({
  endWorkout: jest.fn(() => Promise.resolve()), recordBodyWeight: jest.fn() }));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const mockRecord = jest.mocked(recordBodyWeight);
const mockLog = jest.mocked(logClientError);

beforeEach(() => {
  mockRecord.mockReset();
  mockLog.mockReset();
});

// #2707: the workout date's weigh-in, logged from the logger.
describe('BodyWeightRow', () => {
  it('shows the date’s weigh-in in the lifter’s unit', () => {
    render(<BodyWeightRow date="2026-12-21" weighIn={{ weight: 80, unit: 'kg' }} unit="lbs" onSaved={() => {}} />);
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(176.4);
  });

  it('shows a weigh-in in the lifter’s unit exactly as recorded, unrounded', () => {
    render(<BodyWeightRow date="2026-12-21" weighIn={{ weight: 181.45, unit: 'lbs' }} unit="lbs" onSaved={() => {}} />);
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(181.45);
  });

  it('sends nothing when the shown weigh-in is saved unchanged, so a converted one isn’t rounded', async () => {
    const user = userEvent.setup();
    const onSaved = jest.fn();
    render(<BodyWeightRow date="2026-12-21" weighIn={{ weight: 80.33, unit: 'kg' }} unit="lbs" onSaved={onSaved} />);

    await user.click(screen.getByRole('button', { name: 'Save body weight' }));

    expect(screen.getByText('Saved')).toBeInTheDocument();
    expect(mockRecord).not.toHaveBeenCalled();
    expect(onSaved).not.toHaveBeenCalled();
  });

  it('takes a weight at any precision, as History does, so a two-decimal weigh-in isn’t invalid (#2873)', () => {
    render(<BodyWeightRow date="2026-12-21" weighIn={{ weight: 181.45, unit: 'lbs' }} unit="lbs" onSaved={() => {}} />);
    const field = screen.getByLabelText('Body weight (lbs)');
    expect(field).toHaveAttribute('step', 'any');
    expect(field).toBeValid();
  });

  it('is empty when the date has no weigh-in', () => {
    render(<BodyWeightRow date="2026-12-21" unit="kg" onSaved={() => {}} />);
    expect(screen.getByLabelText('Body weight (kg)')).toHaveValue(null);
  });

  it('saves a weigh-in for the workout’s date, in the unit entered, and says so', async () => {
    const user = userEvent.setup();
    mockRecord.mockResolvedValue(undefined);
    const onSaved = jest.fn();
    render(<BodyWeightRow date="2026-12-21" unit="kg" onSaved={onSaved} />);

    await user.type(screen.getByLabelText('Body weight (kg)'), '80');
    await user.click(screen.getByRole('button', { name: 'Save body weight' }));

    expect(await screen.findByText('Saved')).toBeInTheDocument();
    expect(mockRecord).toHaveBeenCalledWith({ date: '2026-12-21', weight: 80, unit: 'kg' });
    expect(onSaved).toHaveBeenCalledWith(80, 'kg');
  });

  it('edits the date’s weigh-in: the same date is written again, not a second entry', async () => {
    const user = userEvent.setup();
    mockRecord.mockResolvedValue(undefined);
    render(<BodyWeightRow date="2026-12-21" weighIn={{ weight: 180, unit: 'lbs' }} unit="lbs" onSaved={() => {}} />);

    const field = screen.getByLabelText('Body weight (lbs)');
    await user.clear(field);
    await user.type(field, '182.5{Enter}');

    await waitFor(() => expect(mockRecord).toHaveBeenCalledTimes(1));
    expect(mockRecord).toHaveBeenCalledWith({ date: '2026-12-21', weight: 182.5, unit: 'lbs' });
  });

  it('refuses a weight outside the weigh-in bounds without sending it', async () => {
    const user = userEvent.setup();
    render(<BodyWeightRow date="2026-12-21" unit="lbs" onSaved={() => {}} />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '5{Enter}');

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a body weight from 50 to 500 lbs.');
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveAttribute('aria-invalid', 'true');
    expect(mockRecord).not.toHaveBeenCalled();
  });

  it('suggests the tenth of a weight with a missed decimal point', async () => {
    const user = userEvent.setup();
    render(<BodyWeightRow date="2026-12-21" unit="lbs" onSaved={() => {}} />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '1832{Enter}');

    expect(screen.getByRole('alert')).toHaveTextContent('Enter a body weight from 50 to 500 lbs. Did you mean 183.2?');
  });

  it('links to the past weigh-ins in History', () => {
    render(<BodyWeightRow date="2026-12-21" unit="lbs" onSaved={() => {}} />);
    expect(screen.getByRole('link', { name: 'Past weigh-ins' })).toHaveAttribute(
      'href',
      '/history?tab=measurements#weight-heading',
    );
  });

  it('shows a failed save by the field and reports it', async () => {
    const user = userEvent.setup();
    const err = new Error('network');
    mockRecord.mockRejectedValue(err);
    const onSaved = jest.fn();
    render(<BodyWeightRow date="2026-12-21" unit="lbs" onSaved={onSaved} />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '180{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('Couldn’t save your body weight. Try again.');
    expect(mockLog).toHaveBeenCalledWith('recordBodyWeight', err, { date: '2026-12-21' });
    expect(onSaved).not.toHaveBeenCalled();
    expect(screen.getByLabelText('Body weight (lbs)')).toHaveValue(180);
    expect(screen.getByRole('button', { name: 'Save body weight' })).toBeEnabled();
  });

  it('shows the API’s own reason for a rejected weigh-in', async () => {
    const user = userEvent.setup();
    mockRecord.mockRejectedValue(
      new ApiClientError('The date is in the future.', 400, undefined, { message: 'The date is in the future.' }),
    );
    render(<BodyWeightRow date="2026-12-21" unit="lbs" onSaved={() => {}} />);

    await user.type(screen.getByLabelText('Body weight (lbs)'), '180{Enter}');

    expect(await screen.findByRole('alert')).toHaveTextContent('The date is in the future.');
  });
});
