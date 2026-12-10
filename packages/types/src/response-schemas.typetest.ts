// Type-level tests for the drift check in response-schemas.ts (#1794). `npm run typecheck`
// compiles this file: each `@ts-expect-error` fails the build if `Same` stops reporting the
// difference below it. Nothing here runs.
import type { Same } from './response-schemas';

type Assert<T extends true> = T;

interface Row {
  id: string;
  occurrence?: number;
}

export type _Identical = Assert<Same<Row, { id: string; occurrence?: number }>>;

// @ts-expect-error a schema that lacks an optional field the type has
export type _SchemaLacksOptional = Assert<Same<{ id: string }, Row>>;

// @ts-expect-error a schema with an optional field the type lacks
export type _SchemaAddsOptional = Assert<Same<{ id: string; occurrence?: number; extra?: string }, Row>>;

// @ts-expect-error a field that is optional on one side and required on the other
export type _OptionalityDiffers = Assert<Same<{ id: string; occurrence: number }, Row>>;

// @ts-expect-error an optional field missing inside a nested object
export type _NestedLacksOptional = Assert<Same<{ inner: { id: string } }, { inner: Row }>>;
