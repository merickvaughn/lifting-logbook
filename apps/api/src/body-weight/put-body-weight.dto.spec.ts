import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { PutBodyWeightDto } from './put-body-weight.dto';
import { VALIDATION_PIPE_OPTIONS } from '../validation-pipe.config';

const VALID_BODY = {
  weight: 180,
  unit: 'lbs',
};

function dtoWith(overrides: Record<string, unknown>): PutBodyWeightDto {
  return plainToInstance(PutBodyWeightDto, { ...VALID_BODY, ...overrides });
}

// Returns "<property>.<constraintKey>" pairs (e.g. "weight.isPositive") rather than
// bare constraint keys, so a test asserting on one field's rule cannot pass because a
// *different* field happened to fail with a same-named rule.
async function flattenConstraintKeys(dto: PutBodyWeightDto): Promise<string[]> {
  const errors = await validate(dto, VALIDATION_PIPE_OPTIONS);
  const keys: string[] = [];
  for (const e of errors) {
    if (e.constraints) keys.push(...Object.keys(e.constraints).map((k) => `${e.property}.${k}`));
  }
  return keys;
}

// The date is a path parameter, so its rules are tested in body-weight.controller.spec.ts.
describe('PutBodyWeightDto validation', () => {
  // ----- valid-input pass-through -----

  it('accepts a fully-populated well-formed body', async () => {
    const errors = await validate(dtoWith({}), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  it('accepts a fractional weight', async () => {
    const errors = await validate(dtoWith({ weight: 182.5 }), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  it('accepts a kg unit', async () => {
    const errors = await validate(dtoWith({ unit: 'kg' }), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  it('accepts a weight at the sanity ceiling', async () => {
    const errors = await validate(dtoWith({ weight: 10000 }), VALIDATION_PIPE_OPTIONS);
    expect(errors).toHaveLength(0);
  });

  // ----- invalid-input rejection (issue #897) -----

  // Matches the client's own validation (the web logger's BodyWeightGate.tsx rejects
  // `weight <= 0`): a body weight of 0 is not meaningful the way a lift's *added* weight
  // of 0 is (bodyweight-only exercises).
  it('rejects a zero weight', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: 0 }))).toContain('weight.isPositive');
  });

  it('rejects a missing required weight', async () => {
    const body = { ...VALID_BODY } as Record<string, unknown>;
    delete body.weight;
    const keys = await flattenConstraintKeys(plainToInstance(PutBodyWeightDto, body));
    expect(keys).toContain('weight.isNumber');
  });

  it('rejects a non-numeric weight', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: 'heavy' }))).toContain('weight.isNumber');
  });

  it('rejects a negative weight', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: -5 }))).toContain('weight.isPositive');
  });

  it('rejects a weight above the sanity ceiling', async () => {
    expect(await flattenConstraintKeys(dtoWith({ weight: 1e12 }))).toContain('weight.max');
  });

  it('rejects a missing required unit', async () => {
    const body = { ...VALID_BODY } as Record<string, unknown>;
    delete body.unit;
    const keys = await flattenConstraintKeys(plainToInstance(PutBodyWeightDto, body));
    expect(keys).toContain('unit.isIn');
  });

  it('rejects an unrecognized unit', async () => {
    expect(await flattenConstraintKeys(dtoWith({ unit: 'stone' }))).toContain('unit.isIn');
  });

  it('rejects a date in the body: it belongs in the path', async () => {
    expect(await flattenConstraintKeys(dtoWith({ date: '2026-04-20' }))).toContain('date.whitelistValidation');
  });

  it('rejects an unrecognized extra field under forbidNonWhitelisted (matches main.ts pipe config)', async () => {
    expect(await flattenConstraintKeys(dtoWith({ hacked: true }))).toContain('hacked.whitelistValidation');
  });
});
