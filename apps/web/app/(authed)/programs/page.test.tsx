import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchUserSettings: jest.fn().mockResolvedValue({ activeProgram: null }),
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
  fetchBarbellComplexes: jest.fn(),
  fetchAllLiftMetadata: jest.fn().mockResolvedValue([]),
  fetchCustomLifts: jest.fn().mockRejectedValue(new Error('API down')),
}));

// Echo the complexes and volume inputs the page passes down.
jest.mock('./ProgramsTabs', () => ({
  __esModule: true,
  default: ({ complexes, volumeInputs, deepLink }: { complexes: unknown; volumeInputs: unknown; deepLink: unknown }) => (
    <div
      data-complexes={JSON.stringify(complexes)}
      data-volume={JSON.stringify(volumeInputs)}
      data-link={JSON.stringify(deepLink)}
    >
      programs-tabs
    </div>
  ),
}));

import { fetchBarbellComplexes } from '@/lib/api';
import ProgramsPage from './page';

const mockedComplexes = fetchBarbellComplexes as unknown as jest.Mock;

describe('ProgramsPage — the complexes (#1495)', () => {
  it('passes the lifter’s complexes down', async () => {
    mockedComplexes.mockResolvedValue([{ id: 'c-bear', name: 'Bear', components: [], createdAt: '2026-11-27' }]);
    const html = renderToStaticMarkup((await ProgramsPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('&quot;name&quot;:&quot;Bear&quot;');
  });

  it('passes null, not an empty list, when they can’t be read, so a complex row isn’t called deleted', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedComplexes.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await ProgramsPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('data-complexes="null"');
    expect(error).toHaveBeenCalledWith('[ProgramsPage] complexes fetch failed, the editor offers lifts only', expect.any(Error));
    error.mockRestore();
  });
});

describe('ProgramsPage — the way to the complexes (#2089)', () => {
  it('links "Barbell complexes" to Settings → Complexes & Groups', async () => {
    mockedComplexes.mockResolvedValue([]);
    const html = renderToStaticMarkup((await ProgramsPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('<a href="/settings/groups">Barbell complexes</a>');
    expect(html).toContain('Settings → Complexes &amp; Groups');
  });
});

describe('ProgramsPage — a link into the editor (#976)', () => {
  beforeEach(() => mockedComplexes.mockResolvedValue([]));

  async function linkFor(params: Record<string, string>) {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    const html = renderToStaticMarkup((await ProgramsPage({ searchParams: Promise.resolve(params) })) as ReactElement);
    error.mockRestore();
    return html.match(/data-link="([^"]*)"/)?.[1].replace(/&quot;/g, '"');
  }

  it('passes the template to clone down', async () => {
    expect(await linkFor({ clone: '5-3-1' })).toBe('{"mode":"clone","templateId":"531"}');
  });

  it('ignores a link to something that is not a program', async () => {
    expect(await linkFor({ edit: '../settings' })).toBe('null');
  });
});

describe('ProgramsPage — weekly sets (#1018)', () => {
  it('passes the volume inputs down, flagging the ones that failed to load', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedComplexes.mockResolvedValue([]);
    const html = renderToStaticMarkup((await ProgramsPage({ searchParams: Promise.resolve({}) })) as ReactElement);
    expect(html).toContain('&quot;overridesFailed&quot;:false');
    expect(html).toContain('&quot;customLiftsFailed&quot;:true');
    error.mockRestore();
  });
});
