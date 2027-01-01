import type React from 'react';
import type { MacrocycleDashboardResponse } from '@lifting-logbook/types';
import { getActiveProgram } from '@/lib/active-program';
import { fetchMacrocycleDashboard } from '@/lib/api';
import UnfinishedWorkoutBanner from './UnfinishedWorkoutBanner';
import UnfinishedWorkoutReminder from './UnfinishedWorkoutReminder';

jest.mock('@/lib/api', () => ({ fetchMacrocycleDashboard: jest.fn() }));
jest.mock('@/lib/active-program', () => ({ getActiveProgram: jest.fn() }));
jest.mock('./UnfinishedWorkoutBanner', () => ({ __esModule: true, default: jest.fn(() => null) }));

const fetchDashboard = jest.mocked(fetchMacrocycleDashboard);

function dashboard(over: Partial<MacrocycleDashboardResponse> = {}): MacrocycleDashboardResponse {
  return {
    program: '5-3-1',
    macrocycleNum: 2,
    macrocycleStartDate: '2026-12-01',
    weeks: [],
    currentWeekType: 'training',
    dateOverrides: {},
    loggedDates: {},
    skippedWorkoutNums: [],
    completedWorkoutNums: [1, 2, 3],
    endedWorkoutNums: [1, 2],
    liftOverrides: {},
    loggedSetCounts: [],
    ...over,
  };
}

beforeEach(() => {
  jest.mocked(getActiveProgram).mockResolvedValue('5-3-1');
  fetchDashboard.mockReset();
});

describe('UnfinishedWorkoutReminder (#3395)', () => {
  it('hands the banner the latest started, unfinished workout of the current macrocycle', async () => {
    fetchDashboard.mockResolvedValue(dashboard({ loggedDates: { 1: '2026-12-01', 3: '2026-12-05' } }));
    const element = (await UnfinishedWorkoutReminder()) as React.ReactElement<{ workout: unknown }>;
    expect(fetchDashboard).toHaveBeenCalledWith('5-3-1');
    expect(element.type).toBe(UnfinishedWorkoutBanner);
    // The day it started tells it apart from a reused macrocycle number's workout 3.
    expect(element.props.workout).toEqual({ program: '5-3-1', macrocycleNum: 2, workoutNum: 3, startedOn: '2026-12-05' });
  });

  it('renders nothing when every started workout is finished', async () => {
    fetchDashboard.mockResolvedValue(dashboard({ endedWorkoutNums: [1, 2, 3] }));
    expect(await UnfinishedWorkoutReminder()).toBeNull();
  });

  it('renders nothing with no current macrocycle', async () => {
    fetchDashboard.mockResolvedValue(null);
    expect(await UnfinishedWorkoutReminder()).toBeNull();
  });

  it('renders nothing, and logs, when the dashboard fails', async () => {
    const errorSpy = jest.spyOn(console, 'error').mockImplementation(() => {});
    fetchDashboard.mockRejectedValue(new Error('down'));
    expect(await UnfinishedWorkoutReminder()).toBeNull();
    expect(errorSpy).toHaveBeenCalledWith('UnfinishedWorkoutReminder: failed to read the dashboard', expect.any(Error));
    errorSpy.mockRestore();
  });
});
