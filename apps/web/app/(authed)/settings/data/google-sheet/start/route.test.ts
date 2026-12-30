/**
 * @jest-environment node
 */
import { ApiClientError } from '@lifting-logbook/api-client';
import { authorizeGoogleSheet } from '@/lib/api';
import { GET } from './route';

jest.mock('@/lib/api', () => ({ authorizeGoogleSheet: jest.fn() }));

const authorize = authorizeGoogleSheet as jest.Mock;

/** A request to the route, with the browser's Sec-Fetch-Site header when given. */
const request = (site?: string) =>
  new Request('https://web.test/settings/data/google-sheet/start', {
    headers: site === undefined ? {} : { 'sec-fetch-site': site },
  });

// spec: requirement-303
describe('GET /settings/data/google-sheet/start (#3235)', () => {
  let consoleError: jest.SpyInstance;
  let consoleWarn: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
    consoleWarn = jest.spyOn(console, 'warn').mockImplementation(() => {});
  });
  afterEach(() => {
    consoleError.mockRestore();
    consoleWarn.mockRestore();
  });

  it.each([
    ['moved here on the same origin, as /sign-in/from-app does', 'same-origin'],
    ['opened directly', 'none'],
    ['from a browser that sends no Sec-Fetch-Site', undefined],
  ])('sends the browser to the consent address the API gives when %s', async (_label, site) => {
    authorize.mockResolvedValue({ url: 'https://accounts.google.com/o/oauth2/v2/auth?state=st8' });
    const res = await GET(request(site));

    expect(authorize).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=st8');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each(['cross-site', 'same-site'])('starts nothing for a request another site started (%s)', async (site) => {
    const res = await GET(request(site));

    expect(authorize).not.toHaveBeenCalled();
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('/settings/data?google_sheet=unstarted');
    expect(consoleWarn).toHaveBeenCalledWith('[google-sheet-start] refused a request started elsewhere', { site });
  });

  it.each([
    ['a 401, as signin', new ApiClientError('x', 401), 'signin'],
    ['an unconfigured API, as unstarted', new ApiClientError('x', 503, undefined, { error: 'google-sheet-unconfigured' }), 'unstarted'],
    ['a network failure, as unstarted', new TypeError('fetch failed'), 'unstarted'],
  ])('goes back to Settings > Data after %s', async (_label, err, notice) => {
    authorize.mockRejectedValue(err);
    const res = await GET(request('same-origin'));

    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`/settings/data?google_sheet=${notice}`);
    expect(consoleError).toHaveBeenCalledWith('[google-sheet-start] authorize failed', expect.any(Object));
  });
});
