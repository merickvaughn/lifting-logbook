import type { CustomProgramSummaryResponse } from '@lifting-logbook/types';
import { PROGRAMS } from '@lifting-logbook/view-models';
import { programChoices, withCustomPrograms } from './programChoices';

const AVAILABLE = PROGRAMS.filter((p) => p.available);
const CUSTOM_ID = '0b9f6a4e-3c1d-4f7a-9e2b-1a2b3c4d5e6f';
const CUSTOM = [{ id: CUSTOM_ID, name: 'My Block' }] as CustomProgramSummaryResponse[];

/** The programs the next-macrocycle form offers (#2317). */
describe('programChoices', () => {
  const active = AVAILABLE[0];
  if (!active) throw new Error('the catalog has no available program');

  it('offers the active program first, then the custom ones, then each available catalog program once', () => {
    const choices = programChoices(CUSTOM, active.id);

    expect(choices.slice(0, 2)).toEqual([
      { id: active.id, name: active.name },
      { id: CUSTOM_ID, name: 'My Block' },
    ]);
    for (const p of AVAILABLE) {
      expect(choices.filter((c) => c.id === p.id)).toHaveLength(1);
    }
    expect(choices.some((c) => PROGRAMS.some((p) => p.id === c.id && !p.available))).toBe(false);
  });

  it('offers the catalog programs alone before the custom ones are read', () => {
    expect(programChoices([], active.id).map((c) => c.id).sort()).toEqual(AVAILABLE.map((p) => p.id).sort());
  });

  it('leaves out an active custom program it has no name for', () => {
    expect(programChoices([], CUSTOM_ID).some((c) => c.id === CUSTOM_ID)).toBe(false);
    expect(programChoices(CUSTOM, CUSTOM_ID)[0]).toEqual({ id: CUSTOM_ID, name: 'My Block' });
  });

  it.each([active.id, CUSTOM_ID])('lists custom programs read later where it would have put them (%s active)', (id) => {
    expect(withCustomPrograms(programChoices([], id), CUSTOM, id)).toEqual(programChoices(CUSTOM, id));
    // Read again, they aren't listed twice.
    expect(withCustomPrograms(programChoices(CUSTOM, id), CUSTOM, id).filter((c) => c.id === CUSTOM_ID)).toHaveLength(1);
  });
});
