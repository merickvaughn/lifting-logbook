/**
 * @jest-environment node
 */
import { ApiClientError } from '@lifting-logbook/api-client';
import { authorizeGoogleSheet } from '@/lib/api';
import { GET } from './route';

jest.mock('@/lib/api', () => ({ authorizeGoogleSheet: jest.fn() }));

const authorize = authorizeGoogleSheet as jest.Mock;

// spec: requirement-303
describe('GET /settings/data/google-sheet/start (#3235)', () => {
  let consoleError: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    consoleError = jest.spyOn(console, 'error').mockImplementation(() => {});
  });
  afterEach(() => consoleError.mockRestore());

  it('sends the browser to the consent address the API gives', async () => {
    authorize.mockResolvedValue({ url: 'https://accounts.google.com/o/oauth2/v2/auth?state=st8' });
    const res = await GET();

    expect(authorize).toHaveBeenCalledTimes(1);
    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe('https://accounts.google.com/o/oauth2/v2/auth?state=st8');
    expect(res.headers.get('Cache-Control')).toBe('no-store');
  });

  it.each([
    ['a 401, as signin', new ApiClientError('x', 401), 'signin'],
    ['an unconfigured API, as unstarted', new ApiClientError('x', 503, undefined, { error: 'google-sheet-unconfigured' }), 'unstarted'],
    ['a network failure, as unstarted', new TypeError('fetch failed'), 'unstarted'],
  ])('goes back to Settings > Data after %s', async (_label, err, notice) => {
    authorize.mockRejectedValue(err);
    const res = await GET();

    expect(res.status).toBe(303);
    expect(res.headers.get('Location')).toBe(`/settings/data?google_sheet=${notice}`);
    expect(consoleError).toHaveBeenCalledWith('[google-sheet-start] authorize failed', expect.any(Object));
  });
});
