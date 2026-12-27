jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

import WorkoutTimerPage from './page';

function visit(macrocycleNum: string, workoutNum: string, tab?: string) {
  return WorkoutTimerPage({
    params: Promise.resolve({ macrocycleNum, workoutNum }),
    searchParams: Promise.resolve(tab === undefined ? {} : { tab }),
  });
}

// The timer page became part of the workout screen (#3067); its address still leads there.
describe('WorkoutTimerPage — a redirect to the workout screen (#3067)', () => {
  it('sends the countdown to the workout screen, where a run in progress shows', async () => {
    await expect(visit('1', '4')).rejects.toThrow(/^REDIRECT:\/macrocycle\/1\/workout\/4$/);
  });

  it('sends the Settings tab to the workout screen with the timer settings open', async () => {
    await expect(visit('1', '4', 'settings')).rejects.toThrow(/^REDIRECT:\/macrocycle\/1\/workout\/4\?timer=settings$/);
  });

  it('keeps an old macrocycle number for the workout screen to follow', async () => {
    await expect(visit('7', '4', 'settings')).rejects.toThrow(/^REDIRECT:\/macrocycle\/7\/workout\/4\?timer=settings$/);
  });

  it('opens the countdown for a tab it does not know', async () => {
    await expect(visit('1', '4', 'nope')).rejects.toThrow(/^REDIRECT:\/macrocycle\/1\/workout\/4$/);
  });

  it('is not found for a workout number that is not one', async () => {
    await expect(visit('1', '0')).rejects.toThrow('NOT_FOUND');
    await expect(visit('x', '1')).rejects.toThrow('NOT_FOUND');
  });
});
