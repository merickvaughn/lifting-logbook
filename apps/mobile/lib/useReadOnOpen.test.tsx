import { act, renderHook } from '@testing-library/react-native';

import { useReadOnOpen } from './useReadOnOpen';

// The tab's focus, played by hand: each call stands for the lifter coming to the History tab.
let onFocus: () => void = () => {};
jest.mock('expo-router', () => ({
  useFocusEffect: (effect: () => void) => {
    onFocus = effect;
  },
}));

function focusTab() {
  act(() => onFocus());
}

describe('useReadOnOpen (#3361)', () => {
  it('reads once when the view first opens, not before', () => {
    const refresh = jest.fn();
    const { rerender } = renderHook(({ active }: { active: boolean }) => useReadOnOpen(active, refresh), { initialProps: { active: false } });
    focusTab();
    expect(refresh).not.toHaveBeenCalled();
    rerender({ active: true });
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender({ active: true });
    expect(refresh).toHaveBeenCalledTimes(1);
  });

  it('reads again when the lifter comes back to the tab with the view open', () => {
    const refresh = jest.fn();
    renderHook(() => useReadOnOpen(true, refresh));
    focusTab(); // the first focus: the open read already covers it
    expect(refresh).toHaveBeenCalledTimes(1);
    focusTab();
    expect(refresh).toHaveBeenCalledTimes(2);
  });

  it('calls the latest refresh when the lifter comes back, not the one it opened with', () => {
    const first = jest.fn();
    const second = jest.fn();
    const { rerender } = renderHook(({ refresh }: { refresh: () => void }) => useReadOnOpen(true, refresh), {
      initialProps: { refresh: first },
    });
    focusTab();
    rerender({ refresh: second });
    focusTab();
    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
  });

  it('with another view showing, waits and reads when the view next opens', () => {
    const refresh = jest.fn();
    const { rerender } = renderHook(({ active }: { active: boolean }) => useReadOnOpen(active, refresh), { initialProps: { active: true } });
    focusTab();
    rerender({ active: false });
    focusTab();
    expect(refresh).toHaveBeenCalledTimes(1);
    rerender({ active: true });
    expect(refresh).toHaveBeenCalledTimes(2);
  });
});
