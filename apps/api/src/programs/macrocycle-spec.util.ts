import { macrocycleLengthError, withMacrocycleLength, type LiftingProgramSpec } from '@lifting-logbook/core';
import { RepositoryBundle } from '../ports';
import { InvalidRequestError } from '../ports/errors';

/**
 * The program's spec as one of its macrocycles runs it (#2675): the rows with the length the
 * lifter chose for that macrocycle on each, so every `programLengthWeeks(program, spec)` reader
 * (the schedule, workout numbers, the week type, the end-of-macrocycle maxes) follows it. A
 * macrocycle with no chosen length, or no row, runs the program's own length.
 *
 * A caller that already holds the macrocycle's row applies `withMacrocycleLength(spec,
 * row.lengthWeeks)` itself, as the generation service and the workout page do, rather than read
 * the row twice. Either way the length comes from the macrocycle's row.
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

/**
 * Refuses a length the program can't run (#2675): below a block, past 52 weeks, or not whole
 * mesocycles. Called by whatever stores a macrocycle's length, before it writes anything; the
 * database's CHECK enforces only the 1 to 52 week bound.
 */
export async function assertMacrocycleLength(
  repos: Pick<RepositoryBundle, 'liftingProgramSpec'>,
  program: string,
  lengthWeeks: number | undefined,
): Promise<void> {
  if (lengthWeeks === undefined) return;
  const refused = macrocycleLengthError(program, await repos.liftingProgramSpec.getProgramSpec(program), lengthWeeks);
  if (refused) throw new InvalidRequestError(refused);
}
