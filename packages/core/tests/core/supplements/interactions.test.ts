import { INTERACTION_RULES, medicationInteractions } from '@src/core';
import type { Medication, MedicationClass, SupplementItem } from '@lifting-logbook/types';
import { MEDICATION_INTERACTION_SOURCES } from '@lifting-logbook/types/values';
import { LIFT, ing, item } from './supplementFixtures';

const med = (drugClass: MedicationClass, id = 'm1'): Medication => ({ id, name: `Example ${drugClass}`, drugClass });
const stackWith = (key: string): SupplementItem[] => [item('s', { ingredients: [ing(key, 200)] })];
const run = (stack: SupplementItem[], meds: Medication[]) => medicationInteractions(stack, LIFT, meds);

describe('interaction rules', () => {
  it('cite a known source, and each rule has a test below', () => {
    for (const rule of INTERACTION_RULES) expect(MEDICATION_INTERACTION_SOURCES).toContain(rule.source);
    expect(INTERACTION_RULES.map((r) => r.id)).toEqual([
      'quinolone-magnesium',
      'quinolone-calcium',
      'anticoagulant-fish-oil',
      'anticoagulant-curcumin',
    ]);
  });

  it('quinolone-magnesium: NIH ODS magnesium, 2 h before or 4–6 h after', () => {
    const [flag] = run(stackWith('magnesium'), [med('quinolone-antibiotic')]);
    expect(flag).toMatchObject({ rule: 'quinolone-magnesium', itemIds: ['s'], source: 'ods-magnesium' });
    expect(flag?.advice).toMatch(/2 hours before or 4–6 hours after/);
  });

  it('quinolone-calcium: NIH ODS calcium, 2 h before or 4–6 h after', () => {
    const [flag] = run(stackWith('calcium'), [med('quinolone-antibiotic')]);
    expect(flag).toMatchObject({ rule: 'quinolone-calcium', itemIds: ['s'], source: 'ods-calcium' });
    expect(flag?.advice).toMatch(/2 hours before or 4–6 hours after/);
  });

  it('anticoagulant-fish-oil: NIH ODS omega-3', () => {
    expect(run(stackWith('epa+dha'), [med('anticoagulant')])).toEqual([
      expect.objectContaining({ rule: 'anticoagulant-fish-oil', source: 'ods-omega3', medicationId: 'm1' }),
    ]);
  });

  it('anticoagulant-curcumin: NCCIH turmeric', () => {
    expect(run(stackWith('curcumin'), [med('anticoagulant')])).toEqual([
      expect.objectContaining({ rule: 'anticoagulant-curcumin', source: 'nccih-turmeric' }),
    ]);
  });

  it('flags nothing without a matching class, a matching ingredient, or a counted item', () => {
    expect(run(stackWith('magnesium'), [med('anticoagulant')])).toEqual([]);
    expect(run(stackWith('magnesium'), [med('other')])).toEqual([]);
    expect(run(stackWith('caffeine'), [med('quinolone-antibiotic')])).toEqual([]);
    expect(run(stackWith('magnesium'), [])).toEqual([]);
    expect(run([item('s', { ingredients: [ing('magnesium', 200)], unverified: true })], [med('quinolone-antibiotic')])).toEqual([]);
  });

  it('flags once per medication', () => {
    const flags = run(stackWith('calcium'), [med('quinolone-antibiotic', 'a'), med('quinolone-antibiotic', 'b')]);
    expect(flags.map((f) => f.medicationId)).toEqual(['a', 'b']);
  });
});
