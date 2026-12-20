import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';
import { render, screen } from '@testing-library/react';
import { liftDemoLink } from '@lifting-logbook/view-models';

jest.mock('@/lib/api', () => ({
  fetchTrainingMaxes: jest.fn().mockResolvedValue([]),
  fetchTrainingMaxHistory: jest.fn().mockResolvedValue({ entries: [] }),
  fetchLiftRecords: jest.fn().mockResolvedValue([]),
  fetchCustomLifts: jest.fn(),
  fetchAllLiftMetadata: jest.fn().mockResolvedValue([]),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
}));

jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('lbs'),
}));

jest.mock('next/navigation', () => ({
  notFound: jest.fn(() => {
    throw new Error('NOT_FOUND');
  }),
}));

jest.mock('./LiftHistoryFilters', () => ({
  __esModule: true,
  default: ({ records, partners }: { records: { date: string }[]; partners: Record<string, string[]> }) => (
    <div>
      <p>history-filters:{records.map((r) => r.date).join(',')}</p>
      {Object.entries(partners).map(([id, names]) => (
        <p key={id}>{`partners-${id}=${names.join('+')};`}</p>
      ))}
    </div>
  ),
}));

import {
  fetchAllLiftMetadata,
  fetchCustomLifts,
  fetchLiftRecords,
  fetchTrainingMaxes,
  fetchTrainingMaxHistory,
} from '@/lib/api';
import LiftDetailPage from './page';

const mockedCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockedHistory = fetchTrainingMaxHistory as unknown as jest.Mock;
const mockedRecords = fetchLiftRecords as unknown as jest.Mock;

async function renderLift(lift: string): Promise<string> {
  const element = (await LiftDetailPage({
    params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1', lift: encodeURIComponent(lift) }),
  })) as ReactElement;
  return renderToStaticMarkup(element);
}

describe('LiftDetailPage — rows stored under another spelling (#1118)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCustomLifts.mockResolvedValue([]);
  });

  afterEach(() => {
    mockedMaxes.mockResolvedValue([]);
    mockedHistory.mockResolvedValue({ entries: [] });
    mockedRecords.mockResolvedValue([]);
  });

  const record = (lift: string, date: string) => ({ id: date, lift, date, setNum: 1, weight: 180, reps: 8, notes: '' });

  it('lists imported maxes and sets stored by id under the program’s name', async () => {
    mockedMaxes.mockResolvedValue([{ lift: 'bench-press', weight: 200, unit: 'lbs', dateUpdated: '2025-12-29' }]);
    mockedHistory.mockResolvedValue({
      entries: [{ id: 'h1', lift: 'bench-press', weight: 190, unit: 'lbs', date: '2025-06-01', isPR: false }],
    });
    mockedRecords.mockResolvedValue([
      record('bench-press', '2026-01-05'),
      record('Bench Press', '2026-01-12'),
      record('Squat', '2026-01-13'),
    ]);

    const html = await renderLift('Bench Press');

    expect(html).toContain('200');
    expect(html).not.toContain('No training max set.');
    expect(html).toContain('2025-06-01');
    // Both spellings of the lift, newest first, and nothing from another lift.
    expect(html).toContain('history-filters:2026-01-12,2026-01-05');
  });

  it('shows the same rows when opened by the stored id', async () => {
    mockedRecords.mockResolvedValue([record('Bench Press', '2026-01-12')]);

    expect(await renderLift('bench-press')).toContain('history-filters:2026-01-12');
  });

  it('keeps a substitute’s sets off the page of the lift it replaces', async () => {
    mockedRecords.mockResolvedValue([record('Deadlift', '2026-01-12'), record('Romanian Deadlift', '2026-01-13')]);

    expect(await renderLift('Deadlift')).toContain('history-filters:2026-01-12<');
  });
});

