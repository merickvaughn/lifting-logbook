import { COMPLEX_CATALOG } from '@lifting-logbook/core';
import { BarbellComplex } from '@lifting-logbook/types';
import { firstByName, isBuiltIn, withBuiltInComplexes } from './barbell-complex.util';

const BEAR: BarbellComplex = {
  id: 'c-bear',
  userId: 'u1',
  name: 'Bear',
  components: [{ lift: 'Deadlift', reps: 5 }],
  interval: null,
  trainingMax: null,
  createdAt: new Date('2026-11-27T00:00:00.000Z'),
};

describe('withBuiltInComplexes (#1818, #2095)', () => {
  it("lists the account's complexes, then each built-in one marked as built in", () => {
    const listed = withBuiltInComplexes([BEAR]);
    expect(listed[0]).toBe(BEAR);
    expect(listed.slice(1).map((c) => c.id)).toEqual(COMPLEX_CATALOG.map((c) => c.id));
    expect(listed.map(isBuiltIn)).toEqual([false, ...COMPLEX_CATALOG.map(() => true)]);
  });

  it('gives a built-in no owner, timing, max or creation time', () => {
    const builtIn = withBuiltInComplexes([]).find(isBuiltIn);
    expect(builtIn).toEqual({ ...COMPLEX_CATALOG[0], builtIn: true });
    expect(builtIn).not.toHaveProperty('userId');
    expect(builtIn).not.toHaveProperty('createdAt');
    expect(builtIn).not.toHaveProperty('trainingMax');
    expect(builtIn).not.toHaveProperty('interval');
  });

  it("finds the account's complex first by name, before a built-in of the same name", () => {
    const own = { ...BEAR, name: 'Javorek Complex 1' };
    const { exact, lower } = firstByName(withBuiltInComplexes([own]));
    expect(exact.get('Javorek Complex 1')).toBe(own);
    expect(lower.get('javorek complex 2')).toMatchObject({ id: 'javorek-2', builtIn: true });
  });
});
