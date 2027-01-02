import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchProgramSpec: jest.fn().mockResolvedValue([]),
  fetchTrainingMaxes: jest.fn().mockResolvedValue([]),
  fetchTrainingMaxHistory: jest.fn().mockResolvedValue({ entries: [] }),
  fetchTrainingMaxImportBatches: jest.fn(),
  fetchCustomLifts: jest.fn().mockResolvedValue([]),
  fetchCustomPrograms: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn().mockResolvedValue('5-3-1'),
  getUserSettings: jest.fn().mockResolvedValue({}),
}));
jest.mock('@/lib/preferences', () => ({ getPreferredUnit: jest.fn().mockResolvedValue('lbs') }));
jest.mock('./actions', () => ({ saveTrainingMaxes: jest.fn() }));

// Stub the client components so the test isolates what the page fetches and passes down.
jest.mock('./MissingTrainingMaxes', () => ({ __esModule: true, default: () => null }));
jest.mock('./TrainingMaxesForm', () => ({ __esModule: true, default: () => null }));
jest.mock('./MaxHistory', () => ({ __esModule: true, default: () => null }));
jest.mock('@/components/RepMaxCalculator', () => ({ __esModule: true, default: () => null }));
jest.mock('./TrainingMaxImports', () => ({
  __esModule: true,
  default: ({ imports, failed, programName }: { imports: unknown; failed: boolean; programName: string }) => (
    <div data-imports={JSON.stringify(imports)} data-failed={String(failed)} data-program-name={programName}>
      training-max-imports
    </div>
  ),
  TrainingMaxImportsLink: ({ count }: { count: number }) => <p data-link-count={count} />,
}));

import { fetchCustomLifts, fetchCustomPrograms, fetchTrainingMaxes, fetchTrainingMaxImportBatches } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { programDisplayName } from '@lifting-logbook/view-models';
import MissingTrainingMaxes from './MissingTrainingMaxes';
import TrainingMaxesForm from './TrainingMaxesForm';
import MaxHistory from './MaxHistory';
import TrainingMaxesPage from './page';

const mockedFetchImports = fetchTrainingMaxImportBatches as unknown as jest.Mock;
const mockedFetchMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const BATCH = { id: 'tm-1', program: '5-3-1', createdAt: '2026-11-21T18:04:09.000Z' };

describe('TrainingMaxesPage — training-max imports (#1405)', () => {
  beforeEach(() => mockedFetchImports.mockReset());

  it("passes the active program's training-max imports to the Undo list", async () => {
    mockedFetchImports.mockResolvedValue([BATCH]);
    const html = renderToStaticMarkup((await TrainingMaxesPage()) as ReactElement);
    expect(mockedFetchImports).toHaveBeenCalledWith('5-3-1');
    // Data-level assertion: the fetched batch reached the list.
    expect(html).toContain('tm-1');
    expect(html).toContain('data-failed="false"');
  });

  it("still renders the page, telling the list it failed, when the imports can't be read", async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetchImports.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await TrainingMaxesPage()) as ReactElement);
    expect(html).toContain('data-imports="[]"');
    expect(html).toContain('data-failed="true"');
    expect(error).toHaveBeenCalledWith(
      '[TrainingMaxesPage] training-max imports fetch failed, showing no Undo',
      expect.any(Error),
    );
    error.mockRestore();
  });

  it('names the program for each import and links to the imports from the top of the page (#3302)', async () => {
    mockedFetchImports.mockResolvedValue([BATCH, { ...BATCH, id: 'tm-0' }]);
    const html = renderToStaticMarkup((await TrainingMaxesPage()) as ReactElement);
    expect(html).toContain(`data-program-name="${programDisplayName('5-3-1', [])}"`);
    expect(html).toContain('data-link-count="2"');
    // A built-in program's name needs no read of the custom programs.
    expect(fetchCustomPrograms).not.toHaveBeenCalled();
  });

  it("names a custom program by the lifter's name, and says Custom program when it can't be read", async () => {
    const CUSTOM_ID = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
    const mockedActive = getActiveProgram as unknown as jest.Mock;
    const mockedCustomPrograms = fetchCustomPrograms as unknown as jest.Mock;
    mockedFetchImports.mockResolvedValue([BATCH]);

    mockedActive.mockResolvedValueOnce(CUSTOM_ID);
    mockedCustomPrograms.mockResolvedValueOnce([{ id: CUSTOM_ID, name: 'Winter Strength' }]);
    expect(renderToStaticMarkup((await TrainingMaxesPage()) as ReactElement)).toContain('data-program-name="Winter Strength"');

    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedActive.mockResolvedValueOnce(CUSTOM_ID);
    mockedCustomPrograms.mockRejectedValueOnce(new Error('API down'));
    expect(renderToStaticMarkup((await TrainingMaxesPage()) as ReactElement)).toContain('data-program-name="Custom program"');
    expect(error).toHaveBeenCalledWith(
      '[TrainingMaxesPage] custom programs fetch failed, imports say Custom program',
      expect.any(Error),
    );
    error.mockRestore();
  });

  // The form, history and missing-max prompt copy the maxes into state, so after an undo they must
  // remount, or the form's next Save writes the undone values back.
  it('keys the components that hold the maxes on the imports, so an undo remounts them', async () => {
    const holders = [MissingTrainingMaxes, TrainingMaxesForm, MaxHistory];
    // One key per holder, in the order above.
    const keysOf = async () => {
      const page = (await TrainingMaxesPage()) as ReactElement<{ children: ReactElement[] }>;
      return holders.map((holder) => page.props.children.find((c) => c.type === holder)?.key);
    };
    mockedFetchImports.mockResolvedValue([BATCH, { ...BATCH, id: 'tm-0' }]);
    const before = await keysOf();
    mockedFetchImports.mockResolvedValue([{ ...BATCH, id: 'tm-0' }]);
    const after = await keysOf();

    // Siblings sharing a key leave the old copy mounted beside the new one.
    expect(new Set(before).size).toBe(holders.length);
    before.forEach((key, i) => {
      expect(key).toEqual(expect.any(String));
      expect(after[i]).toEqual(expect.any(String));
      expect(after[i]).not.toBe(key);
    });
  });
});

