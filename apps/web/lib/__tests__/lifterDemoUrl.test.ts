import type { LiftMetadataResponse } from '@lifting-logbook/types';
import { fetchAllLiftMetadata } from '@/lib/api';
import { DEMO_LINKS_TIMEOUT_MS, loadLifterDemoLinks } from '@/lib/loadLifterDemoLinks';

// lifterDemoUrlFor and otherLinkedNames moved to view-models with their tests (#3522).
jest.mock('@/lib/api', () => ({ fetchAllLiftMetadata: jest.fn() }));

const LINK = 'https://www.instagram.com/p/form/';

describe('loadLifterDemoLinks (#2293)', () => {
  const fetchAll = jest.mocked(fetchAllLiftMetadata);
  const row = { lift: 'Squat', demoUrl: LINK, foundational: true } as LiftMetadataResponse;

  beforeEach(() => jest.clearAllMocks());

  it('reads every lift’s link in one request', async () => {
    fetchAll.mockResolvedValue([row]);
    expect(await loadLifterDemoLinks('APage')).toEqual([{ lift: 'Squat', demoUrl: LINK }]);
    expect(fetchAll).toHaveBeenCalledTimes(1);
  });

  it('uses the page’s own read when given one', async () => {
    expect(await loadLifterDemoLinks('APage', Promise.resolve([row]))).toEqual([{ lift: 'Squat', demoUrl: LINK }]);
    expect(fetchAll).not.toHaveBeenCalled();
  });

  it('gives none, and says so, when the read fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    fetchAll.mockRejectedValue(new Error('API down'));
    expect(await loadLifterDemoLinks('APage')).toEqual([]);
    expect(errorSpy).toHaveBeenCalledWith(expect.stringContaining('[APage] lift metadata fetch failed'), expect.any(Error));
    errorSpy.mockRestore();
  });

  it('stops waiting for a slow read after the budget, gives none, and says so', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      const pending = loadLifterDemoLinks('APage', new Promise(() => undefined));
      await jest.advanceTimersByTimeAsync(DEMO_LINKS_TIMEOUT_MS);
      expect(await pending).toEqual([]);
      expect(warn).toHaveBeenCalledWith("[APage] lift metadata fetch slow, showing no how-to link of the lifter's own");
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });
});
