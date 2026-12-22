import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchCustomLifts: jest.fn(),
  fetchLatestBodyWeight: jest.fn().mockResolvedValue(null),
  fetchStrengthGoals: jest.fn().mockResolvedValue([]),
  fetchTrainingMaxes: jest.fn().mockResolvedValue([]),
}));
jest.mock('@/lib/active-program', () => ({ getActiveProgram: jest.fn().mockResolvedValue('5-3-1') }));
jest.mock('@/lib/preferences', () => ({ getPreferredUnit: jest.fn().mockResolvedValue('lbs') }));
jest.mock('./actions', () => ({ saveStrengthGoal: jest.fn(), removeStrengthGoal: jest.fn(), saveBodyWeight: jest.fn() }));

// Stub the client form so the test isolates the page's custom-lift fetch. It echoes the
// custom lifts it was given so we can assert what the page passed down.
jest.mock('./StrengthGoalsForm', () => ({
  __esModule: true,
  default: ({ customLifts }: { customLifts: unknown }) => (
    <div data-custom-lifts={JSON.stringify(customLifts)}>strength-goals-form</div>
  ),
}));

import { fetchCustomLifts, fetchStrengthGoals } from '@/lib/api';
import StrengthGoalsForm from './StrengthGoalsForm';
import StrengthGoalsPage from './page';

const mockedFetchCustomLifts = fetchCustomLifts as unknown as jest.Mock;
const mockedFetchGoals = fetchStrengthGoals as unknown as jest.Mock;

describe('StrengthGoalsPage — custom lift names (#1179)', () => {
  beforeEach(() => mockedFetchCustomLifts.mockReset());

  it('passes the fetched custom lifts to the form', async () => {
    mockedFetchCustomLifts.mockResolvedValue([{ id: 'custom-1', name: 'Squat (custom)' }]);
    const html = renderToStaticMarkup((await StrengthGoalsPage()) as ReactElement);
    // Data-level assertion: the real fetched lift reached the form.
    expect(html).toContain('Squat (custom)');
  });

  it('still renders the form, with no custom lifts, when they can\'t be read', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetchCustomLifts.mockRejectedValue(new Error('API down'));
    const html = renderToStaticMarkup((await StrengthGoalsPage()) as ReactElement);
    expect(html).toContain('strength-goals-form');
    expect(html).toContain('data-custom-lifts="[]"');
    expect(error).toHaveBeenCalledWith(
      '[StrengthGoalsPage] custom lifts fetch failed, showing custom lifts by id',
      expect.any(Error),
    );
    error.mockRestore();
  });

  describe('a deleted custom lift (#2568)', () => {
    const KEPT = { id: 'c-1', name: 'Zercher Squat' };
    const DELETED = { id: 'c-2', name: 'Yoke Walk', archivedAt: '2026-12-01T00:00:00.000Z' };
    // The real form, given what the page passes it, so the goals show the names the page reads.
    const renderForm = async () => {
      const { default: RealForm } = jest.requireActual<{ default: typeof StrengthGoalsForm }>('./StrengthGoalsForm');
      const page = (await StrengthGoalsPage()) as ReactElement<Parameters<typeof StrengthGoalsForm>[0]>;
      return { html: renderToStaticMarkup(<RealForm {...page.props} />), props: page.props };
    };
    beforeEach(() => {
      // As the API answers: deleted lifts only when asked for.
      mockedFetchCustomLifts.mockImplementation(async (options?: { includeArchived?: boolean }) =>
        options?.includeArchived ? [KEPT, DELETED] : [KEPT],
      );
    });
    afterEach(() => mockedFetchGoals.mockReset().mockResolvedValue([]));

    it("names the deleted lift's goal, not by its id", async () => {
      mockedFetchGoals.mockResolvedValue([
        { lift: DELETED.id, goalType: 'absolute', target: 315, unit: 'lbs', updatedAt: '2026-11-01' },
      ]);
      const { html } = await renderForm();
      expect(html).toContain('Yoke Walk');
      expect(html).not.toContain('>c-2<');
    });

    it('gives the deleted lift no card when it has no goal or training max', async () => {
      mockedFetchGoals.mockResolvedValue([
        { lift: KEPT.id, goalType: 'absolute', target: 405, unit: 'lbs', updatedAt: '2026-11-01' },
      ]);
      const { html, props } = await renderForm();
      expect(html).toContain('Zercher Squat');
      expect(html).not.toContain('Yoke Walk');
      // Marked deleted, as every page marks one, so a picker would leave it out (#1293).
      expect(props.customLifts).toEqual([KEPT, { id: DELETED.id, name: DELETED.name, archived: true }]);
    });
  });
});
