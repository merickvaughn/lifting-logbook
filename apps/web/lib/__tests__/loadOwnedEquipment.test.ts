jest.mock('@/lib/api', () => ({
  fetchEquipment: jest.fn(),
}));

import { fetchEquipment } from '@/lib/api';
import { EQUIPMENT_TIMEOUT_MS } from '@/lib/equipment-timeout';
import { loadOwnedEquipment } from '@/lib/loadOwnedEquipment';

const equipment = fetchEquipment as unknown as jest.Mock;

describe('loadOwnedEquipment (#2289)', () => {
  const owned = () => loadOwnedEquipment('FocusPage');
  let error: jest.SpyInstance;
  beforeEach(() => {
    jest.clearAllMocks();
    error = jest.spyOn(console, 'error').mockImplementation(() => undefined);
  });
  afterEach(() => error.mockRestore());

  it('gives the saved list, a list saved empty included', async () => {
    equipment.mockResolvedValue({ equipment: ['dumbbells'] });
    expect(await owned()).toEqual(['dumbbells']);
    equipment.mockResolvedValue({ equipment: [] });
    expect(await owned()).toEqual([]);
  });

  it('gives none with no saved list', async () => {
    equipment.mockResolvedValue({ equipment: null });
    expect(await owned()).toBeUndefined();
  });

  it('gives none, and logs it, when the read fails', async () => {
    equipment.mockRejectedValue(new Error('API down'));
    expect(await owned()).toBeUndefined();
    expect(error).toHaveBeenCalledWith('[FocusPage] equipment read failed, using every lift', expect.any(Error));
  });

  it('gives none, and warns, when the read is slow', async () => {
    jest.useFakeTimers();
    const warn = jest.spyOn(console, 'warn').mockImplementation(() => undefined);
    try {
      equipment.mockReturnValue(new Promise(() => undefined));
      const loading = owned();
      await jest.advanceTimersByTimeAsync(EQUIPMENT_TIMEOUT_MS);
      expect(await loading).toBeUndefined();
      expect(warn).toHaveBeenCalledWith('[FocusPage] equipment read slow, using every lift');
    } finally {
      warn.mockRestore();
      jest.useRealTimers();
    }
  });
});
