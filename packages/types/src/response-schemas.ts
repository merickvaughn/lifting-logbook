// Runtime schemas for the API responses the logging path reads (#1695). api-client checks each
// response against its schema, so a server change that drops or retypes a field fails at the
// boundary with the field's name instead of reaching a screen as `undefined`. A shipped mobile
// build can't be patched quickly, which is why the check runs on the client.
//
// Each schema is checked against its response type below: when the two drift apart, this file
// stops compiling. zod/mini keeps the web bundle small and has no Node globals, so it runs on
// Hermes (#1640).
import * as z from 'zod/mini';
import { SET_STYLES, STAGE_RULES } from './domain';
import { SKIP_REASONS } from './api';
import type {
  ComplianceResponse,
  LiftModificationRef,
  LiftRecordResponse,
  SetResponse,
  TrainingMaxHistoryEntryResponse,
  TrainingMaxHistoryResponse,
  TrainingMaxResponse,
  WorkoutLiftResponse,
  WorkoutResponse,
} from './api';

/** A schema api-client can check a response against. */
export type ResponseSchema = z.ZodMiniType;

const weightUnit = z.enum(['lbs', 'kg']);
const modificationRef = z.object({ id: z.string(), name: z.string(), amount: z.exactOptional(z.number()) });
// A set's group and drop or rest-pause stages (#1738).
const setStructure = {
  setGroup: z.exactOptional(z.string()),
  setStyle: z.exactOptional(z.enum(SET_STYLES)),
  stages: z.exactOptional(
    z.array(z.object({ weight: z.number(), reps: z.number(), restSeconds: z.exactOptional(z.number()) })),
  ),
};

export const liftRecordResponseSchema = z.object({
  id: z.string(),
  program: z.string(),
  macrocycleNum: z.number(),
  workoutNum: z.number(),
  date: z.string(),
  lift: z.string(),
  occurrence: z.exactOptional(z.number()),
  setNum: z.number(),
  weight: z.number(),
  reps: z.number(),
  notes: z.string(),
  modifications: z.exactOptional(z.array(modificationRef)),
  complex: z.exactOptional(z.string()),
  complexRound: z.exactOptional(z.number()),
  ...setStructure,
  holdsMax: z.exactOptional(z.literal(true)),
  overTime: z.exactOptional(z.literal(true)),
  plannedWeight: z.exactOptional(z.number()),
  loggedBodyWeight: z.exactOptional(z.number()),
});
export const liftRecordsResponseSchema = z.array(liftRecordResponseSchema);

export const trainingMaxResponseSchema = z.object({
  dateUpdated: z.string(),
  lift: z.string(),
  weight: z.number(),
  unit: weightUnit,
});
export const trainingMaxesResponseSchema = z.array(trainingMaxResponseSchema);

export const trainingMaxHistoryEntryResponseSchema = z.object({
  id: z.string(),
  lift: z.string(),
  weight: z.number(),
  date: z.string(),
  isPR: z.boolean(),
  source: z.enum(['test', 'program']),
  goalMet: z.boolean(),
  unit: weightUnit,
});
export const trainingMaxHistoryResponseSchema = z.object({
  entries: z.array(trainingMaxHistoryEntryResponseSchema),
});

const setResponseSchema = z.object({
  id: z.string(),
  setNum: z.number(),
  weight: z.number(),
  reps: z.number(),
  amrap: z.boolean(),
  notes: z.string(),
  modifications: z.exactOptional(z.array(modificationRef)),
  complex: z.exactOptional(z.string()),
  complexRound: z.exactOptional(z.number()),
  ...setStructure,
  lift: z.exactOptional(z.string()),
  storedLift: z.exactOptional(z.string()),
  holdsMax: z.exactOptional(z.literal(true)),
  overTime: z.exactOptional(z.literal(true)),
  plannedWeight: z.exactOptional(z.number()),
  loggedBodyWeight: z.exactOptional(z.number()),
});

