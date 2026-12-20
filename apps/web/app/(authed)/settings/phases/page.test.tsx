import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({ fetchPhaseStretches: jest.fn(), fetchUserSettings: jest.fn() }));

// Echo the lead time the page passes on.
jest.mock('./PhaseSuggestionDaysForm', () => ({
  __esModule: true,
  default: ({ initialDays }: { initialDays: number }) => <div data-days={initialDays}>lead time</div>,
}));

// Echo what the page passes to each section.
jest.mock('./PhaseStretchesEditor', () => ({
  __esModule: true,
  default: ({ setting, initialStretches }: { setting: string; initialStretches: { id: string }[] }) => (
    <div data-setting={setting} data-ids={initialStretches.map((s) => s.id).join(',')}>
      editor
    </div>
  ),
}));

import { fetchPhaseStretches, fetchUserSettings } from '@/lib/api';
import PhasesPage from './page';

const mockedFetch = fetchPhaseStretches as unknown as jest.Mock;

const mockedSettings = fetchUserSettings as unknown as jest.Mock;

beforeEach(() => mockedSettings.mockResolvedValue({ phaseSuggestionDays: 14 }));

const stretch = (id: string, setting: 'diet' | 'training', phase: string) => ({
  id,
  setting,
  phase,
  startDate: '2026-01-05',
  endDate: null,
  createdAt: '2026-12-09T00:00:00.000Z',
});

describe('PhasesPage (#1563)', () => {
  it('gives each setting its own section, with only its own stretches', async () => {
    mockedFetch.mockResolvedValue([stretch('d1', 'diet', 'cut'), stretch('t1', 'training', 'strength'), stretch('d2', 'diet', 'bulk')]);
    const html = renderToStaticMarkup((await PhasesPage()) as ReactElement);
    expect(html).toContain('<div data-setting="diet" data-ids="d1,d2">');
    expect(html).toContain('<div data-setting="training" data-ids="t1">');
  });

  it('gives the lead time form the lifter’s saved days', async () => {
    mockedFetch.mockResolvedValue([]);
    mockedSettings.mockResolvedValue({ phaseSuggestionDays: 30 });
    const html = renderToStaticMarkup((await PhasesPage()) as ReactElement);
    expect(html).toContain('<div data-days="30">lead time</div>');
  });

  it('keeps the phases and says the lead time didn’t load, when only the settings read fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetch.mockResolvedValue([stretch('t1', 'training', 'strength')]);
    mockedSettings.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await PhasesPage()) as ReactElement);
    expect(html).toContain('<div data-setting="training" data-ids="t1">');
    expect(html).not.toContain('lead time');
    expect(html).toContain('role="alert"');
    error.mockRestore();
  });

  it('says the phases didn’t load, instead of showing empty lists, when the read fails', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetch.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await PhasesPage()) as ReactElement);
    expect(html).not.toContain('editor');
    expect(html).toContain('<p role="alert">Couldn’t load your diet and training phases. Reload the page to try again.</p>');
    expect(error).toHaveBeenCalledWith(
      '[PhasesPage] phase stretches fetch failed, showing the page as not loaded',
      expect.any(Error),
    );
    error.mockRestore();
  });
});
