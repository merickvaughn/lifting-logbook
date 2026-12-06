/**
 * `Complex: Row, Clean, Press, Front Squat, round 1` for a set done in a barbell complex, `null`
 * for an ordinary set, so history can say which complex and round a set belonged to (#1721). A
 * complex set whose round wasn't recorded reads `Complex: <name>`.
 */
export function complexTag(record: { complex?: string; complexRound?: number }): string | null {
  if (record.complex === undefined) return null;
  return record.complexRound === undefined
    ? `Complex: ${record.complex}`
    : `Complex: ${record.complex}, round ${record.complexRound}`;
}
