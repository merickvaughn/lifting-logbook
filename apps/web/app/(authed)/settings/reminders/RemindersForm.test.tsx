import { fireEvent, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultTimerSettings } from '@lifting-logbook/core';
import type { TimerSettings } from '@lifting-logbook/core';
import { saveTimerSettings, syncTimerSettings, timerStorage } from '@/lib/timerSettings';
import RemindersForm from './RemindersForm';

jest.mock('@/lib/timerSettings', () => ({
  timerStorage: { loadSettings: jest.fn(), saveSettings: jest.fn() },
  syncTimerSettings: jest.fn(),
  saveTimerSettings: jest.fn(),
}));

const loadSettings = jest.mocked(timerStorage.loadSettings);
const saveLocal = jest.mocked(timerStorage.saveSettings);
const sync = jest.mocked(syncTimerSettings);
const save = jest.mocked(saveTimerSettings);

let stored: TimerSettings;

beforeEach(() => {
  stored = defaultTimerSettings();
  loadSettings.mockReset().mockImplementation(async () => stored);
  saveLocal.mockReset().mockImplementation(async (next) => {
    stored = next;
  });
  sync.mockReset().mockResolvedValue(null);
  save.mockReset().mockImplementation(async (next) => {
    stored = next;
  });
});

// spec: requirement-334
describe('Settings → Reminders (#3395)', () => {
  it('shows the switch on and the default times, and says what the times are for', async () => {
    render(<RemindersForm />);
    expect(await screen.findByRole('checkbox', { name: 'Remind me about an unfinished workout' })).toBeChecked();
    expect(screen.getByLabelText('Next morning')).toHaveValue('08:00');
    expect(screen.getByLabelText('Evening before the next workout')).toHaveValue('19:00');
    expect(screen.getByRole('group', { name: 'Phone app notification times' })).toBeInTheDocument();
    expect(screen.getByText('In the phone app: by notifications at the times below.')).toBeInTheDocument();
    expect(screen.getByRole('checkbox', { name: 'Remind me about an unfinished workout' })).toHaveAccessibleDescription(
      'Off also hides a reminder banner that’s showing.',
    );
  });

  it('shows the server’s settings once synced', async () => {
    const server = defaultTimerSettings();
    server.reminders = { on: false, morning: '07:15', evening: '20:00' };
    sync.mockResolvedValue(server);
    render(<RemindersForm />);
    await waitFor(() => expect(screen.getByLabelText('Next morning')).toHaveValue('07:15'));
    expect(screen.getByRole('checkbox', { name: 'Remind me about an unfinished workout' })).not.toBeChecked();
  });

  it('keeps the server’s settings in this browser, so a save builds on them', async () => {
    const user = userEvent.setup();
    const server = { ...defaultTimerSettings(), preset: 'From the phone' };
    sync.mockResolvedValue(server);
    render(<RemindersForm />);
    await waitFor(() => expect(saveLocal).toHaveBeenCalledWith(server));

    await user.click(screen.getByRole('checkbox', { name: 'Remind me about an unfinished workout' }));

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0]).toMatchObject({ preset: 'From the phone', reminders: { on: false } });
  });

  it('leaves a change made before the server answered as it is', async () => {
    const user = userEvent.setup();
    let answer: (value: TimerSettings) => void = () => undefined;
    sync.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<RemindersForm />);
    const box = await screen.findByRole('checkbox', { name: 'Remind me about an unfinished workout' });
    await user.click(box);
    await waitFor(() => expect(save).toHaveBeenCalled());

    const server = defaultTimerSettings();
    server.reminders = { on: true, morning: '05:00', evening: '19:00' };
    answer(server);

    await waitFor(() => expect(sync).toHaveBeenCalled());
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(box).not.toBeChecked();
    expect(screen.getByLabelText('Next morning')).toHaveValue('08:00');
    expect(saveLocal).not.toHaveBeenCalled();
  });

  it('saves the switch with the rest of the timer settings, read again first', async () => {
    const user = userEvent.setup();
    render(<RemindersForm />);
    const box = await screen.findByRole('checkbox', { name: 'Remind me about an unfinished workout' });
    // A timer change made in another tab since the page loaded.
    stored = { ...stored, preset: 'Heavy day' };

    await user.click(box);

    await waitFor(() => expect(save).toHaveBeenCalled());
    expect(save.mock.calls[0]?.[0]).toMatchObject({ preset: 'Heavy day', reminders: { on: false, morning: '08:00', evening: '19:00' } });
    expect(await screen.findByRole('status')).toHaveTextContent('Reminders off, saved');
    expect(screen.getByRole('group', { name: 'Phone app notification times' })).toBeDisabled();
  });

  it('saves a time once it is a whole time, and not before', async () => {
    render(<RemindersForm />);
    const morning = await screen.findByLabelText('Next morning');

    fireEvent.change(morning, { target: { value: '' } });
    expect(save).not.toHaveBeenCalled();

    fireEvent.change(morning, { target: { value: '06:45' } });
    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]?.[0].reminders).toEqual({ on: true, morning: '06:45', evening: '19:00' });
    expect(await screen.findByRole('status')).toHaveTextContent('Morning time, saved');
  });

  it('never saves a time that isn’t whole, even with the next change', async () => {
    const user = userEvent.setup();
    stored = { ...stored, reminders: { on: true, morning: '06:30', evening: '19:00' } };
    render(<RemindersForm />);
    const morning = await screen.findByLabelText('Next morning');

    fireEvent.change(morning, { target: { value: '' } });
    await user.click(screen.getByRole('checkbox', { name: 'Remind me about an unfinished workout' }));

    await waitFor(() => expect(save).toHaveBeenCalledTimes(1));
    expect(save.mock.calls[0]?.[0].reminders).toEqual({ on: false, morning: '06:30', evening: '19:00' });
  });
});
