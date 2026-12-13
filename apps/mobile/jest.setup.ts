// Unit tests never reach a deployed API. A screen that reads from it waits on a request that never
// settles unless its test stubs `fetch`, so a test about something else (the theme) neither calls
// the network nor updates the screen after it ends.
global.fetch = jest.fn(() => new Promise<Response>(() => {}));
