// LiftRecord header mapping for parsing
export const LIFT_RECORD_HEADER_MAP: Record<
  string,
  { key: string; type: string }
> = {
  Program: { key: "program", type: "string" },
  "Macrocycle #": { key: "macrocycleNum", type: "number" },
  "Workout #": { key: "workoutNum", type: "number" },
  Date: { key: "date", type: "string" },
  Lift: { key: "lift", type: "string" },
  "Set #": { key: "setNum", type: "number" },
  Weight: { key: "weight", type: "number" },
  Reps: { key: "reps", type: "number" },
  Notes: { key: "notes", type: "string" },
};
// Other header spellings accepted for a canonical lift-record column, keyed by the
// canonical header. Not dead compatibility code: the Google Sheet this app imports
// from still emits "Cycle #" (the column predates the macrocycle rename, #1038), so
// it is the usual header in an import, not an edge case. Read by parseLiftRecords
// and fuzzyColumnMapper; classifyImport's 'cycle' token matches both by substring.
export const LEGACY_LIFT_RECORD_HEADERS: Readonly<Record<string, readonly string[]>> = {
  "Macrocycle #": ["Cycle #"],
};
// Optional lift-record columns parseLiftRecords reads by header in any file: `Complex` and
// `Round` (#1494), `Holds Max?` (#1578) and `Logged Body Weight` (#1643). Kept out of
// LIFT_RECORD_HEADER_MAP because the parser reads them apart from its plain fields and the
// export writes them after `Status`. Listed here so the column mapper recognizes them and an
// override can map another header onto one (#1591). The headers match
// LIFT_RECORD_COMPLEX_HEADER, LIFT_RECORD_ROUND_HEADER, LIFT_RECORD_HOLDS_MAX_HEADER and
// LIFT_RECORD_LOGGED_BODY_WEIGHT_HEADER, which the parser and export use.
export const LIFT_RECORD_OPTIONAL_HEADER_MAP: Record<
  string,
  { key: string; type: string }
> = {
  Complex: { key: "complex", type: "string" },
  Round: { key: "complexRound", type: "number" },
  "Holds Max?": { key: "holdsMax", type: "string" },
  "Logged Body Weight": { key: "loggedBodyWeight", type: "number" },
  // A set's group, and its stages past the first (#1738).
  Group: { key: "setGroup", type: "string" },
  "Set Style": { key: "setStyle", type: "string" },
  Stages: { key: "stages", type: "string" },
};
// TrainingMax header mapping for parsing
export const TRAINING_MAX_HEADER_MAP: Record<
  string,
  { key: string; type: string }
> = {
  "Date Updated": { key: "dateUpdated", type: "string" },
  Lift: { key: "lift", type: "string" },
  Weight: { key: "weight", type: "number" },
};
// Barbell complex header mapping (#1514): one row per component, `Component` its 1-based position.
// The last four are the complex's own, repeated on each of its rows, and optional: a blank cell or
// a file without the column is a complex without interval timing (#1556) or its own max (#1571).
// `type` is narrowed to what `parseComplexes` reads, so a misspelled marker doesn't compile.
export const COMPLEX_HEADER_MAP: Record<
  string,
  { key: string; type: "string" | "number" | "number?" }
> = {
  Complex: { key: "complex", type: "string" },
  Component: { key: "component", type: "number" },
  Lift: { key: "lift", type: "string" },
  Reps: { key: "reps", type: "number" },
  "Work Seconds": { key: "workSeconds", type: "number?" },
  "Rest Seconds": { key: "restSeconds", type: "number?" },
  Rounds: { key: "rounds", type: "number?" },
  "Training Max": { key: "trainingMax", type: "number?" },
};
// Custom lift header mapping (#1531): one row per lift. `Patterns` and `Joint Actions` list their
// values separated by `;`, and `Bodyweight` is TRUE or FALSE.
export const CUSTOM_LIFT_HEADER_MAP: Record<
  string,
  { key: string; type: string }
> = {
  "Custom Lift": { key: "name", type: "string" },
  Classification: { key: "classification", type: "string" },
  Patterns: { key: "patterns", type: "string" },
  "Joint Actions": { key: "jointActions", type: "string" },
  Complexity: { key: "complexity", type: "string" },
  Bodyweight: { key: "isBodyweightComponent", type: "string" },
};
// Saved superset and circuit header mapping (#1742), modelled on COMPLEX_HEADER_MAP: one row per
// lift, `Position` its 1-based place in the group. `Saved Group`, not `Group`, which a lift
// record's and a program row's set group already use (#1738, #1739).
export const SAVED_GROUP_HEADER_MAP: Record<
  string,
  { key: string; type: "string" | "number" }
> = {
  "Saved Group": { key: "group", type: "string" },
  Position: { key: "position", type: "number" },
  Lift: { key: "lift", type: "string" },
};
// Equipment header mapping (#2287): one row per checklist item, `Have` Yes or No.
export const EQUIPMENT_HEADER_MAP: Record<
  string,
  { key: string; type: string }
> = {
  Equipment: { key: "equipment", type: "string" },
  Have: { key: "have", type: "string" },
};
/** Most members a program-day group has, so most `Lift N` columns `day-groups.csv` has (#1845). */
export const DAY_GROUP_MAX_MEMBERS = 10;
// Program-day group header mapping (#1845): one row per group, its day's offset in the program
// week (as `program-spec.csv`'s `Offset`), then each member's lift and, 1-based, which of the day's
// rows of that lift it is. `Day Offset`, not `Offset`, so the file isn't taken for a program spec.
export const DAY_GROUP_HEADER_MAP: Record<
  string,
  { key: string; type: "string" | "number" }
