import type { ReactElement } from 'react';

jest.mock('@/lib/api', () => ({
  fetchMacrocycleDashboard: jest.fn(),
  fetchTrainingMaxes: jest.fn(),
  fetchCustomPrograms: jest.fn(),
}));

jest.mock('@/lib/active-program', () => ({
  getActiveProgram: jest.fn(),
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
import { getActiveProgram } from '@/lib/active-program';
import MacrocyclePage from './page';
import StartNextMacrocycle from './StartNextMacrocycle';

const mockDashboard = fetchMacrocycleDashboard as unknown as jest.Mock;
const mockMaxes = fetchTrainingMaxes as unknown as jest.Mock;
const mockCustomPrograms = fetchCustomPrograms as unknown as jest.Mock;
const mockActiveProgram = getActiveProgram as unknown as jest.Mock;

const CUSTOM_ID = '0b6f2c1e-6a3d-4b1e-9f1a-2c3d4e5f6a7b';
const MAXES = [
  { lift: 'Squat', weight: 300, unit: 'lbs', dateUpdated: '2026-11-01' },
  { lift: 'Bench Press', weight: 200, unit: 'lbs', dateUpdated: '2026-11-01' },
];

describe('MacrocyclePage', () => {
  beforeEach(() => {
    jest.clearAllMocks();
    mockActiveProgram.mockResolvedValue('rpt');
  });

  it('forwards to the current macrocycle', async () => {
    mockDashboard.mockResolvedValue({ macrocycleNum: 4, program: 'rpt' });

    await expect(MacrocyclePage()).rejects.toThrow('REDIRECT:/macrocycle/4');
    expect(mockMaxes).not.toHaveBeenCalled();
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
    expect(element.props).toEqual({ program: 'rpt', programName: 'Reverse Pyramid Training (Lyle/Eric Helms)',maxCount: 2 });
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

  it('names a custom program by its id when the custom programs cannot be read', async () => {
    mockActiveProgram.mockResolvedValue(CUSTOM_ID);
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockResolvedValue(MAXES);
    mockCustomPrograms.mockRejectedValue(new Error('API down'));
    const errSpy = jest.spyOn(console, 'error').mockImplementation(() => {});

    const element = (await MacrocyclePage()) as ReactElement;

    expect(element.props).toEqual(expect.objectContaining({ programName: CUSTOM_ID }));
    expect(errSpy).toHaveBeenCalled();
    errSpy.mockRestore();
  });

  it('shows the error page rather than onboarding when the training maxes cannot be read', async () => {
    mockDashboard.mockResolvedValue(null);
    mockMaxes.mockRejectedValue(new Error('API 500'));

    await expect(MacrocyclePage()).rejects.toThrow('API 500');
  });
});
