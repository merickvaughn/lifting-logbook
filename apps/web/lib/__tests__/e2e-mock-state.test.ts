import { E2E_MOCK_STATE_HEADER, e2eMockStateHeaders, e2eTestRequestHeaders } from '../e2e-mock-state';

describe('e2eTestRequestHeaders', () => {
  it("names the worker's mock on a run against the mock router", () => {
    expect(e2eTestRequestHeaders(1, 'http://127.0.0.1:3004')).toEqual({ 'x-e2e-mock-state': '1' });
  });

  // The staging run talks to the real API, whose CORS rejects the header (#2687's staging failure).
  it('sends nothing on a run with no mock router', () => {
    expect(e2eTestRequestHeaders(1, undefined)).toEqual({});
  });
});

describe('e2eMockStateHeaders', () => {
  it("passes on the worker's mock state header", () => {
    expect(e2eMockStateHeaders(new Headers({ [E2E_MOCK_STATE_HEADER]: '1' }))).toEqual({ 'x-e2e-mock-state': '1' });
  });

  it('sends nothing when the request has no such header', () => {
    expect(e2eMockStateHeaders(new Headers({ cookie: 'a=b' }))).toEqual({});
  });
});
