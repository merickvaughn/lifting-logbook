import { fetchAttachableWorkouts } from '@/lib/api';
import { readUserPrograms } from '@/lib/read-user-programs';
import { belongsTo, loadLoggedWorkouts } from './loggedWorkouts';

jest.mock('@/lib/api', () => ({ fetchAttachableWorkouts: jest.fn() }));
jest.mock('@/lib/read-user-programs', () => ({ readUserPrograms: jest.fn() }));

const mockedFetch = fetchAttachableWorkouts as unknown as jest.Mock;
const mockedPrograms = readUserPrograms as unknown as jest.Mock;

const row = (program: string, macrocycleNum: number, workoutNum: number) => ({
  macrocycleId: `${program}-${macrocycleNum}`,
  program,
  macrocycleNum,
  workoutNum,
  date: '2026-12-14',
  sets: 3,
});

// spec: rule-316
describe('which macrocycle a logged workout belongs to (#2790)', () => {
  it('says a non-cycle workout is in no macrocycle', () => {
    expect(belongsTo(row('non-cycle', 1, 4), '5-3-1', new Map())).toBe('a non-cycle workout, in no macrocycle');
  });

  it('names this program’s macrocycle by number', () => {
    expect(belongsTo(row('5-3-1', 2, 7), '5-3-1', new Map())).toBe('workout 7 of macrocycle 2');
  });

  it('names another program’s macrocycle with the program’s name, or its id without one', () => {
    expect(belongsTo(row('gzclp', 1, 3), '5-3-1', new Map([['gzclp', 'GZCLP']]))).toBe('workout 3 of GZCLP macrocycle 1');
    expect(belongsTo(row('gzclp', 1, 3), '5-3-1', new Map())).toBe('workout 3 of gzclp macrocycle 1');
  });
});

describe('loadLoggedWorkouts (#2790)', () => {
  beforeEach(() => jest.clearAllMocks());

  it('labels each workout, reading program names only when another program’s is among them', async () => {
    mockedFetch.mockResolvedValue([row('non-cycle', 1, 4), row('5-3-1', 2, 7)]);
    expect(await loadLoggedWorkouts('5-3-1', 3, 'Test')).toEqual([
      { macrocycleId: 'non-cycle-1', workoutNum: 4, date: '2026-12-14', sets: 3, belongsTo: 'a non-cycle workout, in no macrocycle' },
      { macrocycleId: '5-3-1-2', workoutNum: 7, date: '2026-12-14', sets: 3, belongsTo: 'workout 7 of macrocycle 2' },
    ]);
    expect(mockedFetch).toHaveBeenCalledWith('5-3-1', 3);
    expect(mockedPrograms).not.toHaveBeenCalled();

    mockedFetch.mockResolvedValue([row('gzclp', 1, 3)]);
    mockedPrograms.mockResolvedValue({ activeProgram: '5-3-1', programs: [{ id: 'gzclp', name: 'GZCLP' }], failed: false });
    expect((await loadLoggedWorkouts('5-3-1', 3, 'Test'))[0]?.belongsTo).toBe('workout 3 of GZCLP macrocycle 1');
  });

  it('offers none when the read fails, and logs it', async () => {
    const error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    mockedFetch.mockRejectedValue(new Error('boom'));
    expect(await loadLoggedWorkouts('5-3-1', 3, 'Test')).toEqual([]);
    expect(error).toHaveBeenCalledWith('[Test] attachable workouts fetch failed, offering none', expect.any(Error));
    error.mockRestore();
  });
});
