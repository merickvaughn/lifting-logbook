import { E2E_MOCK_STATE_HEADER, e2eMockStateHeaders } from '../e2e-mock-state';

describe('e2eMockStateHeaders', () => {
  it("passes on the worker's mock state header", () => {
    expect(e2eMockStateHeaders(new Headers({ [E2E_MOCK_STATE_HEADER]: '1' }))).toEqual({ 'x-e2e-mock-state': '1' });
  });

  it('sends nothing when the request has no such header', () => {
    expect(e2eMockStateHeaders(new Headers({ cookie: 'a=b' }))).toEqual({});
  });
});
