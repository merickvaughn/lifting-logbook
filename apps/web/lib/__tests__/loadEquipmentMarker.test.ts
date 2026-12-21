jest.mock('@/lib/api', () => ({
  fetchAllLiftMetadata: jest.fn(),
  fetchCustomLifts: jest.fn(),
  fetchEquipment: jest.fn(),
}));

import { fetchAllLiftMetadata, fetchCustomLifts, fetchEquipment } from '@/lib/api';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import { NO_SAVED_LIST, loadEquipmentMarker, slotEquipment } from '@/lib/loadEquipmentMarker';

const equipment = fetchEquipment as unknown as jest.Mock;
const metadata = fetchAllLiftMetadata as unknown as jest.Mock;
const customLifts = fetchCustomLifts as unknown as jest.Mock;

const load = () => loadEquipmentMarker('WorkoutDetailPage');
const set = { id: 's1', setNum: 1, weight: 100, reps: 5, amrap: false, notes: '' };

describe('loadEquipmentMarker (#2288)', () => {
  let error: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
    equipment.mockResolvedValue({ equipment: ['dumbbells'] });
    metadata.mockResolvedValue([{ lift: 'Squat', substitutions: ['Goblet Squat'] }]);
    customLifts.mockResolvedValue([]);
  });
  afterEach(() => error.mockRestore());

  it('marks a lift the saved list cannot do, with its swap', async () => {
    const marker = await load();
    expect(marker('Squat')).toMatchObject({ needs: 'a barbell and a squat rack', swap: 'Goblet Squat' });
    expect(marker('Goblet Squat')).toBeUndefined();
    expect(error).not.toHaveBeenCalled();
  });

  it('marks nothing, and reads nothing more, with no saved list', async () => {
    equipment.mockResolvedValue({ equipment: null });
    const marker = await load();
    expect(marker('Squat')).toBeUndefined();
    // So the program page can say where to save one (#2534).
    expect(marker).toBe(NO_SAVED_LIST);
    expect(metadata).not.toHaveBeenCalled();
  });

  it('does not say no list is saved when the read fails (#2534)', async () => {
    equipment.mockRejectedValue(new Error('API down'));
    expect(await load()).not.toBe(NO_SAVED_LIST);
  });

  it('marks by a list saved empty', async () => {
    equipment.mockResolvedValue({ equipment: [] });
    metadata.mockResolvedValue([]);
    expect((await load())('Squat')).toMatchObject({ needs: 'a barbell and a squat rack' });
  });

  it.each([
    ['equipment', equipment],
    ['lift metadata', metadata],
    ['custom lifts', customLifts],
  ])('marks nothing, and logs it, when the %s read fails', async (_name, read) => {
    read.mockRejectedValue(new Error('API down'));
    expect((await load())('Squat')).toBeUndefined();
    expect(error).toHaveBeenCalledWith('[WorkoutDetailPage] equipment read failed, marking no lifts', expect.any(Error));
  });

  it('marks nothing when a read is slow', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      equipment.mockReturnValue(new Promise(() => undefined));
      const loading = load();
      await jest.advanceTimersByTimeAsync(EQUIPMENT_TIMEOUT_MS);
      expect((await loading)('Squat')).toBeUndefined();
      expect(warn).toHaveBeenCalledWith('[WorkoutDetailPage] equipment read slow, marking no lifts');
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });
});

describe('slotEquipment (#2288)', () => {
  it("marks a swapped slot by the program's lift, and one changed by hand by its own", async () => {
    equipment.mockResolvedValue({ equipment: ['dumbbells'] });
    metadata.mockResolvedValue([{ lift: 'Squat', substitutions: ['Goblet Squat'] }]);
    customLifts.mockResolvedValue([]);
    const marker = await load();
    const rows = slotEquipment(
      [
        { lift: 'Goblet Squat', replaces: 'Squat', standingSwap: 'applied', sets: [], planned: true },
        { lift: 'Deadlift', standingSwap: 'open', sets: [], planned: true },
        { lift: 'Squat', replaces: 'Reverse Lunge', sets: [], planned: true },
        { lift: 'Goblet Squat', replaces: 'Bench Press', sets: [], planned: true },
        { lift: 'Deadlift', sets: [set], planned: false },
      ],
      marker,
      true,
    );
    expect(rows[0]).toMatchObject({ replaces: 'Squat', mark: { lift: 'Squat', swap: 'Goblet Squat' } });
    expect(rows[0]?.byHand).toBeUndefined();
    expect(rows[1]).toMatchObject({ mark: { lift: 'Deadlift' } });
    expect(rows[2]).toMatchObject({ byHand: true, mark: { lift: 'Squat' } });
    expect(rows[3]).toEqual({ replaces: 'Bench Press' });
    expect(rows[4]).toEqual({});
  });

  it('marks nothing on a workout that is done or skipped', async () => {
    const marker = await load();
    expect(slotEquipment([{ lift: 'Squat', sets: [], planned: true }], marker, false)).toEqual([{}]);
  });
});
