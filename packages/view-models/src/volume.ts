import {
  PRESET_BASE_SPECS,
  buildMuscleTargetResolver,
  builtInComplexFor,
  collapseIdenticalWeeks,
  expandComplexSlots,
  formatSetCount,
  movementPatternsFor,
  toVolumeTable,
  weeklySetsByMuscleGroup,
  weeklySetsByPattern,
  type VolumeColumn,
  type VolumeRowOrder,
  type VolumeSlot,
  type WeeklyVolume,
} from '@lifting-logbook/core';
import type { CustomLiftResponse, LiftMetadataResponse } from '@lifting-logbook/types';
import { presetIdFor } from './programs';

/**
 * Weekly working sets, per muscle group and per movement pattern (#1013, #1018), shared by the
 * web's `ProgramVolume`, `VolumeSummary` and `SetVolumeTable` and the phone's program details
 * (#3241). Moved from those components and `apps/web/lib/volumeResolvers.ts`.
 */

/**
 * What weekly set counts need besides the sets themselves (#1013): the lifter's muscle
 * overrides and custom lifts. Serializable on purpose: `buildMuscleTargetResolver` and
 * `movementPatternsFor` return or need closures, which can't cross from a server component to
 * a client one, so build them from these where they are used.
 */
export interface VolumeResolverInputs {
  overrides: LiftMetadataResponse[];
  customLifts: CustomLiftResponse[];
  /** The overrides didn't load, so every lift is counted by its built-in muscles. */
  overridesFailed: boolean;
  /** The custom lifts didn't load, so they, and any lift stored by its uuid, aren't counted. */
  customLiftsFailed: boolean;
}

/**
 * How long a read of the lifter's muscle settings or custom lifts may take before the counts go
 * on without it. A latency budget for an optional summary: the api-client's own 30 s abort would
 * hold the counts that long. Both apps use it (#3241).
 */
export const VOLUME_INPUTS_TIMEOUT_MS = 1500;

/**
 * The inputs from the two reads, each null when it failed or ran out of time: a failed read
 * counts without it, and its flag says so.
 */
export function volumeResolverInputs(
  overrides: LiftMetadataResponse[] | null,
  customLifts: CustomLiftResponse[] | null,
): VolumeResolverInputs {
  return {
    overrides: overrides ?? [],
    customLifts: customLifts ?? [],
    overridesFailed: overrides === null,
    customLiftsFailed: customLifts === null,
  };
}

/** One column of a volume table: a heading and the breakdown it shows. */
export interface VolumeTableColumn {
  label: string;
  volume: WeeklyVolume;
}

/**
 * Columns for weeks merged by `collapseIdenticalWeeks`. One column for every week reads
 * "Sets / week"; otherwise each is labelled with its week list ("Weeks 1, 3"), never a range,
 * since merged weeks need not be consecutive.
 */
export function weekColumns(columns: readonly VolumeColumn[]): VolumeTableColumn[] {
  const [only] = columns;
  if (columns.length === 1 && only) return [{ label: 'Sets / week', volume: only.volume }];
  return columns.map(({ weeks, volume }) => ({
    label: `${weeks.length === 1 ? 'Week' : 'Weeks'} ${weeks.join(', ')}`,
    volume,
  }));
}

/** The slice of a program spec row the weekly counts read. */
export interface VolumeSpecRow {
  week: number;
  lift: string;
  sets: number;
}

/**
 * A built-in program's spec rows, by its catalog id: the catalog lists 5/3/1 as `531`, while its
 * rows are under `5-3-1` (#976). Undefined for a program with no preset rows.
 */
export function builtInProgramSpecs(programId: string): readonly VolumeSpecRow[] | undefined {
  return PRESET_BASE_SPECS[presetIdFor(programId)];
}

/** A program's weekly sets counted both ways, as table columns. */
export interface ProgramVolumeColumns {
  muscles: VolumeTableColumn[];
  patterns: VolumeTableColumn[];
}

/**
 * A program's weekly working sets per muscle group and per movement pattern (#1018), from its
 * untiled spec rows (its repeating block, not every week of the cycle). Weeks with identical
 * counts share a column. A built-in complex counts as a set of each of its lifts per round
 * (#1818); the lifter's own complexes are expanded by the caller (#2082). Without `inputs`,
 * every lift counts by its built-in muscles.
 */
export function programVolume(specs: readonly VolumeSpecRow[], inputs?: VolumeResolverInputs): ProgramVolumeColumns {
  const customLifts = inputs?.customLifts ?? [];
  return {
    muscles: weekColumns(collapseIdenticalWeeks(programMuscleWeeks(specs, inputs))),
    patterns: weekColumns(
      collapseIdenticalWeeks(
        weeklySetsByPattern(programSlots(specs), (lift) => movementPatternsFor(lift, customLifts)),
      ),
    ),
  };
}

