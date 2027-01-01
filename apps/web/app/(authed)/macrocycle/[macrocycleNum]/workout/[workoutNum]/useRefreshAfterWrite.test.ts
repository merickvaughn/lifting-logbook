import { act, renderHook } from '@testing-library/react';
import { startTransition } from 'react';
import { useRefreshAfterWrite } from './useRefreshAfterWrite';

const mockRefresh = jest.fn();
const mockRouter = { refresh: mockRefresh };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

const MARK = 'refresh-after-write:/macrocycle/1/workout/1';

beforeEach(() => {
  mockRefresh.mockClear();
  window.sessionStorage.clear();
  window.history.replaceState(null, '', '/macrocycle/1/workout/1');
});

// Several refreshes in Next's router queue at once could undo Finish workout's navigation and leave
// the logger stuck on "Finishing…" (#3525), so writes during a refresh share one refresh after it.
describe('useRefreshAfterWrite', () => {
  it('refreshes after a write', () => {
    const { result } = renderHook(() => useRefreshAfterWrite());

    act(() => result.current());

    expect(mockRefresh).toHaveBeenCalledTimes(1);
  });

  it('runs one more refresh for the writes made while one runs, not one each', () => {
    const { result } = renderHook(() => useRefreshAfterWrite());

    act(() => {
      result.current();
      result.current();
      result.current();
    });

    // The first write's refresh, then one for the two writes made during it.
    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });

  it('refreshes again for a write after the last refresh has finished', () => {
    const { result } = renderHook(() => useRefreshAfterWrite());

    act(() => {
      result.current();
      result.current();
    });
    act(() => result.current());

    expect(mockRefresh).toHaveBeenCalledTimes(3);
  });

  it('keeps refreshing after a write made inside another transition', () => {
    const { result } = renderHook(() => useRefreshAfterWrite());

    // Inside a transition the pending state never shows as true, so nothing changes to watch.
    act(() => startTransition(() => result.current()));
    act(() => result.current());

    expect(mockRefresh).toHaveBeenCalledTimes(2);
  });
});

// Leaving while writes wait for a refresh leaves Next's copy of the page from before them, so Back
// showed the workout on its old date (PR #3541's CI run). The page stays marked until its refreshes
// have returned, and refreshes on arriving if it is still marked.
describe('useRefreshAfterWrite after leaving early', () => {
  it('does not refresh on arriving at a page with nothing waiting', () => {
    renderHook(() => useRefreshAfterWrite());

    expect(mockRefresh).not.toHaveBeenCalled();
  });

  it('refreshes on arriving at a page left before its refreshes returned', () => {
    window.sessionStorage.setItem(MARK, '1');

    renderHook(() => useRefreshAfterWrite());

    expect(mockRefresh).toHaveBeenCalledTimes(1);
    // That refresh returned, so the next arrival has nothing to catch up on.
    expect(window.sessionStorage.getItem(MARK)).toBeNull();
  });

  it('marks the page at a write and clears the mark once its refreshes have returned', () => {
    const { result, unmount } = renderHook(() => useRefreshAfterWrite());
    let markDuringRefresh: string | null = null;
    mockRefresh.mockImplementationOnce(() => {
      markDuringRefresh = window.sessionStorage.getItem(MARK);
    });

    act(() => result.current());

    expect(markDuringRefresh).toBe('1');
    expect(window.sessionStorage.getItem(MARK)).toBeNull();
    unmount();
  });

  it('clears its own mark, not the next page’s, when the address changed during the refresh', () => {
    const otherMark = 'refresh-after-write:/history';
    window.sessionStorage.setItem(otherMark, '1');
    const { result, unmount } = renderHook(() => useRefreshAfterWrite());
    mockRefresh.mockImplementationOnce(() => window.history.replaceState(null, '', '/history'));

    act(() => result.current());

    expect(window.sessionStorage.getItem(MARK)).toBeNull();
    expect(window.sessionStorage.getItem(otherMark)).toBe('1');
    unmount();
  });

  it('keeps the mark when the page unmounts with a refresh still owed', () => {
    const { result, unmount } = renderHook(() => useRefreshAfterWrite());

    // The second write waits for the first refresh; unmounting in the same tick leaves it unrun.
    act(() => {
      result.current();
      result.current();
      unmount();
    });

    expect(window.sessionStorage.getItem(MARK)).toBe('1');
  });
});
