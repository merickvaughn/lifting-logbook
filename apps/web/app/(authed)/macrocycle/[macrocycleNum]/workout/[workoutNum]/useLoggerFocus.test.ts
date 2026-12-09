import { act, renderHook } from '@testing-library/react';
import { useLoggerFocus } from './useLoggerFocus';

describe('useLoggerFocus (#1877)', () => {
  it('leaves the complex it marked whenever it shows a position, so one item is current', () => {
    const { result } = renderHook(() => useLoggerFocus([], [], []));

    act(() => result.current.setShownComplex(0));
    expect(result.current.shownComplex).toBe(0);

    act(() => result.current.setShownPosition(1));
    expect(result.current.shownComplex).toBeNull();
    expect(result.current.shownPosition).toBe(1);
  });
});
