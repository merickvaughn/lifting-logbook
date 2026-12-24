import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  fetchCustomPrograms: jest.fn(),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn(),
  getUserSettings: jest.fn(),
}));

jest.mock('@/lib/preferences', () => ({
  getPreferredUnit: jest.fn().mockResolvedValue('kg'),
}));

jest.mock('next/navigation', () => ({
  redirect: jest.fn((url: string) => {
    throw new Error(`REDIRECT:${url}`);
  }),
}));

// The page's job is choosing where the lifter goes and what the start form is given.
jest.mock('./StartNextMacrocycle', () => ({
  __esModule: true,
  default: () => null,
}));

import { fetchCustomPrograms, fetchMacrocycleDashboard, fetchTrainingMaxes } from '@/lib/api';
import { getActiveProgram, getUserSettings } from '@/lib/active-program';
import { PROGRAMS } from '@lifting-logbook/view-models';
import { pageTitle } from '@/lib/page-title';
import MacrocyclePage, { generateMetadata } from './page';
import StartNextMacrocycle from './StartNextMacrocycle';

const mockDashboard = fetchMacrocycleDashboard as unknown as jest.Mock;
const mockMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockCustomPrograms = fetchCustomPrograms as unknown as jest.Mock;
const mockActiveProgram = getActiveProgram as unknown as jest.Mock;
const mockSettings = getUserSettings as unknown as jest.Mock;

const CUSTOM_ID = '0b6f2c1e-6a3d-4b1e-9f1a-2c3d4e5f6a7b';
const SCHEDULE = { type: 'fixed', days: [0, 2, 4] };
const MAXES = [
  { lift: 'Squat', weight: 300, unit: 'lbs', dateUpdated: '2026-11-01' },
  { lift: 'Bench Press', weight: 200, unit: 'lbs', dateUpdated: '2026-11-01' },
];

describe('MacrocyclePage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveProgram.mockResolvedValue('rpt');
    mockSettings.mockResolvedValue({ activeProgram: 'rpt', workoutSchedule: SCHEDULE });
    mockCustomPrograms.mockResolvedValue([]);
  });

  it('forwards to the current macrocycle', async () => {
    mockDashboard.mockResolvedValue({ macrocycleNum: 4, program: 'rpt' });

    await expect(MacrocyclePage()).rejects.toThrow('REDIRECT:/macrocycle/4');
    expect(mockMaxes).not.toHaveBeenCalled();
  });

  // Next announces the title during the redirect, so it names the destination (#2868).
  it('titles the page for the current macrocycle it forwards to', async () => {
    mockDashboard.mockResolvedValue({ macrocycleNum: 4, program: 'rpt' });

    expect((await generateMetadata()).title).toBe(pageTitle('Macrocycle 4'));
    expect(mockDashboard).toHaveBeenCalledWith('rpt');
  });

  it('titles the page as the start form when there is no current macrocycle', async () => {
    mockDashboard.mockResolvedValue(null);

    expect((await generateMetadata()).title).toBe(pageTitle('Start your next macrocycle'));
  });

  it('sends a lifter with no macrocycle and no training maxes to onboarding', async () => {
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockResolvedValue([]);

    await expect(MacrocyclePage()).rejects.toThrow('REDIRECT:/onboarding');
  });

  // #1550: an import's Replace left training maxes and history but no current macrocycle, and
  // onboarding would have written new maxes over them.
  it('offers to start the next macrocycle when training maxes exist but no macrocycle is current', async () => {
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockResolvedValue(MAXES);

    const element = (await MacrocyclePage()) as ReactElement;

    expect(element.type).toBe(StartNextMacrocycle);
    const rptName = PROGRAMS.find((p) => p.id === 'rpt')?.name;
    expect(element.props).toEqual({
      program: 'rpt',
      programName: rptName,
      maxCount: 2,
      // The shared form's choices start with the active program, and it shows the saved schedule
      // in the lifter's unit (#2317).
      programs: expect.arrayContaining([{ id: 'rpt', name: rptName }]),
      schedule: SCHEDULE,
      unit: 'kg',
    });
    expect((element.props as { programs: { id: string }[] }).programs[0]?.id).toBe('rpt');
    expect(mockMaxes).toHaveBeenCalledWith('rpt');
  });

  it("names a custom program from the lifter's custom programs", async () => {
    mockActiveProgram.mockResolvedValue(CUSTOM_ID);
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockResolvedValue(MAXES);
    mockCustomPrograms.mockResolvedValue([{ id: CUSTOM_ID, name: 'LG_Modified' }]);

    const element = (await MacrocyclePage()) as ReactElement;

    expect(element.props).toEqual(expect.objectContaining({ program: CUSTOM_ID, programName: 'LG_Modified' }));
  });

  it('names an active custom program "Custom program" when the custom programs cannot be read', async () => {
    mockActiveProgram.mockResolvedValue(CUSTOM_ID);
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockResolvedValue(MAXES);
    mockCustomPrograms.mockRejectedValue(new Error('API down'));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const element = (await MacrocyclePage()) as ReactElement;

    expect(element.props).toEqual(expect.objectContaining({ programName: 'Custom program' }));
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  // Each failure below would once have sent the lifter to onboarding, which can write new
  // training maxes over the stored ones.
  it('shows the error page rather than onboarding when the dashboard cannot be read', async () => {
    mockDashboard.mockRejectedValue(new Error('API 500'));

    await expect(MacrocyclePage()).rejects.toThrow('API 500');
  });

  it('shows the error page rather than onboarding when the training maxes cannot be read', async () => {
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockRejectedValue(new Error('API 500'));

    await expect(MacrocyclePage()).rejects.toThrow('API 500');
  });

  // getActiveProgram falls back to a default program on a failed settings read, and the form would
  // then start a macrocycle on a program the lifter isn't on.
  it('shows the error page rather than the start form when the settings cannot be read', async () => {
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockResolvedValue(MAXES);
    mockSettings.mockRejectedValue(new Error('API 500'));

    await expect(MacrocyclePage()).rejects.toThrow('API 500');
  });
});
