import { render } from '@testing-library/react-native';
import type { ComponentProps } from 'react';
import { TextInput } from 'react-native';

import { SetRow } from './components/SetRow';
import { ThemeProvider } from './theme';

// spec: requirement-331
// A set's reps field takes the focus when the timer leaves its own time (#3409), as on the web (#3392).

// React Native's Jest mock of TextInput has focus but no setSelection: both are watched here.
const proto = TextInput.prototype as unknown as { focus: jest.Mock; setSelection?: jest.Mock };
let focus: jest.SpyInstance;
let setSelection: jest.Mock;
beforeEach(() => {
  // The mock's focus is already a jest.fn, which spyOn hands back as it is: clear its calls.
  focus = jest.spyOn(proto, 'focus');
  focus.mockClear();
  setSelection = jest.fn();
  proto.setSelection = setSelection;
});
afterEach(() => {
  jest.restoreAllMocks();
  delete proto.setSelection;
});

type RowProps = Partial<ComponentProps<typeof SetRow>>;
function row(props: RowProps = {}) {
  return (
    <ThemeProvider>
      <SetRow
        label="Set 1"
        liftName="Squat"
        planned="5 × 225 lbs"
        amrap={false}
        addsLoad={false}
        weight="225"
        reps="5"
        onChange={() => {}}
        onLog={() => {}}
        send={{ status: 'idle' }}
        {...props}
      />
    </ThemeProvider>
  );
}

describe('the reps field when the timer ends a set (#3409)', () => {
  it('takes the focus with its text selected when the set’s reps fall due', () => {
    const view = render(row({ repsDue: null }));
    expect(focus).not.toHaveBeenCalled();
    view.rerender(row({ repsDue: 1 }));
    expect(focus).toHaveBeenCalledTimes(1);
    expect(setSelection).toHaveBeenCalledWith(0, 1);
    // The same due again is not a new one; the next is.
    view.rerender(row({ repsDue: 1, reps: '12' }));
    expect(focus).toHaveBeenCalledTimes(1);
    view.rerender(row({ repsDue: 2, reps: '12' }));
    expect(focus).toHaveBeenCalledTimes(2);
    expect(setSelection).toHaveBeenLastCalledWith(0, 2);
  });

  it('leaves the focus alone on a row that mounts with its reps already due (coming back to the lift)', () => {
    const view = render(row({ repsDue: 3 }));
    view.rerender(row({ repsDue: 3 }));
    expect(focus).not.toHaveBeenCalled();
  });

  it('leaves the focus alone while the lifter types in another field', () => {
    const other = {};
    jest.spyOn(TextInput.State, 'currentlyFocusedInput').mockReturnValue(other as ReturnType<typeof TextInput.State.currentlyFocusedInput>);
    const view = render(row({ repsDue: null }));
    view.rerender(row({ repsDue: 1 }));
    expect(focus).not.toHaveBeenCalled();
  });

  it('focuses nothing on a set already logged, which shows no field, or while a write is on its way', () => {
    const logged = render(row({ repsDue: null, logged: '5 × 225 lbs' }));
    logged.rerender(row({ repsDue: 1, logged: '5 × 225 lbs' }));
    logged.unmount();
    const sending = render(row({ repsDue: null, send: { status: 'sending', op: 'log' } }));
    sending.rerender(row({ repsDue: 1, send: { status: 'sending', op: 'log' } }));
    expect(focus).not.toHaveBeenCalled();
  });
});
