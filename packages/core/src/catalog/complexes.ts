import type { ComplexComponent } from "@lifting-logbook/types";

/**
 * A barbell complex defined in code and shared by every lifter (#1818), so a built-in program can
 * plan it as `complex:<id>` without the lifter defining it first. It is read-only, has no timing
 * and no training max of its own: it plans from its weakest component's max, as Javorek loads a
 * complex from its hardest lift (owner's decision, 2026-12-10). A lifter who wants to change one
 * defines a complex of their own under another name.
 */
export interface BuiltInComplex {
  /** Fixed, and never a UUID, so it can't collide with a lifter's own complex's id. */
  id: string;
  name: string;
  /** Catalog lifts by name, as a complex stores them. */
  components: ComplexComponent[];
}

/**
 * Istvan Javorek's Barbell Complex 1 and 2 (https://istvanjavorek.com/page2.html): the same five
 * lifts, 6 reps each in Complex 1 and 3 in Complex 2. His squat push press and good morning are
 * done with the bar behind the head; the catalog's Push Press and Good Morning stand for them.
 */
const JAVOREK_LIFTS = ["Upright Row", "High-pull Snatch", "Push Press", "Good Morning", "Barbell Row"] as const;

export const COMPLEX_CATALOG: readonly BuiltInComplex[] = [
  { id: "javorek-1", name: "Javorek Complex 1", components: JAVOREK_LIFTS.map((lift) => ({ lift, reps: 6 })) },
  { id: "javorek-2", name: "Javorek Complex 2", components: JAVOREK_LIFTS.map((lift) => ({ lift, reps: 3 })) },
];

/** The built-in complex with this id, or `undefined` for a lifter's own complex or an unknown id. */
export function builtInComplexFor(id: string): BuiltInComplex | undefined {
  return COMPLEX_CATALOG.find((c) => c.id === id);
}

/** The built-in complex this name names, ignoring case and surrounding space, as complex names are compared. */
export function builtInComplexNamed(name: string): BuiltInComplex | undefined {
  const key = name.trim().toLowerCase();
  return COMPLEX_CATALOG.find((c) => c.name.toLowerCase() === key);
}
