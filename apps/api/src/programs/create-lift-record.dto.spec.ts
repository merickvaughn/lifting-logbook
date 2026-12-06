import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { CreateLiftRecordDto } from './create-lift-record.dto';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';

const VALID_BODY = {
  program: '5-3-1',
  macrocycleNum: 4,
  workoutNum: 1,
  date: '2026-04-20',
  lift: 'Bench Press',
  setNum: 1,
  weight: 180,
  reps: 5,
  notes: 'felt good',
};

function dtoWith(overrides: Record<string, unknown>): CreateLiftRecordDto {
  return plainToInstance(CreateLiftRecordDto, { ...VALID_BODY, ...overrides });
}

// Returns "<property>.<constraintKey>" pairs (e.g. "date.isDateString") rather than
// bare constraint keys, so a test asserting on one field's rule cannot pass because a
// *different* field happened to fail with a same-named rule (e.g. once both `weight`
// and `reps` have a `min` constraint, a bare 'min' match no longer pins down which
// field actually failed).
async function flattenConstraintKeys(dto: CreateLiftRecordDto): Promise<string[]> {
  const errors = await validate(dto, VALIDATION_PIPE_OPTIONS);
  const keys: string[] = [];
  for (const e of errors) {
    if (e.constraints) keys.push(...Object.keys(e.constraints).map((k) => `${e.property}.${k}`));
  }
  return keys;
}