describe('LiftDetailPage — the training-max table (#2229)', () => {
  it('names the record column for screen readers', async () => {
    mockedHistory.mockResolvedValue({
      entries: [{ id: 'h1', lift: 'bench-press', weight: 190, unit: 'lbs', date: '2025-06-01', isPR: true }],
    });
    mockedRecords.mockResolvedValue([]);
    const html = await renderLift('Bench Press');
    expect(html).toMatch(/<th><span class="[^"]*">Record<\/span><\/th>/);
    expect(html).not.toContain('<th></th>');
  });
});

describe('LiftDetailPage — a lift with nothing logged yet (#1060)', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockedCustomLifts.mockResolvedValue([{ name: 'Cable Y-Raise', id: 'c-1' }]);
  });

  it('shows a catalog lift, such as a focus lift, with an empty history', async () => {
    const html = await renderLift('Lateral Raise');

    expect(html).toContain('Lateral Raise');
    expect(html).toContain('No sets logged yet.');
  });

  it('shows one of the lifter’s custom lifts with an empty history', async () => {
    const html = await renderLift('Cable Y-Raise');

    expect(html).toContain('Cable Y-Raise');
    expect(html).toContain('No sets logged yet.');
  });

  it('is not found for a lift nobody knows', async () => {
    await expect(renderLift('Nonexistent Lift')).rejects.toThrow('NOT_FOUND');
  });

  it('is not found, and says why, when the custom-lift fetch fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));

    await expect(renderLift('Cable Y-Raise')).rejects.toThrow('NOT_FOUND');
    expect(errSpy).toHaveBeenCalledWith(
      '[LiftDetailPage] custom lifts fetch failed, showing the lift as stored',
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});

describe('LiftDetailPage — a lift stored under an id (#1807)', () => {
  const record = (lift: string, date: string) => ({ id: date, lift, date, setNum: 1, weight: 180, reps: 8, notes: '' });

  beforeEach(() => {
    jest.clearAllMocks();
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-zc', name: 'Zercher Carry' }]);
  });

  afterEach(() => {
    mockedRecords.mockResolvedValue([]);
  });

  it('heads a custom lift’s id with its name, listing the sets stored under the id', async () => {
    mockedRecords.mockResolvedValue([record('custom-lift-zc', '2026-01-12')]);

    const html = await renderLift('custom-lift-zc');

    expect(html).toContain('>Zercher Carry</h1>');
    expect(html).toContain('history-filters:2026-01-12');
  });

  it('heads a deleted custom lift with its name, and asks for deleted lifts to find it (#1293)', async () => {
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-zc', name: 'Zercher Carry', archivedAt: '2026-12-01T00:00:00.000Z' }]);
    mockedRecords.mockResolvedValue([record('custom-lift-zc', '2026-01-12')]);

    const html = await renderLift('custom-lift-zc');

    expect(mockedCustomLifts).toHaveBeenCalledWith({ includeArchived: true });
    expect(html).toContain('>Zercher Carry</h1>');
  });

  it('is not found for a deleted custom lift with no history (#1293)', async () => {
    mockedCustomLifts.mockResolvedValue([{ id: 'custom-lift-zc', name: 'Zercher Carry', archivedAt: '2026-12-01T00:00:00.000Z' }]);

    await expect(renderLift('custom-lift-zc')).rejects.toThrow('NOT_FOUND');
  });

  it('heads a catalog id with the catalog name', async () => {
    mockedRecords.mockResolvedValue([record('barbell-row', '2026-01-12')]);

    const html = await renderLift('barbell-row');

    expect(html).toContain('>Barbell Row</h1>');
    expect(html).toContain('history-filters:2026-01-12');
  });

  it('heads a custom lift by its id, and says why, when the custom-lift read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedCustomLifts.mockRejectedValue(new Error('API down'));
    mockedRecords.mockResolvedValue([record('custom-lift-zc', '2026-01-12')]);

    expect(await renderLift('custom-lift-zc')).toContain('>custom-lift-zc</h1>');
    expect(errSpy).toHaveBeenCalledWith('[LiftDetailPage] custom lifts fetch failed, showing the lift as stored', expect.any(Error));
    errSpy.mockRestore();
  });
});

