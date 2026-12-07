import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchBarbellComplexes: jest.fn().mockResolvedValue([]),
  fetchSavedGroups: jest.fn(),
  fetchCustomLifts: jest.fn(),
}));

// Echo what the page passes down.
jest.mock('./ComplexesEditor', () => ({
  __esModule: true,
  default: ({ customLifts }: { customLifts: unknown[] }) => (
    <div data-custom-lifts={JSON.stringify(customLifts)}>complexes-editor</div>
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

import { fetchCustomLifts, fetchSavedGroups } from '@/lib/api';
import GroupsPage from './page';

const mockedFetchCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedFetchSavedGroups = fetchSavedGroups as unknown as jest.Mock;

describe('GroupsPage (#1495, #1742)', () => {
  beforeEach(() => {
    mockedFetchCustomLifts.mockReset();
    mockedFetchSavedGroups.mockReset().mockResolvedValue([]);
  });

  it('lists the complexes and the saved groups, offering the lifter’s own lifts by id and name', async () => {
    const group = { id: 'g1', name: 'Arms', lifts: [], createdAt: '2026-12-07T00:00:00.000Z' };
    mockedFetchSavedGroups.mockResolvedValue([group]);
    mockedFetchCustomLifts.mockResolvedValue([{ id: 'custom-1', name: 'Hang Clean', classification: 'compound' }]);
    const html = renderToStaticMarkup((await GroupsPage()) as ReactElement);
    expect(html).toContain('complexes-editor');
    expect(html).toContain('data-custom-lifts="[{&quot;id&quot;:&quot;custom-1&quot;,&quot;name&quot;:&quot;Hang Clean&quot;}]"');
    expect(html).toContain('data-group-lifts="[{&quot;id&quot;:&quot;custom-1&quot;,&quot;name&quot;:&quot;Hang Clean&quot;}]"');
    expect(html).toContain('&quot;name&quot;:&quot;Arms&quot;');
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
