import {
  PRESET_BASE_SPECS,
  PROG_SPEC_WARMUP_PCTS,
  WARMUP_BASE_REPS,
  formatWarmUp,
  formatWarmUpBasis,
  parseLiftingProgramSpec,
  parseWarmUp,
  parseWarmUpBasis,
  readWarmUp,
  validateProgramSpecImport,
  warmUpLabel,
  warmUpSets,
  type WarmUpSet,
} from '@src/core';
import { loadCsvFixture } from '../../../testUtils';

/** How every warm-up planned before #2697: each number above 0 a fraction, at reps 5, 4, 3, .... */
function legacySets(text: string): WarmUpSet[] {
  return PROG_SPEC_WARMUP_PCTS(text)
    .filter((p) => !isNaN(p) && p > 0)
    .map((pct, i) => ({ pct, reps: Math.max(1, WARMUP_BASE_REPS - i) }));
}

const sets = (text: string) => {
  const read = parseWarmUp(text);
  if (!('warmUp' in read)) throw new Error(read.problem);
  return warmUpSets(read.warmUp);
};

// A warm-up's text as a spec file, the editor and the database write it (#2697).
describe('parseWarmUp', () => {
  it('reads blank and None as no warm-up', () => {
    expect(parseWarmUp('')).toEqual({ warmUp: { kind: 'none' } });
    expect(parseWarmUp('  none ')).toEqual({ warmUp: { kind: 'none' } });
  });

  it('reads a ramp name in any case', () => {
    expect(parseWarmUp('Medium')).toEqual({ warmUp: { kind: 'ramp', name: 'medium' } });
    expect(parseWarmUp('HEAVY')).toEqual({ warmUp: { kind: 'ramp', name: 'heavy' } });
    expect(sets('light')).toEqual([{ pct: 0.5, reps: 5 }, { pct: 0.7, reps: 3 }]);
  });

  it('reads sets as a percentage, x and the reps, with % and × allowed', () => {
    expect(sets('40x5, 50x4, 60x3')).toEqual([{ pct: 0.4, reps: 5 }, { pct: 0.5, reps: 4 }, { pct: 0.6, reps: 3 }]);
    expect(sets('40%×5,50% X 4')).toEqual([{ pct: 0.4, reps: 5 }, { pct: 0.5, reps: 4 }]);
  });

  it('reads bare percentages at reps 5, 4, 3, as every warm-up used to get', () => {
    expect(sets('40,50,60')).toEqual([{ pct: 0.4, reps: 5 }, { pct: 0.5, reps: 4 }, { pct: 0.6, reps: 3 }]);
  });

  it('reads the fractions stored before #2697 as fractions at reps 5, 4, 3', () => {
    expect(sets('.4,.6,.8')).toEqual([{ pct: 0.4, reps: 5 }, { pct: 0.6, reps: 4 }, { pct: 0.8, reps: 3 }]);
    expect(sets('0.4,0.5,0.6')).toEqual(legacySets('0.4,0.5,0.6'));
  });

  // The reading before #2697 skipped an empty part, so a stored `0.4,0.5,` must still save.
  it('skips empty parts, as a trailing comma leaves', () => {
    expect(sets('0.4,0.5,')).toEqual(legacySets('0.4,0.5,'));
    expect(sets('40,,60')).toEqual([{ pct: 0.4, reps: 5 }, { pct: 0.6, reps: 4 }]);
    expect(parseWarmUp(' , ,')).toEqual({ warmUp: { kind: 'none' } });
  });

  it('refuses text that is not a warm-up, with a message naming the column', () => {
    for (const text of ['abc', '40x', 'x5', '40/50/60', '40-5']) {
      const read = parseWarmUp(text);
      expect(read).toEqual({ problem: expect.stringContaining('Warm-Up %') });
    }
  });

  it('refuses a set above 100%, reps outside 1 to 20, and more than 8 sets', () => {
    expect(parseWarmUp('110x5')).toEqual({ problem: expect.stringContaining('100%') });
    expect(parseWarmUp('40x0')).toEqual({ problem: expect.stringContaining('1 to 20 reps') });
    expect(parseWarmUp('40x21')).toEqual({ problem: expect.stringContaining('1 to 20 reps') });
    expect(parseWarmUp('10,20,30,40,50,60,70,80,90')).toEqual({ problem: expect.stringContaining('at most 8 sets') });
  });
});

describe('formatWarmUp', () => {
  it('writes none blank, a ramp by its label, and sets as 40x5', () => {
    expect(formatWarmUp({ kind: 'none' })).toBe('');
    expect(formatWarmUp({ kind: 'ramp', name: 'medium' })).toBe('Medium');
    expect(formatWarmUp(readWarmUp('0.4,0.5,0.6'))).toBe('40x5, 50x4, 60x3');
  });

  it('reads back what it writes, fraction for fraction', () => {
    for (const text of ['0.4706,0.5556,0.6667', '.333,.5', '40x5, 55x3, 70x2, 85x1', 'Heavy', '']) {
      const once = readWarmUp(text);
      expect(readWarmUp(formatWarmUp(once))).toEqual(once);
    }
  });

  it('names a warm-up for a person', () => {
    expect(warmUpLabel(readWarmUp(''))).toBe('None');
    expect(warmUpLabel(readWarmUp('light'))).toBe('Light');
    expect(warmUpLabel(readWarmUp('40x5'))).toBe('Custom');
  });
});