describe('LiftDetailPage — grouped sets (#1746)', () => {
  const ZERCHER = '0f8e2b1c-5d4a-4e7b-9c3f-2a1b6d8e9f00';

  afterEach(() => {
    mockedRecords.mockResolvedValue([]);
  });

  it('passes the other lifts’ names, a custom lift’s too, to this lift’s sets', async () => {
    const set = (id: string, lift: string) => ({
      id, lift, program: '5-3-1', macrocycleNum: 1, workoutNum: 1, date: '2026-01-12',
      setNum: 1, weight: 180, reps: 8, notes: '', setGroup: 'A',
    });
    mockedCustomLifts.mockResolvedValue([{ id: ZERCHER, name: 'Zercher Carry' }]);
    mockedRecords.mockResolvedValue([set('bench', 'Bench Press'), set('row', 'barbell-row'), set('carry', ZERCHER)]);

    expect(await renderLift('Bench Press')).toContain('partners-bench=Barbell Row+Zercher Carry;');
  });

  it('reads a catalog lift’s custom lifts alongside its other reads, not after them (#1896)', async () => {
    let resolveRecords: (rows: unknown[]) => void = () => undefined;
    mockedCustomLifts.mockClear();
    mockedRecords.mockReturnValue(new Promise((resolve) => { resolveRecords = resolve; }));

    const page = renderLift('Bench Press');
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(mockedCustomLifts).toHaveBeenCalledTimes(1);

    resolveRecords([]);
    await page;
    expect(mockedCustomLifts).toHaveBeenCalledTimes(1);
  });
});

describe('LiftDetailPage — the how-to video link (#2292)', () => {
  beforeEach(() => mockedCustomLifts.mockResolvedValue([]));

  it('links the lift’s video under its heading, by name, in a new tab', async () => {
    const element = (await LiftDetailPage({
      params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1', lift: 'bench-press' }),
    })) as ReactElement;
    render(element);

    const link = screen.getByRole('link', { name: liftDemoLink('Bench Press').accessibleName });
    expect(link).toHaveAttribute('href', liftDemoLink('Bench Press').href);
    expect(link).toHaveAttribute('target', '_blank');
    expect(link).toHaveAttribute('rel', 'noopener noreferrer');
  });
});

describe('LiftDetailPage — the lifter’s own how-to video link (#2293)', () => {
  const OWN = 'https://www.instagram.com/p/bench-form/';
  const mockedMetadata = jest.mocked(fetchAllLiftMetadata);

  beforeEach(() => {
    mockedCustomLifts.mockResolvedValue([]);
    mockedMetadata.mockClear();
  });
  afterEach(() => mockedMetadata.mockResolvedValue([]));

  const open = async (lift: string) => {
    render((await LiftDetailPage({ params: Promise.resolve({ macrocycleNum: '1', workoutNum: '1', lift }) })) as ReactElement);
    return screen.getByRole('link', { name: /^How to/ });
  };

  it('wins over the catalog’s video, found under another spelling of the lift, in one read', async () => {
    mockedMetadata.mockResolvedValue([{ lift: 'Bench Press', demoUrl: OWN }] as Awaited<ReturnType<typeof fetchAllLiftMetadata>>);

    const link = await open('bench-press');
    expect(link).toHaveAttribute('href', OWN);
    expect(link).toHaveAccessibleName(liftDemoLink('Bench Press', OWN).accessibleName);
    expect(mockedMetadata).toHaveBeenCalledTimes(1);
  });

  it('leaves the catalog’s video, and says why, when the metadata read fails', async () => {
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedMetadata.mockRejectedValue(new Error('API down'));

    expect(await open('bench-press')).toHaveAttribute('href', liftDemoLink('Bench Press').href);
    expect(errSpy).toHaveBeenCalledWith(
      expect.stringContaining('[LiftDetailPage] lift metadata fetch failed'),
      expect.any(Error),
    );
    errSpy.mockRestore();
  });
});
