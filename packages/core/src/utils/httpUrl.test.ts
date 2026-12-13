import { parseHttpUrl } from './httpUrl';
import { parseGoogleSheetUrl } from './import/googleSheetUrl';
import { canonicalProductUrl } from '../supplements/import';

const ID = '15s6_k614x9FzQtHxQDxh82CjDKYqHaS-VZtmS0he-8Q';

describe('parseHttpUrl', () => {
  // On the links it accepts, every field agrees with WHATWG URL as Node implements it.
  it.each([
    'https://www.amazon.com/gp/product/B000GZSJEM/ref=x?ie=UTF8&psc=1&tag=x-20',
    'https://example.com/p/1?utm_source=a&color=red&fbclid=z#top',
    'https://me:secret@example.com/p/1',
    'https://me@example.com:8443/p/1?',
    'HTTPS://Example.COM/p/1',
    'http://example.com:80',
    'https://example.com:443/a?b',
    'https://example.com:0443/a',
    `https://docs.google.com/spreadsheets/d/${ID}/edit?gid=1#gid=1`,
    `https://docs.google.com@evil.example/spreadsheets/d/${ID}`,
    'https://www.amazon.fr/Créatine-Monohydrate/dp/B000GZSJEM',
    "https://example.com/it's?q=it's",
    'https://example.com?a=1',
    'https://example.com#frag',
  ])('agrees with WHATWG URL on %s', (link) => {
    const whatwg = new URL(link);
    expect(parseHttpUrl(link)).toEqual({
      protocol: whatwg.protocol,
      hostname: whatwg.hostname,
      port: whatwg.port,
      pathname: whatwg.pathname,
      search: whatwg.search,
    });
  });

  it.each([
    'not a url',
    'not a url #x',
    'javascript:alert(1)',
    'ftp://example.com/p/1',
    'https://',
    'https:///p',
    'https://example.com:99999/p',
    'https://[::1]/p',
    `https://evil.example\\@docs.google.com/spreadsheets/d/${ID}`,
    'https://exa mple.com/p',
    'https://example.com/a\tb',
    'https://docs%2Egoogle.com/p',
    'https://example.com/<script>',
  ])('refuses %s', (link) => {
    expect(parseHttpUrl(link)).toBeUndefined();
  });
});

// React Native installs a partial `URL` as the global (#1649), so core must not use it: with the
// global replaced by one that throws, both functions still answer as they do on Node.
describe('without the platform URL', () => {
  const platformUrl = globalThis.URL;
  beforeAll(() => {
    globalThis.URL = class {
      constructor() {
        throw new Error('core used the platform URL');
      }
    } as unknown as typeof URL;
  });
  afterAll(() => {
    globalThis.URL = platformUrl;
  });

  it('canonicalProductUrl cleans a link', () => {
    expect(canonicalProductUrl('https://me:secret@Example.com/p/1?utm_source=a&color=red#top')).toBe('https://example.com/p/1?color=red');
    expect(canonicalProductUrl('https://www.amazon.com/gp/product/B000GZSJEM/ref=x?tag=x-20')).toBe('https://www.amazon.com/dp/B000GZSJEM');
  });

  it('parseGoogleSheetUrl reads a Sheets link and rejects another host', () => {
    expect(parseGoogleSheetUrl(`HTTPS://DOCS.GOOGLE.COM/spreadsheets/d/${ID}/edit`)).toEqual({ ok: true, spreadsheetId: ID });
    expect(parseGoogleSheetUrl(`https://evil.example\\@docs.google.com/spreadsheets/d/${ID}`).ok).toBe(false);
  });
});
