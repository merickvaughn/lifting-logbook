import {
  DayGroupImportRow,
  NamedLift,
  buildImportSlotMap,
  dayGroupImportKey,
  parseDayGroups,
  savedGroupLiftsProblem,
  validateDayGroupImport,
} from '@lifting-logbook/core';
import { ProgramDayGroup, ProgramDayGroupLift } from '@lifting-logbook/types';
import { storedLiftName } from '../lifts/barbell-complex.util';
import { CreateProgramDayGroupInput } from '../ports/IProgramDayGroupRepository';
import { RepositoryBundle } from '../ports/factory';
import { createOnlyHandler, createdRecordUndoBlocker, PlannedCreate } from './create-only-import';
import type { ImportHandler } from './import-handlers';
import { dayGroupLiftKey, dayGroupOverlap } from './program-day-group.util';
import { complexComponentLiftFor } from './unknown-lifts';

/** What the import does with one row of the file; `create` is the group as stored. */
type PlannedDayGroup = PlannedCreate<CreateProgramDayGroupInput>;

/** A group's members as stored, for the preview, a later occurrence as `Squat (2)`. */
const describe = (lifts: readonly ProgramDayGroupLift[], customLifts: readonly NamedLift[]): string =>
  lifts
    .map(({ lift, occurrence }) => {
      const name = storedLiftName(lift, customLifts);
      return occurrence ? `${name} (${occurrence + 1})` : name;
    })
    .join(', ');

/** Whether two groups' members are the same lifts and occurrences in the same order. */
const sameMembers = (a: readonly ProgramDayGroupLift[], b: readonly ProgramDayGroupLift[], customLifts: readonly NamedLift[]): boolean =>
  a.length === b.length &&
  a.every(
    (m, i) =>
      (m.occurrence ?? 0) === (b[i]?.occurrence ?? 0) &&
      dayGroupLiftKey(m.lift, customLifts) === dayGroupLiftKey(b[i]?.lift ?? '', customLifts),
  );

/**
 * Why undo keeps a program-day group a day-groups import created, or `undefined` to delete it: one
 * deleted since. A group can't be edited, only deleted and made again, so none is kept as changed.
 */
export function dayGroupUndoBlocker(id: string, stored: readonly ProgramDayGroup[]): string | undefined {
  return createdRecordUndoBlocker('day group', stored.find((g) => g.id === id), () => true);
}

/**
 * Each row of the file against the program (#1845), refusing what the create route refuses, with
 * the reason: a day the program doesn't have, a lift the account doesn't have, too few or too many
 * members or a lift twice, and a member another group of the day already has, counting the file's
 * own earlier groups. A lift resolves as a saved group's does (`complexComponentLiftFor`). A group
 * the program already has, the same members in the same order, is skipped silently: that file was
 * imported already.
 *
 * A lift the account doesn't have isn't offered to Review to map (`unknownLifts`): Review maps one
 * lift per row, and a row here names up to ten.
 */
async function planDayGroups(rows: readonly DayGroupImportRow[], repos: RepositoryBundle, program: string): Promise<PlannedDayGroup[]> {
  const [spec, customLifts, aliases, stored] = await Promise.all([
    repos.liftingProgramSpec.getProgramSpec(program),
    repos.customLift.list(),
    repos.liftAlias.list(),
    repos.programDayGroup.list(program),
  ]);
  const slotMap = buildImportSlotMap(customLifts, aliases);
  // The program's days in order, which the app numbers from 1 (`programDayNumber`).
  const days = [...new Set(spec.map((row) => row.offset))].sort((a, b) => a - b);
  const planned: ProgramDayGroup[] = [];
  return rows.map((row): PlannedDayGroup => {
    const key = dayGroupImportKey(row);
    const members = key.slice(key.indexOf(': ') + 2);
    const day = days.indexOf(row.offset);
    const label = day === -1 ? key : `Day ${day + 1}: ${members}`;
    const base = { key, label, after: members };
    const skip = (message: string): PlannedDayGroup => ({ delta: { ...base, kind: 'skip', message } });
    if (day === -1) {
      return skip(`This program has no day at Day Offset ${row.offset}; its days are at ${days.join(', ') || 'none'}`);
    }
    const resolved = row.members.map((m) => complexComponentLiftFor(m.lift, customLifts, slotMap));
    const unknown = [...new Set(row.members.filter((_, i) => resolved[i] === undefined).map((m) => m.lift))];
    if (unknown.length > 0) {
      return skip(`This account has no lift named ${unknown.map((l) => `"${l}"`).join(', ')}`);
    }
    const lifts: ProgramDayGroupLift[] = row.members.map((m, i) => {
      const lift = resolved[i] as string;
      return m.occurrence > 1 ? { lift, occurrence: m.occurrence - 1 } : { lift };
    });
    const problem = savedGroupLiftsProblem(
      lifts.map((m) => m.lift),
      (lift) => storedLiftName(lift, customLifts),
    );
    if (problem !== undefined) return skip(problem);
    const same = stored.find((g) => g.offset === row.offset && sameMembers(g.lifts, lifts, customLifts));
    if (same) return { delta: { ...base, kind: 'skip', before: describe(same.lifts, customLifts) } };
    const overlap = dayGroupOverlap([...stored, ...planned], row.offset, lifts, customLifts);
    if (overlap) return skip(`${storedLiftName(overlap.lift, customLifts)} is already in a group on this day`);
    // Only its offset and members are read, by `dayGroupOverlap` for the file's later rows.
    planned.push({ id: key, userId: '', program, offset: row.offset, lifts, createdAt: new Date(0) });
    return { delta: { ...base, kind: 'create' }, create: { program, offset: row.offset, lifts } };
  });
}

/**
 * `day-groups.csv` (#1845): a program's day groups, imported into the program the import is made in,
 * as `program-spec.csv` is. A commit creates the groups the preview shows as new and leaves the
 * rest; its pre-image keys each created group by id, which undo deletes.
 */
export const dayGroupsHandler: ImportHandler<DayGroupImportRow> = createOnlyHandler({
  parse: parseDayGroups,
  validate: validateDayGroupImport,
  plan: planDayGroups,
  async create(input: CreateProgramDayGroupInput, repos) {
    const group = await repos.programDayGroup.create(input);
    return { id: group.id, wrote: { offset: group.offset, lifts: group.lifts } };
  },
});
