import { ImportPreImage, SpreadsheetCell } from '@lifting-logbook/core';
import { ImportDelta, ImportError, ImportPreview } from '@lifting-logbook/types';
import { RepositoryBundle } from '../ports/factory';
import type { ImportHandler } from './import-handlers';

/** What a create-only import does with one row: its preview delta, and what to create, if anything. */
export interface PlannedCreate<C> {
  delta: ImportDelta;
  create?: C;
}

/**
 * An import of account-wide records that only creates (complexes #1514, custom lifts #1531). The
 * program the import is made in only files its batch for undo. A commit plans again against what is
 * stored now, creates what the plan shows as new and leaves the rest; its pre-image keys each
 * created record by id, with what `create` reports it wrote, which undo compares against.
 */
export function createOnlyHandler<T, C>(kind: {
  parse(table: SpreadsheetCell[][]): T[];
  validate(parsed: T[]): { valid: T[]; errors: ImportError[] };
  plan(rows: readonly T[], repos: RepositoryBundle): Promise<PlannedCreate<C>[]>;
  create(input: C, repos: RepositoryBundle): Promise<{ id: string; wrote: Record<string, unknown> }>;
}): ImportHandler<T> {
  return {
    parse: (table) => kind.parse(table),
    validate: (parsed) => kind.validate(parsed),
    async preview(valid, _program, repos): Promise<ImportPreview> {
      const deltas = (await kind.plan(valid, repos)).map((p) => p.delta);
      const count = (k: ImportDelta['kind']) => deltas.filter((d) => d.kind === k).length;
      return { creates: count('create'), updates: 0, skips: count('skip'), unresolved: 0, deltas };
    },
    async commit(valid, _program, repos) {
      const planned = await kind.plan(valid, repos);
      const preImage: ImportPreImage = {};
      for (const { create } of planned) {
        if (create === undefined) continue;
        const { id, wrote } = await kind.create(create, repos);
        preImage[id] = { kind: 'created', wrote };
      }
      const created = Object.keys(preImage).length;
      return { created, updated: 0, skipped: planned.length - created, preImage };
    },
  };
}

/**
 * Why undo keeps a record a create-only import made, or `undefined` to delete it. One deleted since
 * is gone already, and one the lifter has changed is kept. `noun` names the record in the reason.
 */
export function createdRecordUndoBlocker<R>(
  noun: string,
  current: R | undefined,
  unchanged: (current: R) => boolean,
): string | undefined {
  if (current === undefined) return `${noun} no longer exists`;
  if (!unchanged(current)) return `${noun} modified after import`;
  return undefined;
}
