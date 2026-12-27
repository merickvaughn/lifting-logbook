import '@testing-library/jest-dom';

// The workout logger keeps the lift shown in the address as `?lift=` and opens on it (#3013).
// jsdom keeps one address for a whole test file, so a lift one test moved to is cleared before
// the next test, which would otherwise open on it. It is cleared before each test, not after:
// an `afterEach` runs before Testing Library's cleanup unmounts the logger, so a render still
// settling from the last test (a save resolving late on a loaded runner) wrote `?lift=` back
// (#3113).
beforeEach(() => {
  if (typeof window === 'undefined') return;
  const url = new URL(window.location.href);
  if (!url.searchParams.has('lift')) return;
  url.searchParams.delete('lift');
  window.history.replaceState(window.history.state, '', url);
});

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