describe('readWarmUp: no stored program changes its plan', () => {
  it('plans text parseWarmUp refuses as it always did', () => {
    expect(warmUpSets(readWarmUp('0.4,abc,0.6'))).toEqual(legacySets('0.4,abc,0.6'));
    expect(warmUpSets(readWarmUp('garbage'))).toEqual([]);
    // A stored fraction above 1 was a share above the top set; it is refused as new text rather
    // than read as a percentage, so stored text keeps its plan.
    expect(parseWarmUp('0.5,0.8,1.05')).toEqual({ problem: expect.stringContaining('1.05') });
    expect(warmUpSets(readWarmUp('0.5,0.8,1.05'))).toEqual(legacySets('0.5,0.8,1.05'));
  });

  // Every built-in program except 5/3/1 Boring But Big, whose warm-ups #2697 rewrote (next test).
  it.each(Object.entries(PRESET_BASE_SPECS).filter(([id]) => id !== '531-bbb'))(
    'plans the %s preset as before',
    (_id, rows) => {
      for (const row of rows) expect(warmUpSets(readWarmUp(row.warmUpPct))).toEqual(legacySets(row.warmUpPct));
    },
  );

  it('plans the rewritten 5/3/1 preset at the same weights and reps as its old fractions', () => {
    const rows = PRESET_BASE_SPECS['531-bbb'] ?? [];
    expect(rows.length).toBeGreaterThan(0);
    const max = 300;
    for (const row of rows) {
      // Before #2697 the main rows stored 40/50/60% of the max as shares of the row's load.
      const top = row.loadPct ?? 1;
      const oldText = row.warmUpPct === '' ? '' : [0.4, 0.5, 0.6].map((p) => Number((p / top).toFixed(4))).join(',');
      const before = legacySets(oldText).map((s) => ({ weight: Math.round(max * top * s.pct), reps: s.reps }));
      expect(row.warmUpBasis).toBe('training_max');
      const after = warmUpSets(readWarmUp(row.warmUpPct)).map((s) => ({ weight: Math.round(max * s.pct), reps: s.reps }));
      expect(after).toEqual(before);
    }
  });

  it.each(['rpt_program_spec.csv', 'rpt_program_spec_deload_week.csv', 'rpt_program_spec_test_week.csv'])(
    'plans %s as before once parsed',
    (file) => {
      const data = loadCsvFixture(file);
      const column = (data[0] as string[]).indexOf('Warm-Up %');
      const parsed = parseLiftingProgramSpec(data);
      // The parser sorts its rows, so compare each raw cell's plan as a multiset.
      const before = data.slice(1).map((r) => JSON.stringify(legacySets(String(r[column] ?? '')))).sort();
      const after = parsed.map((r) => JSON.stringify(warmUpSets(readWarmUp(r.warmUpPct)))).sort();
      expect(after).toEqual(before);
    },
  );
});

describe('the Warm-Up Of column', () => {
  it('reads top set, training max, TM and blank; nothing else', () => {
    expect(parseWarmUpBasis('Top Set')).toBe('top_set');
    expect(parseWarmUpBasis('')).toBe('top_set');
    expect(parseWarmUpBasis('training_max')).toBe('training_max');
    expect(parseWarmUpBasis('TM')).toBe('training_max');
    expect(parseWarmUpBasis('1RM')).toBeNull();
    expect(formatWarmUpBasis(undefined)).toBe('top set');
    expect(formatWarmUpBasis('training_max')).toBe('training max');
  });

  const header = ['Week', 'Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps', 'AMRAP?', 'Warm-Up %', 'WT Decrement %', 'Activation', 'Warm-Up Of'];
  const row = (lift: string, warmUp: string, of: string) => ['1', '0', lift, '5', String(lift.length), '3', '5', 'FALSE', warmUp, '0', '', of];

  it('imports a readable warm-up and a basis, written as the database stores them', () => {
    const parsed = parseLiftingProgramSpec([header, row('Squat', '40%×5, 60%x3', 'training max')]);
    expect(validateProgramSpecImport(parsed).errors).toEqual([]);
    expect(parsed[0]).toMatchObject({ warmUpPct: '40x5, 60x3', warmUpBasis: 'training_max' });
  });

  it('refuses a warm-up that is not one, naming the row and the field', () => {
    const { errors } = validateProgramSpecImport(parseLiftingProgramSpec([header, row('Squat', 'abc', '')]));
    expect(errors).toEqual([expect.objectContaining({ row: 1, field: 'warmUpPct', code: 'warm-up-invalid' })]);
  });

  it('refuses a basis that is not one', () => {
    const { errors } = validateProgramSpecImport(parseLiftingProgramSpec([header, row('Squat', '', 'max')]));
    expect(errors).toEqual([expect.objectContaining({ row: 1, field: 'warmUpBasis', code: 'warm-up-of-invalid' })]);
  });

  it('refuses rows that disagree on the basis', () => {
    const { errors } = validateProgramSpecImport(
      parseLiftingProgramSpec([header, row('Squat', '', 'top set'), row('Bench', '', 'training max')]),
    );
    expect(errors).toEqual([expect.objectContaining({ field: 'warmUpBasis', code: 'warm-up-of-mismatch' })]);
  });

  it('leaves the basis out for a file without the column, so an import keeps the stored one', () => {
    const parsed = parseLiftingProgramSpec([header.slice(0, -1), row('Squat', 'Medium', '').slice(0, -1)]);
    expect(parsed.map((r) => 'warmUpBasis' in r)).toEqual([false]);
    expect(parsed.map((r) => r.warmUpPct)).toEqual(['Medium']);
  });
});