/** The spec rows as counted slots, a built-in complex expanded into its lifts (#1818). */
function programSlots(specs: readonly VolumeSpecRow[]): VolumeSlot[] {
  return expandComplexSlots(
    specs.map(({ week, lift, sets }) => ({ week, lift, sets })),
    (id) => builtInComplexFor(id)?.components.map((c) => c.lift),
  );
}

/**
 * A program's weekly sets per muscle group, one entry per week, before identical weeks share a
 * column: what the builder compares to say what a change did (#1975).
 */
export function programMuscleWeeks(specs: readonly VolumeSpecRow[], inputs?: VolumeResolverInputs): WeeklyVolume[] {
  const targetsFor = buildMuscleTargetResolver(inputs?.overrides ?? [], inputs?.customLifts ?? []);
  return weeklySetsByMuscleGroup(programSlots(specs), targetsFor);
}

/** What the counts are missing because a read failed, one sentence each. */
export function volumeInputNotes(inputs?: VolumeResolverInputs): string[] {
  const notes: string[] = [];
  if (inputs?.overridesFailed) {
    notes.push('Your muscle settings didn’t load, so lifts are counted by their built-in muscles.');
  }
  if (inputs?.customLiftsFailed) notes.push('Your custom lifts didn’t load, so they aren’t counted.');
  return notes;
}

/** One way of counting sets: the control's label, the table's row heading and its caption's end. */
export interface VolumeView {
  value: VolumeRowOrder;
  label: string;
  rowHeader: string;
  by: string;
}

/** Each way sets are counted, by its value. */
export const VOLUME_VIEW: Readonly<Record<VolumeRowOrder, VolumeView>> = {
  muscle: { value: 'muscle', label: 'Muscles', rowHeader: 'Muscle', by: 'by muscle group' },
  pattern: { value: 'pattern', label: 'Patterns', rowHeader: 'Pattern', by: 'by movement pattern' },
};

/** The ways sets are counted, in the control's order. */
export const VOLUME_VIEWS: readonly VolumeView[] = [VOLUME_VIEW.muscle, VOLUME_VIEW.pattern];

/** A program's columns for one view. */
export function viewColumns(
  volume: { readonly [K in keyof ProgramVolumeColumns]: readonly VolumeTableColumn[] },
  view: VolumeRowOrder,
): readonly VolumeTableColumn[] {
  return view === 'muscle' ? volume.muscles : volume.patterns;
}

/** What the Muscles / Patterns control is called. */
export const VOLUME_VIEW_LABEL = 'Count sets by';

/** A row of a {@link VolumeTableView}: its name and its sets in each column, as text. */
export interface VolumeTableViewRow {
  key: string;
  cells: string[];
}

/** A volume table as text, for either app to lay out. */
export interface VolumeTableView {
  /** Set when there is nothing to show: "<caption>: no working sets." */
  empty: string | null;
  caption: string;
  rowHeader: string;
  /** The column headings after the row heading. */
  columns: string[];
  rows: VolumeTableViewRow[];
  /** Heading over the lifts no row counts, or null when every lift is counted. */
  uncountedHeading: string | null;
  uncounted: VolumeTableViewRow[];
}

/**
 * Weekly working sets as a table: a row per muscle group or movement pattern and a column per
 * breakdown (weeks, or Planned and Done). `toVolumeTable` orders the rows and joins keys across
 * columns. Lifts no row counts are listed under "No muscle assigned, so not in the totals above"
 * (or "No pattern …") rather than dropped.
 */
export function volumeTableView(
  caption: string,
  rowHeader: string,
  order: VolumeRowOrder,
  columns: readonly VolumeTableColumn[],
): VolumeTableView {
  const table = toVolumeTable(
    columns.map((column) => column.volume),
    order,
  );
  const empty = table.rows.length === 0 && table.uncounted.length === 0 ? `${caption}: no working sets.` : null;
  return {
    empty,
    caption,
    rowHeader,
    columns: columns.map((column) => column.label),
    rows: table.rows.map((row) => ({ key: row.key, cells: row.sets.map(formatSetCount) })),
    uncountedHeading:
      table.uncounted.length > 0 ? `No ${rowHeader.toLowerCase()} assigned, so not in the totals above` : null,
    uncounted: table.uncounted.map((lift) => ({ key: lift.lift, cells: lift.sets.map(formatSetCount) })),
  };
}
