import { buildImportSlotMap, IMPORT_LIFT_ALIASES, type CustomLift } from '@lifting-logbook/core';
import { liftAliasesToSave } from './lift-alias.util';

// Remember must work for any lift Review can map a row to, or the tick silently saves nothing
// (#1590 re-review: `Back Squat`, `Face Pull`, `Cable Curl` and `Lateral Raise` saved none).
describe('liftAliasesToSave', () => {
  const SPELLING = 'Zz Sheet Spelling';

  it.each(IMPORT_LIFT_ALIASES)('saves one alias for %j that stores what the lift itself stores', (lift) => {
    const aliases = liftAliasesToSave({ [SPELLING]: lift }, []);
    expect(aliases).toHaveLength(1);
    expect(buildImportSlotMap([], aliases)[SPELLING]).toBe(buildImportSlotMap([])[lift]);
  });

  it('saves a custom lift chosen by name as its id', () => {
    const custom: CustomLift = {
      id: 'custom-belt-squat',
      name: 'Belt Squat',
      classification: 'accessory',
      movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
      userId: 'user-1',
      isCustom: true,
      createdAt: new Date('2026-01-01'),
    };
    const aliases = liftAliasesToSave({ [SPELLING]: 'Belt Squat' }, [custom]);
    expect(aliases).toEqual([{ name: SPELLING, liftId: 'custom-belt-squat' }]);
    expect(buildImportSlotMap([custom], aliases)[SPELLING]).toBe('custom-belt-squat');
  });
});