const workoutLiftResponseSchema = z.object({
  lift: z.string(),
  sets: z.array(setResponseSchema),
  planned: z.boolean(),
  replaces: z.exactOptional(z.string()),
  replacesOccurrence: z.exactOptional(z.number()),
  standingSwap: z.exactOptional(z.enum(['applied', 'open'])),
  added: z.exactOptional(z.literal(true)),
  occurrence: z.exactOptional(z.number()),
  group: z.exactOptional(z.string()),
  // How the day times the lift's row group (#2064).
  groupTiming: z.exactOptional(
    z.discriminatedUnion('kind', [
      z.object({ kind: z.literal('cap'), seconds: z.number() }),
      z.object({ kind: z.literal('interval'), seconds: z.number(), rounds: z.number() }),
      z.object({ kind: z.literal('workrest'), workSeconds: z.number(), restSeconds: z.number(), rounds: z.number() }),
    ]),
  ),
  // The program-day group the lift's group comes from (#1743).
  dayGroupId: z.exactOptional(z.string()),
  // A row's plan for its last working set (#1740).
  lastSet: z.exactOptional(
    z.object({
      style: z.enum(SET_STYLES),
      stages: z.number(),
      reps: z.nullable(z.number()),
      dropPct: z.exactOptional(z.number()),
      restSeconds: z.exactOptional(z.number()),
      rule: z.enum(STAGE_RULES),
    }),
  ),
  // Where a complex slot stores its new rounds (#1790).
  complexSlot: z.exactOptional(z.number()),
  lastSession: z.exactOptional(z.object({ date: z.string(), reps: z.array(z.number()) })),
});

export const workoutResponseSchema = z.object({
  program: z.string(),
  macrocycleNum: z.number(),
  macrocycleId: z.exactOptional(z.string()),
  workoutNum: z.number(),
  week: z.number(),
  offset: z.exactOptional(z.nullable(z.number())),
  date: z.string(),
  overrideDate: z.exactOptional(z.string()),
  skipped: z.boolean(),
  skipReason: z.exactOptional(z.string()),
  skipReasonCode: z.exactOptional(z.enum(SKIP_REASONS)),
  ended: z.exactOptional(z.boolean()),
  lifts: z.array(workoutLiftResponseSchema),
  duplicateLifts: z.exactOptional(z.array(z.string())),
  bodyWeightEntry: z.exactOptional(z.object({ weight: z.number(), unit: weightUnit })),
});

// Program compliance (#3339): the dashboard, Today and History read it.
export const complianceResponseSchema = z.object({
  windowStart: z.string(),
  windowEnd: z.string(),
  due: z.number(),
  done: z.number(),
  missed: z.number(),
  legitimateMisses: z.number(),
  percent: z.nullable(z.number()),
  goal: z.number(),
  reasons: z.array(
    z.object({
      reason: z.nullable(z.enum(SKIP_REASONS)),
      count: z.number(),
      macrocycles: z.number(),
      recurring: z.boolean(),
    }),
  ),
  missedWorkouts: z.optional(
    z.array(
      z.object({
        date: z.string(),
        program: z.string(),
        macrocycleNum: z.number(),
        workoutNum: z.number(),
        skipReason: z.nullable(z.enum(SKIP_REASONS)),
        skipped: z.boolean(),
        current: z.boolean(),
      }),
    ),
  ),
});

/**
 * Where a response first differs from its schema: the field, as a path such as
 * `lifts[0].sets[2].reps`, and what is wrong with it. Names types, never values, so it's safe to
 * log: a response can carry the lifter's notes.
 */
export interface ResponseMismatch {
  field: string;
  problem: string;
}

