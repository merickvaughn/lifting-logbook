import { act, renderHook } from '@testing-library/react';
import { startTransition } from 'react';
import { useRefreshAfterWrite } from './useRefreshAfterWrite';

const mockRefresh = jest.fn();
const mockRouter = { refresh: mockRefresh };
jest.mock('next/navigation', () => ({
  useRouter: () => mockRouter,
}));

beforeEach(() => mockRefresh.mockClear());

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
