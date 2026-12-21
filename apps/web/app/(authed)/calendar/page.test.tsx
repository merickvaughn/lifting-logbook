import { renderToStaticMarkup } from 'react-dom/server';
import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchBodyWeights: jest.fn(),
  fetchMacrocycleDashboard: jest.fn(),
  fetchPhaseStretches: jest.fn(),
  fetchProgramSpec: jest.fn(),
  fetchEquipment: jest.fn(),
}));
jest.mock('@/lib/active-program', () => ({ getActiveProgram: jest.fn() }));
jest.mock('@/lib/preferences', () => ({ getPreferredUnit: jest.fn() }));
jest.mock('@/lib/userToday', () => ({ getUserToday: jest.fn() }));

// Stub the client component and echo its props, so the test sees exactly what the page
// passes down (the ImportPage test's pattern).
jest.mock('./FocusCalendar', () => ({
  __esModule: true,
  default: ({
    phases,
    unit,
    bodyWeights,
    bodyWeightsFailed,
    phaseStretches,
    owned,
  }: {
    phases: unknown[];
    unit: unknown;
    bodyWeights: unknown[];
    bodyWeightsFailed: boolean;
    phaseStretches: unknown[] | null;
    owned?: string[];
  }) => (
    <div
      data-phases={JSON.stringify(phases)}
      data-unit={JSON.stringify(unit)}
      data-body-weights={JSON.stringify(bodyWeights)}
      data-body-weights-failed={JSON.stringify(bodyWeightsFailed)}
      data-phase-stretches={JSON.stringify(phaseStretches)}
      data-owned={owned === undefined ? 'null' : JSON.stringify(owned)}
    >
      focus-calendar
    </div>
  ),
}));

import { fetchBodyWeights, fetchEquipment, fetchMacrocycleDashboard, fetchPhaseStretches, fetchProgramSpec } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import { getUserToday } from '@/lib/userToday';
import CalendarPage from './page';

const mockDashboard = fetchMacrocycleDashboard as unknown as jest.Mock;
const mockSpec = fetchProgramSpec as unknown as jest.Mock;
const mockProgram = getActiveProgram as unknown as jest.Mock;
const mockUnit = getPreferredUnit as unknown as jest.Mock;
const mockBodyWeights = fetchBodyWeights as unknown as jest.Mock;
const mockToday = getUserToday as unknown as jest.Mock;
const mockStretches = fetchPhaseStretches as unknown as jest.Mock;
const mockEquipment = fetchEquipment as unknown as jest.Mock;

// One workout a week, as the Playwright mock's 5-3-1 spec gives.
const SPEC = [
  { week: 1, lift: 'squat', order: 1, offset: 0, increment: 5, sets: 3, reps: 5, amrap: true, warmUpPct: '0.4', wtDecrementPct: 0, activation: 'none' },
];

async function renderedProps(): Promise<{
  phases: { name: string; start: string; end: string; weeks: number }[];
  unit: string;
  bodyWeights: unknown[];
  bodyWeightsFailed: boolean;
  phaseStretches: unknown[] | null;
  owned: string[] | null;
}> {
  const html = renderToStaticMarkup((await CalendarPage()) as ReactElement);
  const attr = (name: string) => {
    const match = new RegExp(`${name}="([^"]*)"`).exec(html);
    return JSON.parse((match?.[1] ?? 'null').replace(/&quot;/g, '"'));
  };
  return {
    phases: attr('data-phases'),
    unit: attr('data-unit'),
    bodyWeights: attr('data-body-weights'),
    bodyWeightsFailed: attr('data-body-weights-failed'),
    phaseStretches: attr('data-phase-stretches'),
    owned: attr('data-owned'),
  };
}

