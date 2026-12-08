import type { GroupMember } from '@lifting-logbook/view-models';

/** The workout + Group writes to. */
export interface WorkoutRef {
  program: string;
  macrocycleNum: number;
  macrocycleId: string | undefined;
  workoutNum: number;
}

/** A pairing made, for the logger to keep on the device for this workout only. */
export interface MadePairing {
  members: GroupMember[];
  /** What to announce, such as "Grouped Bench Press and Barbell Row." */
  message: string;
}

/**
 * What + Group wrote, for the logger to announce on its status line and to move focus to once the
 * page has it: the group made, by a lift of it, or the complex added, by its name.
 */
export interface GroupMade {
  message: string;
  focus: { kind: 'group'; key: string } | { kind: 'complex'; name: string };
}

/** "Bench Press and Barbell Row", "Dips, Curl and Face Pull". */
export function listNames(names: readonly string[]): string {
  return names.length <= 1 ? (names[0] ?? '') : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

/** "Bench Press is already in Superset A." */
export function alreadyGrouped(name: string, groupedIn: string): string {
  return `${name} is already in ${groupedIn}.`;
}