/** The response's first mismatch with `schema`, or `undefined` when it matches. */
export function findResponseMismatch(schema: ResponseSchema, response: unknown): ResponseMismatch | undefined {
  const result = schema.safeParse(response);
  if (result.success) return undefined;
  const issue = result.error.issues[0];
  if (!issue) return { field: '(response)', problem: 'does not match' };
  const path = issue.path;
  const field = path.length === 0 ? '(response)' : formatPath(path);
  const value = valueAt(response, path);
  const expected = 'expected' in issue && typeof issue.expected === 'string' ? issue.expected : undefined;
  if (value === undefined) return { field, problem: expected ? `is missing (expected ${expected})` : 'is missing' };
  if (issue.code === 'invalid_value') return { field, problem: 'is not one of the allowed values' };
  return { field, problem: `expected ${expected ?? 'another type'}, got ${typeName(value)}` };
}

function formatPath(path: readonly PropertyKey[]): string {
  return path
    .map((key, i) => (typeof key === 'number' ? `[${key}]` : `${i === 0 ? '' : '.'}${String(key)}`))
    .join('');
}

function valueAt(root: unknown, path: readonly PropertyKey[]): unknown {
  let value = root;
  for (const key of path) {
    if (value === null || typeof value !== 'object') return undefined;
    value = (value as Record<PropertyKey, unknown>)[key];
  }
  return value;
}

function typeName(value: unknown): string {
  if (value === null) return 'null';
  if (Array.isArray(value)) return 'array';
  return typeof value;
}

// Compile-time drift check: each pair must be assignable both ways and have the same keys at every
// level, so a field added to, removed from or retyped in a response type without the same change
// here (or the reverse) is an error. Assignability alone lets an optional field exist on one side
// only (#1794). Exact type identity would be simpler but fails on how zod spells inferred types.
type Mutual<A, B> = [A] extends [B] ? ([B] extends [A] ? true : false) : false;
type AllTrue<T> = false extends T[keyof T] ? false : true;
// A union of objects (a discriminated union such as `GroupTiming`, #2064) is compared by every key
// any member has, each with the union of its members' values there: `keyof` of a union keeps only
// the shared keys, and a mapped type over `keyof A` maps each member on its own.
type AllKeys<T> = T extends unknown ? keyof T : never;
type ValueAt<T, K> = T extends unknown ? (K extends keyof T ? T[K] : never) : never;
type SameShape<A, B> = [A] extends [readonly (infer EA)[]]
  ? [B] extends [readonly (infer EB)[]]
    ? Same<NonNullable<EA>, NonNullable<EB>>
    : false
  : [A] extends [object]
    ? Mutual<AllKeys<A>, AllKeys<B>> extends true
      ? AllTrue<{ [K in AllKeys<A>]: Same<NonNullable<ValueAt<A, K>>, NonNullable<ValueAt<B, K>>> }>
      : false
    : true;
export type Same<A, B> = Mutual<A, B> extends true ? SameShape<A, B> : false;
type Assert<T extends true> = T;
type _ResponseSchemasMatchTypes = [
  Assert<Same<z.infer<typeof modificationRef>, LiftModificationRef>>,
  Assert<Same<z.infer<typeof liftRecordResponseSchema>, LiftRecordResponse>>,
  Assert<Same<z.infer<typeof trainingMaxResponseSchema>, TrainingMaxResponse>>,
  Assert<Same<z.infer<typeof trainingMaxHistoryEntryResponseSchema>, TrainingMaxHistoryEntryResponse>>,
  Assert<Same<z.infer<typeof trainingMaxHistoryResponseSchema>, TrainingMaxHistoryResponse>>,
  Assert<Same<z.infer<typeof setResponseSchema>, SetResponse>>,
  Assert<Same<z.infer<typeof workoutLiftResponseSchema>, WorkoutLiftResponse>>,
  Assert<Same<z.infer<typeof workoutResponseSchema>, WorkoutResponse>>,
  Assert<Same<z.infer<typeof complianceResponseSchema>, ComplianceResponse>>,
];