> = {
  "Day Offset": { key: "offset", type: "number" },
  ...Object.fromEntries(
    Array.from({ length: DAY_GROUP_MAX_MEMBERS }, (_, i) => [
      [`Lift ${i + 1}`, { key: `lift${i + 1}`, type: "string" as const }],
      [`Occurrence ${i + 1}`, { key: `occurrence${i + 1}`, type: "number" as const }],
    ]).flat(),
  ),
};
/**
 * The program CSV's columns for a row's last-set plan (#1740), by the plan field each carries.
 * Defined once here: the header map below, the parser, the validator, the export and the column
 * mapper all read them.
 */
export const LAST_SET_HEADERS = {
  style: "Last Set",
  stages: "Stages",
  reps: "Stage Reps",
  dropPct: "Drop %",
  restSeconds: "Stage Rest",
  rule: "Stage Rule",
} as const;

/** A last-set plan field, as {@link LAST_SET_HEADERS} keys it. */
export type LastSetField = keyof typeof LAST_SET_HEADERS;

/** The plan's fields in the CSV's column order (#1740). */
export const LAST_SET_FIELDS: readonly LastSetField[] = ["style", "stages", "reps", "dropPct", "restSeconds", "rule"];

/**
 * Each last-set column's key in {@link LIFTING_PROGRAM_SPEC_HEADER_MAP} (#1740), by plan field:
 * the key the parser skips and a validation error names.
 */
export const LAST_SET_COLUMN_KEYS: Readonly<Record<LastSetField, string>> = {
  style: "lastSetStyle",
  stages: "lastSetStages",
  reps: "lastSetReps",
  dropPct: "lastSetDropPct",
  restSeconds: "lastSetRestSeconds",
  rule: "lastSetRule",
};

// LiftingProgramSpec header mapping for parsing
export const LIFTING_PROGRAM_SPEC_HEADER_MAP: Record<
  string,
  { key: string; type: string }
> = {
  Week: { key: "week", type: "number" },
  Offset: { key: "offset", type: "number" },
  Lift: { key: "lift", type: "string" },
  Increment: { key: "increment", type: "number" },
  Order: { key: "order", type: "number" },
  Sets: { key: "sets", type: "number" },
  Reps: { key: "reps", type: "number" },
  "AMRAP?": { key: "amrap", type: "boolean|string" },
  // A ramp name (`Medium`), sets (`40x5, 50x4, 60x3`), or the fractions stored before #2697
  // (`.4,.6,.8`); blank or `None` is no warm-up. The parser reads and checks it (core parseWarmUp).
  "Warm-Up %": { key: "warmUpPct", type: "string" },
  // Optional (#2697), read by the parser itself: `top set` or `training max`, what the warm-up
  // percentages are of, the same on every row. A blank cell is the top set, and no column keeps what
  // is stored.
  "Warm-Up Of": { key: "warmUpBasis", type: "string" },
  "WT Decrement %": { key: "wtDecrementPct", type: "number" },
  // A per-set list like `1,.95,.9`, not a single number — the parser reads it into
  // `wtDecrementPct` itself (#1401). Here so the column mapper can match it and
  // `applyColumnOverrides` can rename a differently-titled column back to it.
  "Weight %": { key: "weightPct", type: "string" },
  Activation: { key: "activation", type: "string" },
  "Week Type": { key: "weekType", type: "string" },
  // Optional (#1526): a blank cell is no load percentage, and a sheet without the column keeps
  // what is stored. The parser reads it itself, since a missing number column would be NaN.
  "Load %": { key: "loadPct", type: "number" },
  // Optional (#1527), read by the parser itself as `Load %` is, so this `type` is unused there:
  // TRUE or FALSE in any case and trimmed (unlike `AMRAP?`, which is case-sensitive), a blank cell
  // for a row that moves the max, and no column keeps what is stored.
  "Holds Max?": { key: "holdsMax", type: "boolean|string" },
  // Optional (#1739), read by the parser itself as `Load %` is: one letter in either case, stored
  // uppercase, a blank cell for a row in no group, and no column keeps what is stored.
  Group: { key: "group", type: "string" },
  // Optional (#2064), read by the parser itself as `Group` is: `cap 15m`, `cap 90s` or
  // `every 60s x10`, the same on every row of a group. A blank cell is an untimed group, and no
  // column keeps what is stored.
  "Group Timing": { key: "groupTiming", type: "string" },
  // Optional (#1539), read by the parser itself as `Load %` is: the modification ids the row starts
  // with on, joined by `;` as a set's are. A blank cell is none, and no column keeps what is stored.
  Modifications: { key: "modifications", type: "string" },
  // Optional (#1819), read by the parser itself as `Holds Max?` is: TRUE for a row whose sets climb,
  // FALSE or a blank cell for one that descends, and no column keeps what is stored.
  "Ascending?": { key: "ascending", type: "boolean|string" },
  // Optional (#1819), read by the parser itself: each working set's rep target in the order the sets
  // are done, joined by commas (`5,3,1`). A blank cell is none, and no column keeps what is stored.
  "Set Reps": { key: "setReps", type: "string" },
  // Optional (#1740): the row's last-set plan, read by the parser itself (`readLastSetCells`) as one
  // `lastSet`. Built from LAST_SET_HEADERS and LAST_SET_COLUMN_KEYS, so a header and its key can't
  // drift apart. Every cell blank is no plan, and no `Last Set` column keeps what is stored.
  ...Object.fromEntries(
    LAST_SET_FIELDS.map((field) => [LAST_SET_HEADERS[field], { key: LAST_SET_COLUMN_KEYS[field], type: "string" }]),
  ),
};

export const WEEKDAY_MAP: Record<string, number> = {
  sunday: 0,
  monday: 1,
  tuesday: 2,
  wednesday: 3,
  thursday: 4,
  friday: 5,
  saturday: 6,
};