describe('TrainingMaxesPage — custom lift names (#1291)', () => {
  const mockedFetchCustomLifts = fetchCustomLifts as unknown as jest.Mock;
  const formProps = async () => {
    const page = (await TrainingMaxesPage()) as ReactElement<{ children: ReactElement[] }>;
    return (page.props.children.find((c) => c.type === TrainingMaxesForm) as ReactElement<{ customLifts: unknown }>)
      .props;
  };
  beforeEach(() => mockedFetchImports.mockReset().mockResolvedValue([]));

  it("passes the lifter's custom lifts to the form, which names their rows", async () => {
    const lift = { id: 'c-1', name: 'Zercher Squat' };
    mockedFetchCustomLifts.mockResolvedValueOnce([lift]);
    expect((await formProps()).customLifts).toEqual([lift]);
  });

  it("still renders the form, without custom lifts, when they can't be read", async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetchCustomLifts.mockRejectedValueOnce(new Error('API down'));
    expect((await formProps()).customLifts).toEqual([]);
    expect(error).toHaveBeenCalledWith(
      '[TrainingMaxesPage] custom lifts fetch failed, showing custom lifts by id',
      expect.any(Error),
    );
    error.mockRestore();
  });

  describe('a deleted custom lift (#2568)', () => {
    const KEPT = { id: 'c-1', name: 'Zercher Squat' };
    const DELETED = { id: 'c-2', name: 'Yoke Walk', archivedAt: '2026-12-01T00:00:00.000Z' };
    // The real form, given what the page passes it, so the rows show the names the page reads.
    const renderForm = async () => {
      const { default: RealForm } = jest.requireActual<{ default: typeof TrainingMaxesForm }>('./TrainingMaxesForm');
      return renderToStaticMarkup(<RealForm {...((await formProps()) as unknown as Parameters<typeof TrainingMaxesForm>[0])} />);
    };
    beforeEach(() => {
      // As the API answers: deleted lifts only when asked for.
      mockedFetchCustomLifts.mockImplementation(async (options?: { includeArchived?: boolean }) =>
        options?.includeArchived ? [KEPT, DELETED] : [KEPT],
      );
    });
    afterEach(() => {
      mockedFetchCustomLifts.mockReset().mockResolvedValue([]);
      mockedFetchMaxes.mockReset().mockResolvedValue([]);
    });

    it("names the deleted lift's training max row, not by its id", async () => {
      mockedFetchMaxes.mockResolvedValue([{ lift: DELETED.id, weight: 135, unit: 'lbs', dateUpdated: '2026-11-01' }]);
      const html = await renderForm();
      expect(html).toContain('Yoke Walk');
      expect(html).not.toContain('>c-2<');
    });

    it('gives the deleted lift no row when it has no training max', async () => {
      mockedFetchMaxes.mockResolvedValue([{ lift: KEPT.id, weight: 225, unit: 'lbs', dateUpdated: '2026-11-01' }]);
      const html = await renderForm();
      expect(html).toContain('Zercher Squat');
      expect(html).not.toContain('Yoke Walk');
      // Marked deleted, as every page marks one, so a picker would leave it out (#1293).
      expect((await formProps()).customLifts).toEqual([KEPT, { id: DELETED.id, name: DELETED.name, archived: true }]);
    });
  });
});