describe('CreateLiftRecordDto validation', () => {
  describe('modifications', () => {
    it.each([
      ['absent', {}],
      ['empty', { modifications: [] }],
      ['a list of ids', { modifications: ['a', 'b'] }],
    ])('accepts %s', async (_label, overrides) => {
      expect(await flattenConstraintKeys(dtoWith(overrides))).toEqual([]);
    });

    it.each([
      ['null', { modifications: null }, 'modifications.isArray'],
      ['a bare string', { modifications: 'a' }, 'modifications.isArray'],
      ['a repeated id', { modifications: ['a', 'a'] }, 'modifications.arrayUnique'],
      ['a non-string id', { modifications: [1] }, 'modifications.isString'],
      ['too many ids', { modifications: Array.from({ length: 21 }, (_, i) => `${i}`) }, 'modifications.arrayMaxSize'],
    ])('rejects %s', async (_label, overrides, key) => {
      expect(await flattenConstraintKeys(dtoWith(overrides))).toContain(key);
    });
  });

  // ----- valid-input pass-through -----

  it('accepts a fully-populated well-formed body', async () => {
    const errors = await validate(dtoWith({}), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  it('accepts a body omitting the optional date and notes fields', async () => {
    const body = { ...VALID_BODY } as Record<string, unknown>;
    delete body.date;
    delete body.notes;
    const errors = await validate(plainToInstance(CreateLiftRecordDto, body), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  it('accepts a body omitting the unused program field (the route :program param is authoritative, not every caller sends it)', async () => {
    const body = { ...VALID_BODY } as Record<string, unknown>;
    delete body.program;
    const errors = await validate(plainToInstance(CreateLiftRecordDto, body), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  it('accepts a fractional weight (fractional plate loads are valid)', async () => {
    const errors = await validate(dtoWith({ weight: 182.5 }), { whitelist: true });
    expect(errors).toHaveLength(0);
  });

  it('accepts a zero weight (bodyweight-only exercises)', async () => {
    const errors = await validate(dtoWith({ weight: 0 }), { whitelist: true });
    expect(errors).toHaveLength(0);
  });

  // Regression for #893's review round 3: an empty string is what <input type="date">
  // sends when cleared (the web logger's WorkoutDateRow.tsx, sent with each set by WorkingSetRow.tsx). The controller's own pre-existing
  // `if (body.date)` check already treated '' as "not provided" (falls back to the
  // scheduled date) — this DTO's @Transform preserves that, mapping '' -> undefined
  // before validation runs, so clearing the date input doesn't newly 400.
  it('accepts an empty-string date (mapped to not-provided, matching the controller pre-existing truthiness handling)', async () => {
    const errors = await validate(dtoWith({ date: '' }), { whitelist: true });
    expect(errors).toHaveLength(0);
  });

  it('accepts a whitespace-padded lift, trimmed before validation', async () => {
    const dto = dtoWith({ lift: '  Bench Press  ' });
    const errors = await validate(dto, { whitelist: true });
    expect(errors).toHaveLength(0);
    expect(dto.lift).toBe('Bench Press');
  });

  // ----- invalid-input rejection (issue #893) -----

  it('rejects a non-date-string date instead of reaching new Date() as Invalid Date', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: 'not-a-date' }))).toContain('date.matches');
  });

  // Regression for #893's review round 3: a full ISO 8601 date-time was previously
  // accepted, but the controller's toUTCMidnight(new Date(body.date)) reads *UTC*
  // components — an offset-bearing value silently shifts to a different calendar day
  // (verified: 2026-04-20T23:30:00-07:00 -> stored as 2026-04-21), and an offset-less
  // date-time depends on the server's local timezone. date is now restricted to a
  // bare YYYY-MM-DD to eliminate the whole bug class, since no real caller sends a
  // date-time anyway (the web client's <input type="date"> only ever sends a bare
  // date).
  it('rejects a date-time (bare YYYY-MM-DD only, to avoid timezone-dependent day-shift bugs)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: '2026-04-20T10:30:00Z' }))).toContain('date.matches');
  });

  // Regression for #893's review round 2: validator.js's isISO8601, even with
  // { strict: true, strictSeparator: true }, still accepts the ISO 8601 week-date
  // and ordinal-date forms — which new Date(...) either can't parse (Invalid Date,
  // "2026-W05") or silently misparses as an unrelated day ("2026-001" -> Jan 1). The
  // @Matches decorator is what actually closes this gap; @IsDateString alone does not.
  it('rejects an ISO 8601 week-date (new Date() cannot parse it — would 500 downstream)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: '2026-W05' }))).toContain('date.matches');
  });

  it('rejects an ISO 8601 ordinal-date (new Date() silently misparses it to Jan 1)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: '2026-001' }))).toContain('date.matches');
  });

  // Regression for #893's review round 2: a shape-valid but nonexistent calendar
  // date. Non-strict @IsDateString accepts this and new Date() silently rolls it
  // over to a different day (2026-02-30 -> 2026-03-02) — verified live against real
  // Postgres before the { strict: true, strictSeparator: true } fix. @Matches alone
  // does not catch this (the shape is correct); @IsDateString's strict option does.
  it('rejects a shape-valid but nonexistent calendar date (would silently roll over)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: '2026-02-30' }))).toContain('date.isDateString');
  });

  it('rejects a basic-format date with no separators (new Date() cannot parse it)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: '20260501' }))).toContain('date.matches');
  });

  it('rejects a missing required lift field', async () => {
    const body = { ...VALID_BODY } as Record<string, unknown>;
    delete body.lift;
    const keys = await flattenConstraintKeys(plainToInstance(CreateLiftRecordDto, body));
    expect(keys).toContain('lift.isString');
  });

  // Regression for #893's review round 2: an empty lift produces an id whose parser
  // (parseLiftRecordId, apps/api/src/adapters/prisma/lift-record.repository.ts)
  // rejects an empty lift segment and returns null — the record is written but
  // permanently unreachable by a later PATCH, verified live against real Postgres.
  it('rejects an empty lift (would create a record unreachable by PATCH)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ lift: '' }))).toContain('lift.isNotEmpty');
  });

  // Regression for #893's review round 3: whitespace-only survived @IsNotEmpty
  // (which only checks !== ''/null/undefined) before the trim was added — the trim
  // now reduces it to '', so the same isNotEmpty rejection catches it.
  it('rejects a whitespace-only lift (trimmed to empty, same failure mode as an empty lift)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ lift: '   ' }))).toContain('lift.isNotEmpty');
  });

  it('rejects a non-integer macrocycleNum', async () => {
    expect(await flattenConstraintKeys(dtoWith({ macrocycleNum: 1.5 }))).toContain('macrocycleNum.isInt');
  });

  it('rejects a macrocycleNum below 1', async () => {
    expect(await flattenConstraintKeys(dtoWith({ macrocycleNum: 0 }))).toContain('macrocycleNum.min');
  });

  it('rejects a non-numeric weight', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: 'heavy' }))).toContain('weight.isNumber');
  });

  it('rejects a negative weight', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: -5 }))).toContain('weight.min');
  });

  it('rejects a non-integer reps', async () => {
    expect(await flattenConstraintKeys(dtoWith({ reps: 5.5 }))).toContain('reps.isInt');
  });

  it('rejects reps below 1', async () => {
    expect(await flattenConstraintKeys(dtoWith({ reps: 0 }))).toContain('reps.min');
  });

  // Regression for #893's review round 2: reps is a Postgres Int (32-bit) column —
  // an unbounded value passes validation and fails at the database as an unhandled
  // 500, verified live against real Postgres (the in-memory test adapter has no
  // column-width constraint and does not reproduce this).
  it('rejects reps above the int32-safe ceiling (would 500 at the database)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ reps: 3_000_000_000 }))).toContain('reps.max');
  });

  it('rejects a weight above the sanity ceiling', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: 1e12 }))).toContain('weight.max');
  });

  it('rejects notes above the length ceiling', async () => {
    expect(await flattenConstraintKeys(dtoWith({ notes: 'x'.repeat(501) }))).toContain('notes.maxLength');
  });

  it('accepts notes at the length ceiling', async () => {
    const errors = await validate(dtoWith({ notes: 'x'.repeat(500) }), { whitelist: true });
    expect(errors).toHaveLength(0);
  });

  it('rejects a setNum below 1', async () => {
    expect(await flattenConstraintKeys(dtoWith({ setNum: 0 }))).toContain('setNum.min');
  });

  it('rejects a non-integer workoutNum', async () => {
    expect(await flattenConstraintKeys(dtoWith({ workoutNum: 1.5 }))).toContain('workoutNum.isInt');
  });

  it('rejects a macrocycleNum above the sanity ceiling (obvious client bug, not a legitimate program length)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ macrocycleNum: 40000000 }))).toContain('macrocycleNum.max');
  });

  // The DTO's ceiling is the column's, since a non-cycle workout's number has no other
  // (#1184). LiftRecordsController keeps every other program at 1000: see
  // non-cycle-workouts.e2e.spec.ts.
  it('rejects a workoutNum past the Int column', async () => {
    expect(await flattenConstraintKeys(dtoWith({ workoutNum: 2_147_483_648 }))).toContain('workoutNum.max');
    expect(await flattenConstraintKeys(dtoWith({ workoutNum: 40000000 }))).not.toContain('workoutNum.max');
  });

  it('rejects a setNum above the sanity ceiling', async () => {
    expect(await flattenConstraintKeys(dtoWith({ setNum: 40000000 }))).toContain('setNum.max');
  });

  it('accepts a macrocycleNum at the sanity ceiling', async () => {
    const errors = await validate(dtoWith({ macrocycleNum: 1000 }), { whitelist: true });
    expect(errors).toHaveLength(0);
  });

  it('rejects an unrecognized extra field under forbidNonWhitelisted (matches main.ts pipe config)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ hacked: true }))).toContain('hacked.whitelistValidation');
  });
});
