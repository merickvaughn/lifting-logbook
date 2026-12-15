import '@testing-library/jest-dom';

// user-event waits on a `setTimeout(0)` after every key press and pointer step. On Windows that is
// a 16 ms clock tick, and on a loaded machine each wait also gives up the CPU, so tests that click
// and type their way through a form ran past the 15 s timeout (#2371, #2163). `delay: null` skips
// those waits; Testing Library still lets React settle after each call. A test that needs the waits
// passes its own `delay`. Loaded only here, not imported, because loading user-event adds test hooks that
// need a `window`, which files in Jest's node environment don't have.
if (typeof window !== 'undefined') {
  const { userEvent } = jest.requireActual<typeof import('@testing-library/user-event')>('@testing-library/user-event');
  const setup = userEvent.setup;
  Object.assign(userEvent, {
    setup: (options?: Parameters<typeof setup>[0]) => setup({ delay: null, ...options }),
  });
}

// jsdom has no modal `<dialog>` API. Every supported browser does, so components call it directly
// and tests get this stand-in: `showModal` opens, `close` closes and fires `close` like a browser.
if (typeof HTMLDialogElement !== 'undefined' && typeof HTMLDialogElement.prototype.showModal !== 'function') {
  HTMLDialogElement.prototype.showModal = function showModal(this: HTMLDialogElement) {
    this.setAttribute('open', '');
  };
  HTMLDialogElement.prototype.close = function close(this: HTMLDialogElement) {
    if (!this.hasAttribute('open')) return;
    this.removeAttribute('open');
    this.dispatchEvent(new Event('close'));
  };
}
