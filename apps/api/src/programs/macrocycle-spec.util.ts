import { withMacrocycleLength, type LiftingProgramSpec } from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports';

/**
 * The program's spec as one of its macrocycles runs it (#2675): the rows with the length the
 * lifter chose for that macrocycle on each, so every `programLengthWeeks(program, spec)` reader
 * (the schedule, workout numbers, the week type, the end-of-macrocycle maxes) follows it. A
 * macrocycle with no chosen length, or no row, runs the program's own length.
 *
 * One read after the other: the request's queries share one transaction's connection.
 */
export async function macrocycleProgramSpec(
  repos: Pick<RepositoryBundle, 'liftingProgramSpec' | 'macrocycle'>,
  program: string,
  macrocycleNum: number,
): Promise<LiftingProgramSpec[]> {
  const spec = await repos.liftingProgramSpec.getProgramSpec(program);
  const row = await repos.macrocycle.findByNumber(program, macrocycleNum);
  return withMacrocycleLength(spec, row?.lengthWeeks);
}
