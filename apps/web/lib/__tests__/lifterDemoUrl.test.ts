import type { LiftMetadataResponse } from '@lifting-logbook/types';
import { fetchAllLiftMetadata } from '@/lib/api';
import { lifterDemoUrlFor, otherLinkedNames } from '@/lib/lifterDemoUrl';
import { DEMO_LINKS_TIMEOUT_MS, loadLifterDemoLinks } from '@/lib/loadLifterDemoLinks';

jest.mock('@/lib/api', () => ({ fetchAllLiftMetadata: jest.fn() }));

const LINK = 'https://www.instagram.com/p/form/';
const CUSTOM = { id: 'custom-7', name: 'Landmine Press' };

describe('lifterDemoUrlFor (#2293)', () => {
  it('finds a catalog lift’s link under any of its spellings, and none for another lift', () => {
    const urlFor = lifterDemoUrlFor([{ lift: 'Bench Press', demoUrl: LINK }], []);
    expect(urlFor('Bench Press')).toBe(LINK);
    expect(urlFor('bench-press')).toBe(LINK);
    expect(urlFor('Bench P.')).toBe(LINK);
    expect(urlFor('Deadlift')).toBeUndefined();
  });

  it('has none for a lift whose row has no link', () => {
    expect(lifterDemoUrlFor([{ lift: 'Bench Press', demoUrl: null }], [])('Bench Press')).toBeUndefined();
  });

  it.each([
    ['its id', CUSTOM.id],
    ['its name', CUSTOM.name],
  ])('finds a custom lift’s link stored under %s by either', (_label, stored) => {
    const urlFor = lifterDemoUrlFor([{ lift: stored, demoUrl: LINK }], [CUSTOM]);
    expect(urlFor(CUSTOM.id)).toBe(LINK);
    expect(urlFor(CUSTOM.name)).toBe(LINK);
  });

  it('finds a link past a row with none stored under another spelling of the lift', () => {
    const urlFor = lifterDemoUrlFor([{ lift: 'Bench Press', demoUrl: null }, { lift: 'bench-press', demoUrl: LINK }], []);
    expect([urlFor('Bench Press'), urlFor('Bench P.')]).toEqual([LINK, LINK]);
  });

  it('finds a custom lift’s link under its id past a row with none under its name', () => {
    const urlFor = lifterDemoUrlFor([{ lift: CUSTOM.name, demoUrl: null }, { lift: CUSTOM.id, demoUrl: LINK }], [CUSTOM]);
    expect([urlFor(CUSTOM.name), urlFor(CUSTOM.id)]).toEqual([LINK, LINK]);
  });

  it('keeps a custom lift named like a catalog lift apart from the catalog’s', () => {
    const custom = { id: 'custom-8', name: 'Face Pull' };
    const urlFor = lifterDemoUrlFor([{ lift: 'face-pull', demoUrl: LINK }], [custom]);
    expect(urlFor('Face Pull')).toBeUndefined();
    expect(urlFor('face-pull')).toBe(LINK);
  });

  it('keeps the link of a custom lift named like a catalog one off the catalog lift', () => {
    const custom = { id: 'custom-8', name: 'Face Pull' };
    const urlFor = lifterDemoUrlFor([{ lift: 'Face Pull', demoUrl: LINK }], [custom]);
    expect(urlFor('face-pull')).toBeUndefined();
    expect([urlFor('Face Pull'), urlFor('custom-8')]).toEqual([LINK, LINK]);
  });
});

describe('otherLinkedNames (#2293)', () => {
  it('lists the lift’s other spellings that hold a link, not itself, a blank one or another lift', () => {
    const links = [
      { lift: 'Squat', demoUrl: LINK },
      { lift: 'Back Squat', demoUrl: LINK },
      { lift: 'back-squat', demoUrl: null },
      { lift: 'Deadlift', demoUrl: LINK },
    ];
    expect(otherLinkedNames(links, [], 'Back Squat')).toEqual(['Squat']);
  });

  it('crosses a custom lift’s id and name, and not the catalog lift it is named like', () => {
    const custom = { id: 'custom-8', name: 'Face Pull' };
    const links = ['custom-8', 'Face Pull', 'face-pull'].map((lift) => ({ lift, demoUrl: LINK }));
    expect(otherLinkedNames(links, [custom], 'custom-8')).toEqual(['Face Pull']);
    expect(otherLinkedNames(links, [custom], 'face-pull')).toEqual([]);
  });
});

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
