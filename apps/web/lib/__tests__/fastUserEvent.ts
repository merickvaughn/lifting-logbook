import userEvent from '@testing-library/user-event';

// For the few suites slow enough to pass the 15 s timeout on a loaded machine (#2371, #2163, #2384).
// user-event waits on a `setTimeout(0)` after every key press and pointer step, which on Windows is
// a 16 ms clock tick; `delay: null` skips it. It isn't the default for every suite, because those
// waits also give an effect time to run: without them, check anything that changes after a click's
// async work, focus above all, inside `waitFor`. Only `setup()` skips the waits; direct calls such
// as `userEvent.click()` keep them.
const setup: typeof userEvent.setup = (options) => userEvent.setup({ delay: null, ...options });

export default { ...userEvent, setup };
