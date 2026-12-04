import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { ComplexImportRow, validateComplexImport } from '@lifting-logbook/core';
import type { BarbellComplex, ComplexInterval } from '@lifting-logbook/types';
import { CreateBarbellComplexDto } from '../lifts/create-barbell-complex.dto';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';
import { complexUnchangedSinceImport } from './complex-import';

const COMPONENTS = [
  { lift: 'Squat', reps: 2 },
  { lift: 'Deadlift', reps: 2 },
];

describe('complexUnchangedSinceImport (#1558)', () => {
  const complex = (interval: ComplexInterval | null, trainingMax: number | null): BarbellComplex => ({
    id: 'c1',
    userId: 'u1',
    name: 'Duo',
    components: COMPONENTS,
    interval,
    trainingMax,
    createdAt: new Date('2026-12-01T00:00:00Z'),
  });
  const timing = { workSeconds: 60, restSeconds: 30, rounds: 10 };

  // Imports committed before #1558 recorded only the name and components; the complex they
  // created had no timing or max, so undo must still find it unchanged.
  it('matches a pre-image without timing or max to a complex that still has neither', () => {
    const legacy = { name: 'Duo', components: COMPONENTS };

    expect(complexUnchangedSinceImport(complex(null, null), legacy)).toBe(true);
    expect(complexUnchangedSinceImport(complex(timing, null), legacy)).toBe(false);
    expect(complexUnchangedSinceImport(complex(null, 95), legacy)).toBe(false);
  });

  it('matches the timing and max the import wrote, and nothing else', () => {
    const wrote = { name: 'Duo', components: COMPONENTS, interval: timing, trainingMax: 95 };

    expect(complexUnchangedSinceImport(complex(timing, 95), wrote)).toBe(true);
    expect(complexUnchangedSinceImport(complex({ ...timing, rounds: 12 }, 95), wrote)).toBe(false);
    expect(complexUnchangedSinceImport(complex(timing, 100), wrote)).toBe(false);
    expect(complexUnchangedSinceImport(complex(null, null), wrote)).toBe(false);
  });
});

/**
 * The import validates a complex's timing and max itself, since it creates complexes through the
 * repository rather than the editor's DTO. Each case runs through both, so a rule changed on one
 * side and not the other fails here. A two-lift complex, whose rounds cap is `MAX_ROUNDS`.
 */
describe("complexes.csv timing and max follow the complex editor's rules (#1558)", () => {
  type Case = { interval: Partial<ComplexInterval> | null; trainingMax: number | null; accepted: boolean };
  const cases: [string, Case][] = [
    ['timed, with a max', { interval: { workSeconds: 60, restSeconds: 30, rounds: 10 }, trainingMax: 137.5, accepted: true }],
    ['neither', { interval: null, trainingMax: null, accepted: true }],
    ['the longest work and rest, and the most rounds', { interval: { workSeconds: 600, restSeconds: 600, rounds: 25 }, trainingMax: null, accepted: true }],
    ['the shortest work and rest, and one round', { interval: { workSeconds: 1, restSeconds: 1, rounds: 1 }, trainingMax: null, accepted: true }],
    ['no work', { interval: { workSeconds: 0, restSeconds: 30, rounds: 10 }, trainingMax: null, accepted: false }],
    ['work past the longest', { interval: { workSeconds: 601, restSeconds: 30, rounds: 10 }, trainingMax: null, accepted: false }],
    ['fractional work', { interval: { workSeconds: 1.5, restSeconds: 30, rounds: 10 }, trainingMax: null, accepted: false }],
    ['no rest', { interval: { workSeconds: 60, restSeconds: 0, rounds: 10 }, trainingMax: null, accepted: false }],
    ['rest past the longest', { interval: { workSeconds: 60, restSeconds: 601, rounds: 10 }, trainingMax: null, accepted: false }],
    ['no rounds', { interval: { workSeconds: 60, restSeconds: 30, rounds: 0 }, trainingMax: null, accepted: false }],
    ['rounds past the most', { interval: { workSeconds: 60, restSeconds: 30, rounds: 26 }, trainingMax: null, accepted: false }],
    ['fractional rounds', { interval: { workSeconds: 60, restSeconds: 30, rounds: 2.5 }, trainingMax: null, accepted: false }],
    ['timing without rest', { interval: { workSeconds: 60, rounds: 10 }, trainingMax: null, accepted: false }],
    ['a zero max', { interval: null, trainingMax: 0, accepted: false }],
    ['a negative max', { interval: null, trainingMax: -5, accepted: false }],
    ['a fractional max', { interval: null, trainingMax: 0.5, accepted: true }],
    ['the highest max', { interval: null, trainingMax: 10000, accepted: true }],
    ['a max past the highest', { interval: null, trainingMax: 10000.5, accepted: false }],
  ];
  const cell = (value: number | undefined): number | null => (value === undefined ? null : value);

  it.each(cases)('%s: the editor and the import agree', async (_name, { interval, trainingMax, accepted }) => {
    const dto = plainToInstance(CreateBarbellComplexDto, { name: 'Duo', components: COMPONENTS, interval, trainingMax });
    const editorAccepts = (await validate(dto, VALIDATION_PIPE_OPTIONS)).length === 0;

    const rows: ComplexImportRow[] = COMPONENTS.map(({ lift, reps }, i) => ({
      complex: 'Duo',
      component: i + 1,
      lift,
      reps,
      workSeconds: cell(interval?.workSeconds),
      restSeconds: cell(interval?.restSeconds),
      rounds: cell(interval?.rounds),
      trainingMax,
    }));
    const importAccepts = validateComplexImport(rows).errors.length === 0;

    expect({ editorAccepts, importAccepts }).toEqual({ editorAccepts: accepted, importAccepts: accepted });
  });
});
