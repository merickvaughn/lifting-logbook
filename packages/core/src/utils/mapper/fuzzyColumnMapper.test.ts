import { LIFT_RECORD_EXPORT_HEADERS } from '../export/serializeExportCsv';
import { fuzzyColumnMapper } from './fuzzyColumnMapper';

describe('fuzzyColumnMapper', () => {
  describe('lift-records', () => {
    it('maps exact canonical headers at full confidence', () => {
      const headers = ['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes'];
      const result = fuzzyColumnMapper(headers, 'lift-records');

      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Program', destinationField: 'program', confidence: 1, required: true,
      }));
      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Date', destinationField: 'date', required: true,
      }));
      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Lift', destinationField: 'lift', required: true,
      }));
      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Notes', destinationField: 'notes', required: false,
      }));
    });

    // The source Sheet still emits "Cycle #"; it is an accepted alternate of
    // "Macrocycle #" (LEGACY_LIFT_RECORD_HEADERS), so both map exactly.
    it.each(['Macrocycle #', 'Cycle #'])('maps %s to macrocycleNum at full confidence', (header) => {
      const result = fuzzyColumnMapper([header], 'lift-records');
      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: header, destinationField: 'macrocycleNum', confidence: 1, required: true,
      }));
    });

    it('fuzzy-matches abbreviated headers', () => {
      const headers = ['Prog', 'Cycle', 'Workout', 'Date', 'Lift', 'Set', 'Wt', 'Reps'];
      const result = fuzzyColumnMapper(headers, 'lift-records');

      const wt = result.find((m) => m.sourceHeader === 'Wt');
      expect(wt?.destinationField).toBe('weight');
      expect(wt?.confidence).toBeGreaterThan(0.3);

      const set = result.find((m) => m.sourceHeader === 'Set');
      expect(set?.destinationField).toBe('setNum');
    });

    it('matches case-insensitively', () => {
      const headers = ['program', 'macrocycle #', 'workout #', 'date', 'lift', 'set #', 'weight', 'reps'];
      const result = fuzzyColumnMapper(headers, 'lift-records');

      const prog = result.find((m) => m.sourceHeader === 'program');
      expect(prog?.destinationField).toBe('program');
      expect(prog?.confidence).toBeGreaterThan(0.8);
    });

    it('marks all 8 lift-record fields as required', () => {
      const headers = ['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps'];
      const result = fuzzyColumnMapper(headers, 'lift-records');

      const requiredFields = result.filter((m) => m.required).map((m) => m.destinationField);
      expect(requiredFields).toEqual(
        expect.arrayContaining(['program', 'macrocycleNum', 'workoutNum', 'date', 'lift', 'setNum', 'weight', 'reps'])
      );
    });

    it('flags unmapped required fields with confidence 0', () => {
      const headers = ['Program', 'Date', 'Lift', 'Weight', 'Reps'];
      const result = fuzzyColumnMapper(headers, 'lift-records');

      const unmapped = result.filter((m) => m.confidence === 0 && m.required);
      expect(unmapped.length).toBeGreaterThan(0);
      expect(unmapped[0]?.transformationNote).toMatch(/not found/i);
    });

    // The wizard renames every mapped column to its field's header, and the parser reads the
    // last of two same-named columns, so two columns mapped to one field would let the second
    // replace the first (#1603).
    describe('one column per field', () => {
      it('gives the field to the column headed as it, not one that matches it by token', () => {
        const result = fuzzyColumnMapper(['Bodyweight', 'Weight', 'Reps'], 'lift-records');

        expect(result).toContainEqual(expect.objectContaining({ sourceHeader: 'Weight', destinationField: 'weight' }));
        expect(result).toContainEqual(expect.objectContaining({
          sourceHeader: 'Bodyweight', destinationField: '', confidence: 0, required: false,
          transformationNote: 'Weight is read from Weight',
        }));
      });

      it('gives the field to the closer match, then to the earlier column', () => {
        const closer = fuzzyColumnMapper(['Wt', 'Weight lbs'], 'training-maxes');
        expect(closer.find((m) => m.sourceHeader === 'Weight lbs')?.destinationField).toBe('weight');
        expect(closer.find((m) => m.sourceHeader === 'Wt')?.destinationField).toBe('');

        const earlier = fuzzyColumnMapper(['Lift name', 'Lift used'], 'training-maxes');
        expect(earlier.find((m) => m.sourceHeader === 'Lift name')?.destinationField).toBe('lift');
        expect(earlier.find((m) => m.sourceHeader === 'Lift used')).toEqual(
          expect.objectContaining({ destinationField: '', transformationNote: 'Lift is read from Lift name' }),
        );
      });

      // The parser reads `Macrocycle #` before `Cycle #`, and the last of two same-named columns.
      it('gives the field to the column the parser reads', () => {
        const owner = (headers: string[], field: string) =>
          fuzzyColumnMapper(headers, 'lift-records').findIndex((m) => m.destinationField === field);

        expect(owner(['Cycle #', 'Macrocycle #'], 'macrocycleNum')).toBe(1);
        expect(owner(['Macrocycle #', 'Cycle #'], 'macrocycleNum')).toBe(0);
        expect(owner(['Weight', 'weight'], 'weight')).toBe(0);
        expect(owner(['complex', 'Complex'], 'complex')).toBe(1);
        expect(owner(['Weight', 'Weight'], 'weight')).toBe(1);
      });

      it('maps no field from two columns in a real header row', () => {
        const headers = ['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes', 'Complex', 'Round'];
        const fields = fuzzyColumnMapper(headers, 'lift-records').map((m) => m.destinationField).filter((f) => f !== '');
        expect(new Set(fields).size).toBe(fields.length);
      });
    });

    it('handles special chars in headers (Cycle# Workout-Num)', () => {
      const headers = ['Program', 'Cycle#', 'Workout-Num', 'Date', 'Lift', 'Set#', 'Weight', 'Reps'];
      const result = fuzzyColumnMapper(headers, 'lift-records');

      expect(result.find((m) => m.sourceHeader === 'Cycle#')?.destinationField).toBe('macrocycleNum');
      expect(result.find((m) => m.sourceHeader === 'Workout-Num')?.destinationField).toBe('workoutNum');
    });

    // parseLiftRecords reads these in any file (#1494, #1578), so the mapping must not call them
    // ignored (#1591). None is required: a file without them is still complete.
    describe('optional Complex, Round and Holds Max? columns (#1591)', () => {
      const OPTIONAL_FIELDS = ['complex', 'complexRound', 'holdsMax', 'setGroup', 'setStyle', 'stages'];

      it.each([
        ['Complex', 'complex'],
        ['Round', 'complexRound'],
        ['Holds Max?', 'holdsMax'],
        // A set's group and stages (#1738).
        ['Group', 'setGroup'],
        ['Set Style', 'setStyle'],
        ['Stages', 'stages'],
      ])('maps %s to %s at full confidence, not required', (header, field) => {
        expect(fuzzyColumnMapper([header], 'lift-records')).toContainEqual(expect.objectContaining({
          sourceHeader: header, destinationField: field, confidence: 1, required: false,
        }));
      });

      it.each([false, true])('leaves nothing unmatched in the 2026-11-26 complex file (assign: %s)', (assign) => {
        const headers = ['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes', 'Complex', 'Round'];
        const result = fuzzyColumnMapper(headers, 'lift-records', { assign });

        expect(result.filter((m) => m.transformationNote === 'No matching field found')).toEqual([]);
        expect(result.find((m) => m.sourceHeader === 'Complex')?.destinationField).toBe('complex');
        expect(result.find((m) => m.sourceHeader === 'Round')?.destinationField).toBe('complexRound');
      });

      // The wizard now applies every mapping it shows (#1603), so a near match is suggested here
      // as it is for any other field, rather than only the parser's own header (#1591).
      it.each([
        ['Complex name', 'complex'],
        ['Rounds', 'complexRound'],
        ['Holds  Max?', 'holdsMax'],
        ['Circuit Round', 'complexRound'],
      ])('suggests %s as %s', (header, field) => {
        expect(fuzzyColumnMapper([header], 'lift-records')).toContainEqual(
          expect.objectContaining({ sourceHeader: header, destinationField: field, required: false }),
        );
      });

      // A set's group and stages map only from their own header, in any case (#1738): a lifter's
      // `Muscle Group` or `Stage` column means something else, and read as one would store "Chest"
      // as a superset or fail every row.
      it.each(['Muscle Group', 'Groups', 'Stage', 'Training Stage', 'Style', 'Set'])(
        'suggests no group or stage field for %s',
        (header) => {
          const [mapping] = fuzzyColumnMapper([header], 'lift-records').filter((m) => m.sourceHeader === header);
          expect(['setGroup', 'setStyle', 'stages']).not.toContain(mapping?.destinationField);
        },
      );

      it.each([['group', 'setGroup'], ['SET STYLE', 'setStyle'], [' stages ', 'stages']])(
        'maps %j to %s in any case',
        (header, field) => {
          expect(fuzzyColumnMapper([header], 'lift-records')).toContainEqual(
            expect.objectContaining({ destinationField: field, confidence: 1 }),
          );
        },
      );

      // #1643: the export's body weight column maps to its field, beside `Weight`, which keeps its own.
      it('maps the export header set, Logged Body Weight included, each to its own field', () => {
        const result = fuzzyColumnMapper([...LIFT_RECORD_EXPORT_HEADERS], 'lift-records', { assign: true });
        expect(result.find((m) => m.sourceHeader === 'Logged Body Weight')).toEqual(expect.objectContaining({
          destinationField: 'loggedBodyWeight', confidence: 1, required: false,
        }));
        expect(result.find((m) => m.sourceHeader === 'Weight')?.destinationField).toBe('weight');
      });

      // A lifter's own body weight column is a weigh-in beside a whole-load `Weight`. Read as
      // Logged Body Weight, it would add the weigh-in to every set.
      it.each(['Body Weight', 'Bodyweight', 'BW'])('suggests no logged body weight for %s', (header) => {
        for (const m of fuzzyColumnMapper(['Weight', header], 'lift-records')) {
          expect(m.destinationField).not.toBe('loggedBodyWeight');
          for (const alt of m.alternatives ?? []) expect(alt.field).not.toBe('loggedBodyWeight');
        }
      });

      // A `Max` column of weights read as Holds Max? would fail every row.
      it.each(['Max', 'Hold'])('suggests no optional field for %s, which has only some of its words', (header) => {
        for (const m of fuzzyColumnMapper([header], 'lift-records')) {
          expect(OPTIONAL_FIELDS).not.toContain(m.destinationField);
          for (const alt of m.alternatives ?? []) expect(OPTIONAL_FIELDS).not.toContain(alt.field);
        }
      });

      it('matches a header the parser reads as the column: trimmed, in any case', () => {
        expect(fuzzyColumnMapper([' complex ', 'ROUND', 'holds max?'], 'lift-records').map((m) => m.destinationField))
          .toEqual(expect.arrayContaining(['complex', 'complexRound', 'holdsMax']));
      });

      // A file without them maps as it did before they were added: they're the last fields
      // scored and the sort is stable, so they can only change a mapping by appearing in it.
      it.each([
        [['Program', 'Cycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes']],
        [['Program', 'Macrocycle #', 'Workout #', 'Date', 'Lift', 'Set #', 'Weight', 'Reps', 'Notes', 'Occurrence', 'Modifications', 'Status']],
        [['Prog', 'Cycle', 'Workout', 'Date', 'Lift', 'Set', 'Wt', 'Reps']],
        [['program', 'cycle#', 'workout-num', 'DATE', 'Exercise', 'set#', 'weight', 'reps', 'Comments', 'RPE', 'Rest']],
      ])('names no optional field for %j', (headers) => {
        for (const assign of [false, true]) {
          for (const m of fuzzyColumnMapper(headers, 'lift-records', { assign })) {
            expect(OPTIONAL_FIELDS).not.toContain(m.destinationField);
            for (const alt of m.alternatives ?? []) expect(OPTIONAL_FIELDS).not.toContain(alt.field);
          }
        }
      });
    });
  });

  describe('training-maxes', () => {
    it('maps exact training-max headers', () => {
      const headers = ['Date Updated', 'Lift', 'Weight'];
      const result = fuzzyColumnMapper(headers, 'training-maxes');

      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Date Updated', destinationField: 'dateUpdated', confidence: 1, required: true,
      }));
      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Lift', destinationField: 'lift', required: true,
      }));
      expect(result).toContainEqual(expect.objectContaining({
        sourceHeader: 'Weight', destinationField: 'weight', required: true,
      }));
    });

    it('fuzzy-matches "Lift Name" → lift and "Wt" → weight', () => {
      const headers = ['Date Updated', 'Lift Name', 'Wt'];
      const result = fuzzyColumnMapper(headers, 'training-maxes');

      expect(result.find((m) => m.sourceHeader === 'Lift Name')?.destinationField).toBe('lift');
      expect(result.find((m) => m.sourceHeader === 'Wt')?.destinationField).toBe('weight');
    });

    it('marks all 3 training-max fields as required', () => {
      const headers = ['Date Updated', 'Lift', 'Weight'];
      const result = fuzzyColumnMapper(headers, 'training-maxes');

      expect(result.filter((m) => m.required)).toHaveLength(3);
    });
  });

  describe('program-spec', () => {
    it('maps exact program-spec headers, marking required vs optional', () => {
      const headers = ['Week', 'Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
        'AMRAP?', 'Warm-Up %', 'WT Decrement %', 'Activation', 'Week Type'];
      const result = fuzzyColumnMapper(headers, 'program-spec');

      // Week is optional since #1364: the parser defaults a missing Week column to 1.
      expect(result.find((m) => m.sourceHeader === 'Week')?.required).toBe(false);
      expect(result.find((m) => m.sourceHeader === 'Reps')?.required).toBe(true);
      expect(result.find((m) => m.sourceHeader === 'AMRAP?')?.required).toBe(false);
      expect(result.find((m) => m.sourceHeader === 'Activation')?.required).toBe(false);
    });

    // A program row's group maps only from its own header, in any case (#1739): a `Muscle Group`
    // column read as one would fail every row, and `Groups` group the day's lifts.
    it.each(['Muscle Group', 'Groups', 'Grouping', 'Superset Group'])(
      'suggests no group field for %s',
      (header) => {
        const [mapping] = fuzzyColumnMapper([header], 'program-spec').filter((m) => m.sourceHeader === header);
        expect(mapping?.destinationField).not.toBe('group');
        expect(mapping?.alternatives?.map((a) => a.field) ?? []).not.toContain('group');
      },
    );

    // And its timing (#2064): a lifter's `Timing` or `Rest Timing` column read as one would refuse
    // every row.
    it.each(['Timing', 'Rest Timing', 'Group Time'])('suggests no group timing field for %s', (header) => {
      const [mapping] = fuzzyColumnMapper([header], 'program-spec').filter((m) => m.sourceHeader === header);
      expect(mapping?.destinationField).not.toBe('groupTiming');
      expect(mapping?.alternatives?.map((a) => a.field) ?? []).not.toContain('groupTiming');
    });

    it.each(['Group Timing', 'group timing'])('maps %j to groupTiming in any case', (header) => {
      expect(fuzzyColumnMapper([header], 'program-spec')).toContainEqual(
        expect.objectContaining({ destinationField: 'groupTiming', confidence: 1 }),
      );
    });

    it.each(['Group', 'group', ' GROUP '])('maps %j to group in any case', (header) => {
      expect(fuzzyColumnMapper([header], 'program-spec')).toContainEqual(
        expect.objectContaining({ destinationField: 'group', confidence: 1 }),
      );
    });

    // The last-set columns (#1740) map only from their own headers, in any case, as `Group` does:
    // a `Stage` or `Rest` column read as one would plan a staged set on every row, or refuse it.
    const LAST_SET_FIELDS = ['lastSetStyle', 'lastSetStages', 'lastSetReps', 'lastSetDropPct', 'lastSetRestSeconds', 'lastSetRule'];
    it.each([
      ['Last Set', 'lastSetStyle'],
      ['stages', 'lastSetStages'],
      ['STAGE REPS', 'lastSetReps'],
      ['Drop %', 'lastSetDropPct'],
      [' stage rest ', 'lastSetRestSeconds'],
      ['Stage Rule', 'lastSetRule'],
    ])('maps %j to %s in any case', (header, field) => {
      expect(fuzzyColumnMapper([header], 'program-spec')).toContainEqual(
        expect.objectContaining({ destinationField: field, confidence: 1 }),
      );
    });

    it.each(['Stage', 'Training Stage', 'Rest', 'Last', 'Drop', 'Rule', 'Set'])('suggests no last-set field for %s', (header) => {
      const [mapping] = fuzzyColumnMapper([header], 'program-spec').filter((m) => m.sourceHeader === header);
      expect(LAST_SET_FIELDS).not.toContain(mapping?.destinationField);
      expect((mapping?.alternatives ?? []).filter((a) => LAST_SET_FIELDS.includes(a.field))).toEqual([]);
    });

    it('still maps Reps to the row reps beside Stage Reps', () => {
      const result = fuzzyColumnMapper(['Reps', 'Stage Reps'], 'program-spec');
      expect(result.find((m) => m.sourceHeader === 'Reps')?.destinationField).toBe('reps');
      expect(result.find((m) => m.sourceHeader === 'Stage Reps')?.destinationField).toBe('lastSetReps');
    });

    describe('the yearly workbooks\' real header rows (#1401)', () => {
      const unmappedRequired = (result: ReturnType<typeof fuzzyColumnMapper>): string[] =>
        result.filter((m) => m.required && !m.sourceHeader).map((m) => m.destinationField);

      it('leaves nothing required unmapped for the 2024 row, which has Weight % and no Week', () => {
        const headers = ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
          'AMRAP?', 'Warm-Up %', 'Weight %', 'Activation'];

        const result = fuzzyColumnMapper(headers, 'program-spec');

        expect(unmappedRequired(result)).toEqual([]);
        expect(result.find((m) => m.sourceHeader === 'Weight %')?.destinationField).toBe('weightPct');
        expect(result.find((m) => m.sourceHeader === 'Weight %')?.confidence).toBe(1);
      });

      it('leaves nothing required unmapped for the 2025/2026 row, which has WT Decrement % and no Week', () => {
        const headers = ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
          'AMRAP?', 'Warm-Up %', 'WT Decrement %', 'Activation'];

        const result = fuzzyColumnMapper(headers, 'program-spec');

        expect(unmappedRequired(result)).toEqual([]);
        expect(result.find((m) => m.sourceHeader === 'WT Decrement %')?.destinationField).toBe(
          'wtDecrementPct',
        );
      });

      // One row, not one per group member: the file needs either column, so two "missing" rows
      // would misstate what it actually lacks.
      it('reports the drop missing once when the row has neither percent column', () => {
        const headers = ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
          'AMRAP?', 'Warm-Up %', 'Activation'];

        const result = fuzzyColumnMapper(headers, 'program-spec');

        expect(unmappedRequired(result)).toEqual(['wtDecrementPct']);
      });

      // The Map columns gate can't tell a one-of group from a hard requirement unless the
      // missing row says which field stands in for it: a lifter mapping the drop column to
      // Weight % would otherwise stay blocked on the wtDecrementPct row (#1442).
      it('names the sibling that stands in for the missing drop column', () => {
        const noDrop = ['Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
          'AMRAP?', 'Warm-Up %', 'Activation'];

        const result = fuzzyColumnMapper(noDrop, 'program-spec');

        expect(result.find((m) => !m.sourceHeader)).toMatchObject({
          destinationField: 'wtDecrementPct',
          satisfiedBy: ['weightPct'],
        });
        // A missing field nothing else can meet says so by carrying no sibling at all.
        const missingLift = fuzzyColumnMapper(['Date', 'Weight'], 'training-maxes')
          .find((m) => !m.sourceHeader);
        expect(missingLift?.destinationField).toBe('lift');
        expect(missingLift?.satisfiedBy).toBeUndefined();
      });

      it('keeps the built-in rpt_program_spec header row mapped', () => {
        const headers = ['Week', 'Offset', 'Lift', 'Increment', 'Order', 'Sets', 'Reps',
          'AMRAP?', 'Warm-Up %', 'WT Decrement %', 'Activation'];

        expect(unmappedRequired(fuzzyColumnMapper(headers, 'program-spec'))).toEqual([]);
      });
    });
  });

  describe('strength-goals', () => {
    it('returns [] because strength-goals uses a server-parsed tier-ladder format', () => {
      // The real export is: Lift | Current TM | Intermediate | Advanced | Elite
      // The parser auto-detects this layout; per-column mapping is not applicable.
      const headers = ['Lift', 'Current TM', 'Intermediate', 'Advanced', 'Elite'];
      const result = fuzzyColumnMapper(headers, 'strength-goals');
      expect(result).toEqual([]);
    });
  });

  describe('confidence scoring', () => {
    it('gives confidence 1 for exact matches', () => {
      const result = fuzzyColumnMapper(['Weight'], 'training-maxes');
      expect(result.find((m) => m.sourceHeader === 'Weight')?.confidence).toBe(1);
    });

    it('gives lower confidence for partial matches', () => {
      const result = fuzzyColumnMapper(['Wt'], 'lift-records');
      const wt = result.find((m) => m.sourceHeader === 'Wt');
      expect(wt?.confidence).toBeLessThan(1);
      expect(wt?.confidence).toBeGreaterThan(0);
    });

    it('gives confidence 0 for unrecognised headers', () => {
      const result = fuzzyColumnMapper(['XYZ_UNKNOWN', 'GIBBERISH'], 'lift-records');
      const xyz = result.find((m) => m.sourceHeader === 'XYZ_UNKNOWN');
      expect(xyz?.confidence).toBe(0);
    });

    it('provides alternatives for ambiguous matches', () => {
      const result = fuzzyColumnMapper(['Set'], 'lift-records');
      const mapping = result.find((m) => m.sourceHeader === 'Set');
      expect(mapping?.alternatives).toBeDefined();
      expect(Array.isArray(mapping?.alternatives)).toBe(true);
    });
  });

  describe('edge cases', () => {
    it('skips blank source headers without crashing', () => {
      const headers = ['Program', '', 'Date', 'Lift'];
      const result = fuzzyColumnMapper(headers, 'lift-records');
      expect(Array.isArray(result)).toBe(true);
    });

    it('produces unmapped required entries even with all-empty headers', () => {
      const result = fuzzyColumnMapper(['', '', ''], 'lift-records');
      expect(result.filter((m) => m.confidence === 0 && m.required).length).toBeGreaterThan(0);
    });
  });
});
