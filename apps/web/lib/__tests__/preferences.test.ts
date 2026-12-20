jest.mock('@/lib/active-program', () => ({
  getUserSettings: jest.fn(),
}));

import { getUserSettings } from '@/lib/active-program';
import { getMidThighDistanceCm, getPhaseSuggestionDays, getPreferredLengthUnit, getPreferredUnit } from '@/lib/preferences';

const mockedSettings = getUserSettings as unknown as jest.Mock;

beforeEach(() => {
  jest.clearAllMocks();
});

describe('getPreferredUnit', () => {
  it('returns the unit the user set', async () => {
    mockedSettings.mockResolvedValue({ unit: 'kg' });
    await expect(getPreferredUnit()).resolves.toBe('kg');
  });

  it('falls back to lbs when no unit is set', async () => {
    mockedSettings.mockResolvedValue({ unit: null });
    await expect(getPreferredUnit()).resolves.toBe('lbs');
  });

  it('falls back to lbs, without throwing, when the settings fetch fails', async () => {
    // The paired test the `.catch(() => null)` needs: a display preference must
    // never take a page down, and the data-level assertion (lbs, not undefined
    // or a rejection) is what a page that stopped reading settings would fail.
    mockedSettings.mockRejectedValue(new Error('API down'));
    await expect(getPreferredUnit()).resolves.toBe('lbs');
  });
});

describe('getPreferredLengthUnit', () => {
  it('returns the length unit the settings give', async () => {
    mockedSettings.mockResolvedValue({ unit: 'lbs', lengthUnit: 'cm' });
    await expect(getPreferredLengthUnit()).resolves.toBe('cm');
  });

  it('falls back to inches, without throwing, when the settings fetch fails', async () => {
    mockedSettings.mockRejectedValue(new Error('API down'));
    await expect(getPreferredLengthUnit()).resolves.toBe('in');
  });
});

describe('getMidThighDistanceCm (#2272)', () => {
  it('returns the distance the settings give', async () => {
    mockedSettings.mockResolvedValue({ unit: 'lbs', lengthUnit: 'in', midThighDistanceCm: 18 });
    await expect(getMidThighDistanceCm()).resolves.toBe(18);
  });

  it('falls back to 6 in, without throwing, when the settings fetch fails', async () => {
    mockedSettings.mockRejectedValue(new Error('API down'));
    await expect(getMidThighDistanceCm()).resolves.toBe(15.24);
  });
});

describe('getPhaseSuggestionDays (#2478)', () => {
  it('returns the days the settings give, including 0', async () => {
    mockedSettings.mockResolvedValue({ phaseSuggestionDays: 30 });
    await expect(getPhaseSuggestionDays()).resolves.toBe(30);
    mockedSettings.mockResolvedValue({ phaseSuggestionDays: 0 });
    await expect(getPhaseSuggestionDays()).resolves.toBe(0);
  });

  it('falls back to 14, without throwing, when the settings fetch fails', async () => {
    mockedSettings.mockRejectedValue(new Error('API down'));
    await expect(getPhaseSuggestionDays()).resolves.toBe(14);
  });
});