describe('CalendarPage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockProgram.mockResolvedValue('5-3-1');
    mockSpec.mockResolvedValue(SPEC);
    mockUnit.mockResolvedValue('kg');
    mockBodyWeights.mockResolvedValue([]);
    mockToday.mockResolvedValue('2026-11-15');
    mockStretches.mockResolvedValue([]);
    mockEquipment.mockResolvedValue({ equipment: null });
  });

  it('passes no phases when there is no current macrocycle', async () => {
    mockDashboard.mockResolvedValue(null);
    expect(await renderedProps()).toEqual({
      phases: [],
      unit: 'kg',
      bodyWeights: [],
      bodyWeightsFailed: false,
      phaseStretches: [],
      owned: null,
    });
  });

  // #2552: the page doesn't wait on the equipment; the renewal prompt reads it in the browser.
  it('renders without reading the equipment, even when that read would never settle', async () => {
    mockDashboard.mockResolvedValue(null);
    mockEquipment.mockReturnValue(new Promise(() => {}));
    expect(await renderedProps()).toMatchObject({ unit: 'kg', owned: null });
    expect(mockEquipment).not.toHaveBeenCalled();
  });

  describe('diet and training phases (#1564)', () => {
    beforeEach(() => mockDashboard.mockResolvedValue(null));

    it('passes the lifter’s stretches down', async () => {
      const stretches = [{ id: 'c', setting: 'diet', phase: 'cut', startDate: '2026-11-01', endDate: null, createdAt: '' }];
      mockStretches.mockResolvedValueOnce(stretches);
      expect(await renderedProps()).toMatchObject({ phaseStretches: stretches });
    });

    it('passes null when the read fails, and still renders the rest', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockStretches.mockRejectedValueOnce(new Error('down'));
      expect(await renderedProps()).toMatchObject({ phases: [], bodyWeightsFailed: false, phaseStretches: null });
      expect(error).toHaveBeenCalledWith(
        '[CalendarPage] phase stretches read failed, the calendar shows no phases',
        expect.any(Error),
      );
      error.mockRestore();
    });
  });

  it('dates each mesocycle from its workouts, following a rescheduled one', async () => {
    mockDashboard.mockResolvedValue({
      program: '5-3-1',
      macrocycleNum: 1,
      macrocycleStartDate: '2025-01-06',
      weeks: [],
      dateOverrides: { 3: '2025-01-23' },
      skippedWorkoutNums: [],
      completedWorkoutNums: [],
    });
    const { phases } = await renderedProps();
    // 5-3-1: twelve weeks in four three-week mesocycles.
    expect(phases.map((p) => p.name)).toEqual(['Mesocycle 1', 'Mesocycle 2', 'Mesocycle 3', 'Mesocycle 4']);
    expect(phases[0]).toEqual({ name: 'Mesocycle 1', type: 'training', start: '2025-01-06', end: '2025-01-23', weeks: 3 });
    expect(phases[3]).toMatchObject({ start: '2025-03-10', end: '2025-03-24' });
  });

  describe('weigh-ins (#1631)', () => {
    beforeEach(() => mockDashboard.mockResolvedValue(null));

    it('passes the lifter’s weigh-ins down', async () => {
      const weighIns = [{ date: '2026-11-30', weight: 180.5, unit: 'lbs' }];
      mockBodyWeights.mockResolvedValueOnce(weighIns);
      expect(await renderedProps()).toMatchObject({ bodyWeights: weighIns, bodyWeightsFailed: false });
    });

    it('reads from where the calendar window starts, not every weigh-in', async () => {
      // Nov 15: the window starts on the first of the month before.
      await renderedProps();
      expect(mockBodyWeights).toHaveBeenCalledWith({ from: '2026-10-01' });
    });

    it('reads a month further back on the first of a month, for a browser a day behind', async () => {
      // On Oct 31 the window starts Sep 1, so a browser still on Oct 31 has its whole window.
      mockToday.mockResolvedValue('2026-11-01');
      await renderedProps();
      expect(mockBodyWeights).toHaveBeenCalledWith({ from: '2026-09-01' });
    });

    it('still renders when the read fails, and says it failed', async () => {
      const error = jest.spyOn(console, 'error').mockImplementation(() => {});
      mockBodyWeights.mockRejectedValueOnce(new Error('down'));
      expect(await renderedProps()).toMatchObject({ phases: [], bodyWeights: [], bodyWeightsFailed: true });
      expect(error).toHaveBeenCalledWith(
        '[CalendarPage] body weight read failed, the calendar shows no line',
        expect.any(Error),
      );
      error.mockRestore();
    });
  });
});
