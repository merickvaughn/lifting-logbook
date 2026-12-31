import type { LoggedComplexSet } from './types';

// A complex card's rounds in words (#1496), shared by the web's and the phone's card (#3107).

/** The logged sets by round, in round order, each round's sets in set order. */
export function complexRoundsOf(logged: readonly LoggedComplexSet[]): [number, LoggedComplexSet[]][] {
  const rounds = new Map<number, LoggedComplexSet[]>();
  for (const set of logged) rounds.set(set.complexRound, [...(rounds.get(set.complexRound) ?? []), set]);
  return [...rounds].sort(([a], [b]) => a - b).map(([round, sets]) => [round, [...sets].sort((a, b) => a.setNum - b.setNum)]);
}

/**
 * The planned rounds' weights, labelled as the plan and by round, so the line doesn't read as
 * contradicting a different weight typed in the card's field (#1966).
 */
export function plannedRoundsText(weights: readonly string[]): string {
  if (weights.every((w) => w === weights[0])) {
    return `Planned: ${weights.length} ${weights.length === 1 ? 'round' : 'rounds'} at ${weights[0]}`;
  }
  return `Planned: ${weights.map((w, i) => `round ${i + 1} at ${w}`).join(', ')}`;
}

/** Progress against the plan once a round is saved (#2023): "1 of 2 rounds done". */
export function roundsDoneText(done: number, planned: number): string {
  return done <= planned ? `${done} of ${planned} rounds done` : `${done} rounds done`;
}
