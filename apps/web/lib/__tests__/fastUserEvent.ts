import userEvent from '@testing-library/user-event';

// For the few suites slow enough to pass the 15 s timeout on a loaded machine (#2371, #2163, #2384, #2387).
// user-event waits on a `setTimeout(0)` after every key press and pointer step, which on Windows is
// a 16 ms clock tick; `delay: null` skips it. It isn't the default for every suite, because those
// waits also give an effect time to run. Without them, when a click's handler awaits something and
// then sets state, the click returns before that state's `useEffect`s have run, so check what an
// effect does, focus above all, inside `waitFor`. Only `setup()` skips the waits; direct calls such
// as `userEvent.click()` keep them.
const setup: typeof userEvent.setup = (options) => userEvent.setup({ delay: null, ...options });

export default { ...userEvent, setup };
