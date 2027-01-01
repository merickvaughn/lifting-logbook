import { act, render, screen, waitFor } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import { defaultTimerSettings } from '@lifting-logbook/core';
import type { TimerRunState } from '@lifting-logbook/core';
import { syncTimerSettings, timerStorage } from '@/lib/timerSettings';
import { REMINDER_DISMISSED_KEY, markFinishedHere, resetFinishedHere } from '@/lib/unfinishedReminder';
import { writeWorkoutInProgress } from '@/lib/workoutInProgress';
import UnfinishedWorkoutBanner from './UnfinishedWorkoutBanner';

let pathname = '/history';
jest.mock('next/navigation', () => ({ usePathname: () => pathname }));
jest.mock('@/lib/timerSettings', () => ({
  timerStorage: { loadRun: jest.fn(), loadSettings: jest.fn() },
  syncTimerSettings: jest.fn(),
}));

const loadRun = timerStorage.loadRun as jest.Mock;
const loadSettings = timerStorage.loadSettings as jest.Mock;
const sync = jest.mocked(syncTimerSettings);

const WORKOUT = { program: '5-3-1', macrocycleNum: 2, workoutNum: 5, startedOn: '2026-12-29' };
const BANNER = { name: 'Unfinished workout' };

function settings(on: boolean) {
  const s = defaultTimerSettings();
  s.reminders.on = on;
  return s;
}

beforeEach(() => {
  window.localStorage.clear();
  resetFinishedHere();
  pathname = '/history';
  sync.mockReset().mockResolvedValue(null);
  loadRun.mockReset().mockResolvedValue(null);
  loadSettings.mockReset().mockResolvedValue(settings(true));
});

// spec: requirement-334
describe('UnfinishedWorkoutBanner (#3395)', () => {
  it('says the workout isn’t finished and links to it', async () => {
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    const banner = await screen.findByRole('complementary', BANNER);
    expect(banner).toHaveTextContent("Workout 5 isn't finished.");
    expect(screen.getByRole('link', { name: 'Go to workout 5' })).toHaveAttribute('href', '/macrocycle/2/workout/5');
  });

  it('goes on Dismiss, and stays gone for that workout', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss for this workout' }));
    expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
    unmount();

    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await act(async () => {});
    expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
    // Another workout left unfinished still shows.
    render(<UnfinishedWorkoutBanner workout={{ ...WORKOUT, workoutNum: 6 }} />);
    expect(await screen.findByRole('link', { name: 'Go to workout 6' })).toBeInTheDocument();
  });

  it('shows again for the same numbers started on another day, as after the macrocycle is made again', async () => {
    const user = userEvent.setup();
    const { unmount } = render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await user.click(await screen.findByRole('button', { name: 'Dismiss for this workout' }));
    unmount();

    render(<UnfinishedWorkoutBanner workout={{ ...WORKOUT, startedOn: '2027-01-04' }} />);
    expect(await screen.findByRole('complementary', BANNER)).toBeInTheDocument();
  });

  it('keeps keyboard focus on the page, at its heading, after Dismiss', async () => {
    const user = userEvent.setup();
    render(
      <>
        <UnfinishedWorkoutBanner workout={WORKOUT} />
        <main>
          <h1>Lift History</h1>
        </main>
      </>,
    );
    await user.click(await screen.findByRole('button', { name: 'Dismiss for this workout' }));
    expect(screen.getByRole('heading', { name: 'Lift History' })).toHaveFocus();
  });

  it('goes at once when the workout is finished here', async () => {
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await screen.findByRole('complementary', BANNER);
    act(() => markFinishedHere(WORKOUT));
    await waitFor(() => expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument());
  });

  it('shows nothing with the reminders switched off', async () => {
    loadSettings.mockResolvedValue(settings(false));
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await act(async () => {});
    expect(loadSettings).toHaveBeenCalled();
    expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
  });

  it('shows nothing with the reminders switched off on the server, from another device', async () => {
    sync.mockResolvedValue(settings(false));
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await waitFor(() => expect(sync).toHaveBeenCalled());
    await act(async () => {});
    expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
  });

  it('waits for the server’s switch before showing, so it never shows and then goes', async () => {
    let answer: (value: ReturnType<typeof settings>) => void = () => undefined;
    sync.mockReturnValue(new Promise((resolve) => (answer = resolve)));
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await act(async () => {});
    expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
    await act(async () => answer(settings(true)));
    expect(await screen.findByRole('complementary', BANNER)).toBeInTheDocument();
  });

  it('shows nothing on the workout’s own pages', async () => {
    for (const page of ['/macrocycle/2/workout/5', '/macrocycle/2/workout/5/detail']) {
      pathname = page;
      const { unmount } = render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
      await act(async () => {});
      expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
      unmount();
    }
    // Workout 50's page is another workout's.
    pathname = '/macrocycle/2/workout/50';
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    expect(await screen.findByRole('complementary', BANNER)).toBeInTheDocument();
  });

  it('shows nothing while the workout-in-progress bar shows the same workout', async () => {
    writeWorkoutInProgress({ workout: WORKOUT, title: 'Workout 5', href: '/macrocycle/2/workout/5', endsAt: null, pausedLeft: 30 });
    loadRun.mockResolvedValue({ idx: 0 } as TimerRunState);
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    await act(async () => {});
    expect(loadRun).toHaveBeenCalled();
    expect(screen.queryByRole('complementary', BANNER)).not.toBeInTheDocument();
  });

  it('reads unreadable dismissals as none', async () => {
    window.localStorage.setItem(REMINDER_DISMISSED_KEY, '{not json');
    render(<UnfinishedWorkoutBanner workout={WORKOUT} />);
    expect(await screen.findByRole('complementary', BANNER)).toBeInTheDocument();
  });
});
