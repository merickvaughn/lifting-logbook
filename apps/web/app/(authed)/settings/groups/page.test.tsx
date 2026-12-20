import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchBarbellComplexes: jest.fn(),
  fetchSavedGroups: jest.fn(),
  fetchCustomLifts: jest.fn(),
}));

// Echo what the page passes down.
jest.mock('./ComplexesEditor', () => ({
  __esModule: true,
  default: ({ initialComplexes, customLifts }: { initialComplexes: unknown[]; customLifts: unknown[] }) => (
    <div data-complexes={JSON.stringify(initialComplexes)} data-custom-lifts={JSON.stringify(customLifts)}>
      complexes-editor
    </div>
  ),
}));
jest.mock('./SavedGroupsEditor', () => ({
  __esModule: true,
  default: ({ initialGroups, customLifts }: { initialGroups: unknown[]; customLifts: unknown[] }) => (
    <div data-groups={JSON.stringify(initialGroups)} data-group-lifts={JSON.stringify(customLifts)}>
      groups-editor
    </div>
  ),
}));

import { fetchBarbellComplexes, fetchCustomLifts, fetchSavedGroups } from '@/lib/api';
import GroupsPage from './page';

const mockedFetchBarbellComplexes = fetchBarbellComplexes as unknown as jest.Mock;
const mockedFetchCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedFetchSavedGroups = fetchSavedGroups as unknown as jest.Mock;

const BEAR = { id: 'c1', name: 'Bear', components: [], interval: null, trainingMax: null, createdAt: '2026-12-07T00:00:00.000Z' };
const ARMS = { id: 'g1', name: 'Arms', lifts: [], createdAt: '2026-12-07T00:00:00.000Z' };

describe('GroupsPage (#1495, #1742)', () => {
  beforeEach(() => {
    mockedFetchBarbellComplexes.mockReset().mockResolvedValue([]);
    mockedFetchCustomLifts.mockReset().mockResolvedValue([]);
    mockedFetchSavedGroups.mockReset().mockResolvedValue([]);
  });

  // One list failing leaves the other section working (review finding 11 on #1812).
  it('shows the complexes, and says the supersets and circuits didn’t load, when only the groups fail', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetchBarbellComplexes.mockResolvedValue([BEAR]);
    mockedFetchSavedGroups.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await GroupsPage()) as ReactElement);
    expect(html).toContain('&quot;name&quot;:&quot;Bear&quot;');
    expect(html).not.toContain('groups-editor');
    expect(html).toContain('<p role="alert">Couldn’t load your supersets and circuits. Reload the page to try again.</p>');
    expect(error).toHaveBeenCalledWith('[GroupsPage] saved groups fetch failed, showing that section as not loaded', expect.any(Error));
    error.mockRestore();
  });

  it('shows the supersets and circuits, and says the complexes didn’t load, when only the complexes fail', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetchBarbellComplexes.mockRejectedValue(new Error('API down'));
    mockedFetchSavedGroups.mockResolvedValue([ARMS]);
    const html = renderToStaticMarkup((await GroupsPage()) as ReactElement);
    expect(html).toContain('&quot;name&quot;:&quot;Arms&quot;');
    expect(html).not.toContain('complexes-editor');
    expect(html).toContain('<p role="alert">Couldn’t load your complexes. Reload the page to try again.</p>');
    expect(error).toHaveBeenCalledWith('[GroupsPage] complexes fetch failed, showing that section as not loaded', expect.any(Error));
    error.mockRestore();
  });

  it('lists the complexes and the supersets and circuits, offering the lifter’s own lifts by id and name', async () => {
    mockedFetchSavedGroups.mockResolvedValue([ARMS]);
    mockedFetchCustomLifts.mockResolvedValue([{ id: 'custom-1', name: 'Hang Clean', classification: 'compound' }]);
    const html = renderToStaticMarkup((await GroupsPage()) as ReactElement);
    expect(html).toContain('complexes-editor');
    expect(html).toContain('data-custom-lifts="[{&quot;id&quot;:&quot;custom-1&quot;,&quot;name&quot;:&quot;Hang Clean&quot;}]"');
    expect(html).toContain('data-group-lifts="[{&quot;id&quot;:&quot;custom-1&quot;,&quot;name&quot;:&quot;Hang Clean&quot;}]"');
    expect(html).toContain('&quot;name&quot;:&quot;Arms&quot;');
  });

  it('passes a deleted custom lift marked as deleted, so a group naming it shows its name (#1293)', async () => {
    mockedFetchCustomLifts.mockResolvedValue([
      { id: 'custom-1', name: 'Hang Clean', classification: 'compound' },
      { id: 'custom-2', name: 'Zercher Hold', classification: 'accessory', archivedAt: '2026-12-01T00:00:00.000Z' },
    ]);
    const html = renderToStaticMarkup((await GroupsPage()) as ReactElement);
    expect(mockedFetchCustomLifts).toHaveBeenCalledWith({ includeArchived: true });
    expect(html).toContain('{&quot;id&quot;:&quot;custom-2&quot;,&quot;name&quot;:&quot;Zercher Hold&quot;,&quot;archived&quot;:true}');
  });

  it('still renders, offering catalog lifts only, when custom lifts can’t be read', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetchCustomLifts.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await GroupsPage()) as ReactElement);
    expect(html).toContain('data-custom-lifts="[]"');
    expect(html).toContain('data-group-lifts="[]"');
    expect(error).toHaveBeenCalledWith(
      '[GroupsPage] custom lifts fetch failed, offering catalog lifts only',
      expect.any(Error),
    );
    error.mockRestore();
  });
});
