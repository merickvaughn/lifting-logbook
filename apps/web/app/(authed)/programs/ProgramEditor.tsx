'use client';

import { Fragment, useEffect, useId, useMemo, useRef, useState, useTransition } from 'react';
import type { InputHTMLAttributes } from 'react';
import {
  LIFT_CATALOG,
  baseSpecMesocycleWeeks,
  complexIdOf,
  complexLift,
  expandComplexSlots,
  lookupLift,
  programWorkoutKeys,
  singletonGroups,
  timesLoneLift,
  withLengthWeeks,
  type LastSetPlanDraft,
} from '@lifting-logbook/core';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import {
  CUSTOM_PROGRAM_LENGTH_MAX,
  CUSTOM_PROGRAM_LENGTH_MIN,
  DEFAULT_WEIGHT_INCREMENT,
  GROUP_TIMING_LIMITS,
  LOAD_PCT_MAX,
  LOAD_PCT_MIN,
  PROPOSED_ADDITION_LIMITS,
  SET_STRUCTURE_LIMITS,
} from '@lifting-logbook/types/values';
import type {
  BarbellComplexResponse,
  CustomProgramResponse,
  CustomProgramSpecRow,
  CustomProgramSummaryResponse,
  LiftModificationResponse,
  ProposedAdditionResponse,
  SetStyle,
  WarmUpBasis,
} from '@lifting-logbook/types';
import { createCustomProgram, updateCustomProgram, switchProgram, redateMacrocycle } from './actions';
import {
  catalogProgramFor,
  orderProposedAdditions,
  proposedAdditionError,
  proposedAdditionGone,
  proposedLiftChoices,
  savedProgramDays,
  templateSeedSpecs,
} from '@lifting-logbook/view-models';
import ProgramVolume from '@/components/ProgramVolume';
import type { VolumeResolverInputs } from '@/lib/volumeResolvers';
import { localToday } from '@/lib/calendarDay';
import {
  createProposedAddition,
  deleteProposedAddition,
  fetchLiftModificationsByLift,
  fetchProposedAdditions,
  updateProposedAddition,
} from '@/lib/client-api';
import { logClientError } from '@/lib/log-client-error';
import ProposedAdditionsSection, { type Choice } from './ProposedAdditionsSection';
import {
  MAX_DAYS,
  MAX_INSTANCES_PER_DAY,
  WEEKS,
  dayOffsets,
  daysFromSpecs,
  defaultWeeks,
  groupTimingDraftProblem,
  lastSetDraftProblem,
  specsFromDays,
  uid,
  type EditableWeek,
  type GroupTimingDraft,
  type LiftInstance,
  type WeekParams,
  type WorkoutDayModel,
} from './programSpecMapping';
import styles from './programs.module.css';

type Mode = 'new' | 'clone' | 'edit';

/** How many workouts a macrocycle of the program has, as the API numbers them. */
const workoutCount = (p: CustomProgramResponse): number =>
  programWorkoutKeys(p.id, withLengthWeeks(p.specs, p.lengthWeeks)).length;

type Props = {
  mode: Mode;
  existing?: CustomProgramResponse;
  baseTemplateId?: string;
  activeProgram: string | null;
  defaultWeightIncrement: number | null;
  /**
   * The lifter's complexes, which a row can plan as `complex:<id>` (#1495). Null when they couldn't
   * be read: none is offered, and a row naming one says so rather than calling it deleted.
   */
  complexes?: readonly BarbellComplexResponse[] | null;
  /** What the live weekly set counts need besides the sets (#1018). */
  volumeInputs?: VolumeResolverInputs;
  /** The lifter's custom programs, which a proposed addition can name (#2854). */
  customPrograms?: readonly CustomProgramSummaryResponse[];
  onSaved: (id: string) => void;
  onCancel: () => void;
};

/** A planned row moved to proposed additions, kept until the program is saved (#2854). */
type StagedMoveRow = { dayId: string; index: number; inst: LiftInstance };

/** A proposed addition's day, changed because the save moved or dropped the day it named. */
type DayFix = { id: string; day: number | null };

/** What a program save does to the proposed additions, worked out when it saved (#2854). */
type ListPlan = {
  /** Promoted entries whose row was saved: they leave the list. */
  deletes: readonly string[];
  /** Rows moved out, each an entry naming its saved day, or no day if that day wasn't saved. */
  creates: readonly { lift: string; day: number | null }[];
  /** The day fixes, or null until they're worked out from the list. */
  fixes: readonly DayFix[] | null;
  /** The list as it stood at the save, or null when it must be read first. */
  entries: readonly ProposedAdditionResponse[] | null;
  /** Each loaded day's offset, and the offset the save gave it (null: not saved). */
  savedOffsetOf: ReadonlyMap<number, number | null>;
};

/** The entries naming `programId` whose stored day (offset + 1) the save moved or dropped. */
function dayFixes(
  entries: readonly ProposedAdditionResponse[],
  programId: string,
  savedOffsetOf: ReadonlyMap<number, number | null>,
  skip: ReadonlySet<string>,
): DayFix[] {
  return entries.flatMap((e) => {
    if (e.programId !== programId || e.day === null || skip.has(e.id)) return [];
    const saved = savedOffsetOf.get(e.day - 1) ?? null;
    const day = saved === null ? null : saved + 1;
    return day === e.day ? [] : [{ id: e.id, day }];
  });
}

const WEEK_LABELS: Record<EditableWeek, string> = {
  1: 'Week 1',
  2: 'Week 2',
  3: 'Week 3',
};

const ALL_LIFTS: string[] = LIFT_CATALOG.map((l) => l.name as string);

type NumberFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'min' | 'max' | 'onChange' | 'onBlur'
> & {
  value: number;
  min: number;
  max?: number;
  onCommit: (value: number) => void;
};

// Keeps the raw text in local state and commits only a finite number, clamped to [min, max],
// so a cleared or partial field ("", "-") is "still typing" rather than a 0/NaN that blocks
// Save, and an out-of-range entry saves as the nearest bound instead of being dropped. On blur
// the field shows the committed value (#763).
function NumberField({ value, min, max, onCommit, ...inputProps }: NumberFieldProps) {
  const [draft, setDraft] = useState(String(value));
  return (
    <input
      {...inputProps}
      type="number"
      min={min}
      max={max}
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(n)) {
          onCommit(Math.min(Math.max(n, min), max ?? Infinity));
        }
      }}
      onBlur={() => setDraft(String(value))}
    />
  );
}

type OptionalNumberFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'onChange' | 'onBlur'
> & {
  value: number | null | undefined;
  onCommit: (value: number | null) => void;
};

// A number a last-set plan may leave blank (#1740): an empty box commits null and any other number
// commits as typed. Text that isn't a number yet ("3e", "-") is still typing and commits nothing: a
// number input reports it as '' with `validity.badInput` set, as collectSpecs reads the length box,
// so it isn't taken for a cleared box. It doesn't clamp: the plan check before a save names a value
// out of range, as the CSV import does.
function OptionalNumberField({ value, onCommit, ...inputProps }: OptionalNumberFieldProps) {
  const shown = (v: number | null | undefined) => (v == null ? '' : String(v));
  const [draft, setDraft] = useState(shown(value));
  return (
    <input
      {...inputProps}
      type="number"
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        if (e.target.validity.badInput) return;
        const n = Number(raw);
        if (raw.trim() === '') onCommit(null);
        else if (Number.isFinite(n)) onCommit(n);
      }}
      onBlur={() => setDraft(shown(value))}
    />
  );
}

/**
 * The headers of a slot's per-week table, one per cell of a week's row. The last-set plan's fields
 * span the whole row beneath it (#1740).
 */
const WEEK_COLUMNS = ['Week', 'Sets', 'Reps', 'AMRAP', 'Increment', 'Warmup %', 'Load %', 'Back-off %', 'Holds Max', 'Last set'] as const;

/**
 * What each of a lift row's fields means (#2909), in the guide beneath the lift's name. Each field
 * names its entry with `aria-describedby`, so the meaning is reachable from the field itself, on a
 * phone too, where a title tooltip doesn't show.
 */
const FIELD_GUIDE = [
  {
    key: 'group',
    term: 'Group',
    meaning: (
      <>
        Lifts of this day with the same letter are done together: two make a{' '}
        <Link href="/glossary#superset">superset</Link>, three or more a circuit. A group&apos;s timing is
        set below the day&apos;s lifts.
      </>
    ),
  },
  {
    key: 'activation',
    term: 'Activation',
    meaning: (
      <>
        A movement you do before the lift&apos;s first set, such as Glute Bridge. Leave it blank for none.
        Typing in a lift that varies by week sets the same movement every week.
      </>
    ),
  },
  {
    key: 'sets-reps',
    term: 'Sets and Reps',
    meaning: <>How many working sets that week, and the reps each set aims for.</>,
  },
  {
    key: 'amrap',
    term: 'AMRAP',
    meaning: (
      <>
        <Link href="/glossary#amrap">As many reps as possible</Link> on the heaviest working set: keep going
        past the target. Meeting the target can raise the training max.
      </>
    ),
  },
  {
    key: 'increment',
    term: 'Increment',
    meaning: (
      <>
        How much the lift&apos;s training max goes up when it earns a raise, in your weight unit. Planned
        weights round to it too.
      </>
    ),
  },
  {
    key: 'warmup',
    term: 'Warmup %',
    // The basis is the program's, so the entry names the one this program uses.
    meaning: (basis: WarmUpBasis) => (
      <>
        The warm-up sets before the working sets: Light, Medium or Heavy, or your own as percent × reps,
        such as 40x5, 50x4, 60x3. In this program each is a percent of{' '}
        {basis === 'training_max' ? 'the training max' : "the top working set's weight"}. Numbers up to 1 are
        fractions with 5, 4, 3… reps, so 0.4,0.5,0.6 is 40×5, 50×4, 60×3. Blank is no warm-up.
      </>
    ),
  },
  {
    key: 'load',
    term: 'Load %',
    meaning: (
      <>
        How heavy the top working set is, as a percent of the lift&apos;s{' '}
        <Link href="/glossary#training-max">training max</Link>. Blank is the whole training max.
      </>
    ),
  },
  {
    key: 'back-off',
    term: 'Back-off %',
    meaning: (
      <>
        How much lighter each set is than the one before, as a percent of the load (on a row whose sets
        climb, how much heavier). 0 keeps every set at one weight. With more sets the most it can be is
        lower, so the last set&apos;s weight stays above zero.
      </>
    ),
  },
  {
    key: 'holds-max',
    term: 'Holds Max',
    meaning: (
      <>
        When ticked, sets logged that week don&apos;t change the lift&apos;s training max, as for a lighter
        second slot of a lift.
      </>
    ),
  },
  {
    key: 'last-set',
    term: 'Last set',
    meaning: (
      <>
        Whether the week&apos;s last working set goes on past its target: Drop adds lighter stages,
        Rest-pause adds stages after a short rest. None ends it as planned. Stages is how many follow the
        set (needed); Stage reps, each stage&apos;s target (blank is as many as possible); Drop %, how
        many percent lighter each stage is than the one before (needed); Stage rest, the seconds before
        each stage (blank is {SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS}); Stage rule, what must reach
        its reps for the training max to go up: First stage is the set itself, before any stage; All
        stages is the set and every stage after it.
      </>
    ),
  },
] as const;

type FieldGuideKey = (typeof FIELD_GUIDE)[number]['key'];

/** The Last set select's options (#1740). Never the bare words "drop set" as a control's name. */
const LAST_SET_STYLES: readonly { value: SetStyle; label: string }[] = [
  { value: 'drop', label: 'Drop' },
  { value: 'rest_pause', label: 'Rest-pause' },
];

/** A week's params with its last-set draft set, or unset for none (#1740). */
function withLastSet(params: WeekParams, draft: LastSetPlanDraft | undefined): WeekParams {
  const { lastSet: _old, ...rest } = params;
  return draft === undefined ? rest : { ...rest, lastSet: draft };
}

/**
 * A draft with a new style (#1740): its stages, stage reps and rule kept, and the field only the
 * old style has dropped, so switching between drop and rest-pause doesn't leave a field the new
 * style refuses.
 */
function withStyle(draft: LastSetPlanDraft | undefined, style: SetStyle): LastSetPlanDraft {
  const { dropPct, restSeconds, ...kept } = draft ?? {};
  return {
    ...kept,
    style,
    ...(style === 'drop' && dropPct != null && { dropPct }),
    ...(style === 'rest_pause' && restSeconds != null && { restSeconds }),
  };
}

/**
 * The editor's message for the first last-set plan that can't be saved (#1740), naming the week,
 * the day as the editor numbers it, and the lift, then core's message, which names the field.
 */
function lastSetError(days: readonly WorkoutDayModel[], label: (lift: string) => string): string | null {
  for (const [dayIdx, day] of days.entries()) {
    for (const inst of day.instances) {
      for (const week of WEEKS) {
        const problem = lastSetDraftProblem(inst.weeks[week].lastSet, inst.lift);
        if (problem !== null) return `Week ${week}, Day ${dayIdx + 1}, ${label(inst.lift)}: ${problem}`;
      }
    }
  }
  return null;
}

/**
 * Why a week's back-off decrement can't be saved, or null when it can (#2858): set i plans
 * `1 - (i - 1) * wtDecrementPct` of the load, so past `1 / (sets - 1)` the last set's weight is
 * below zero, which the API refuses (`WtDecrementWithinSetBound`, rule-83).
 */
function backOffProblem(params: WeekParams): string | null {
  const max = backOffMax(params);
  return max === null ? null : `At most ${max}% with ${params.sets} sets`;
}

/**
 * The largest percent the field takes with the row's sets, when its value is past it, else null.
 * Rounded down to four decimals, so the maximum a message names is one a save accepts: 16.6667%
 * with 7 sets would still be refused, 16.6666% isn't.
 */
function backOffMax({ sets, wtDecrementPct }: WeekParams): number | null {
  if (sets <= 1 || 1 - (sets - 1) * wtDecrementPct >= 0) return null;
  return Math.floor((100 / (sets - 1)) * 1e4) / 1e4;
}

/** The editor's message for the first back-off decrement that can't be saved (#2858). */
function backOffError(days: readonly WorkoutDayModel[], label: (lift: string) => string): string | null {
  for (const [dayIdx, day] of days.entries()) {
    for (const inst of day.instances) {
      for (const week of WEEKS) {
        const params = inst.weeks[week];
        const max = backOffMax(params);
        if (max === null) continue;
        return (
          `Week ${week}, Day ${dayIdx + 1}, ${label(inst.lift)}: Back-off % can be at most ` +
          `${max}% with ${params.sets} sets, or the last set's weight goes below zero.`
        );
      }
    }
  }
  return null;
}

/** A stored fraction as the whole percent the field shows: 0.7 is 70, not 70.00000000000001. */
const percentOf = (share: number | null | undefined): string =>
  share == null ? '' : String(Number((share * 100).toFixed(4)));

/**
 * The group letters a day's slot can pick (#1739). A lift timed work/rest is a group on its own
 * (#2150), so a day of n lifts has room for n groups, from A. A stored letter past them, such as one
 * an import wrote, stays listed.
 */
function groupLetters(lifts: number, stored: readonly string[]): string[] {
  const letters = Array.from({ length: lifts }, (_, i) => String.fromCharCode(65 + i));
  return [...letters, ...new Set(stored.filter((g) => g !== '' && !letters.includes(g)))];
}

/** The group select's value for a slot whose weeks have different groups, which a spec file can give. */
const GROUP_VARIES = 'varies';

/** A slot's groups, one per week, '' for none (#1739). */
const weekGroups = (inst: LiftInstance): string[] => WEEKS.map((w) => inst.weeks[w].group ?? '');

/** The slot's one group, '' for none, or {@link GROUP_VARIES} when its weeks differ (#1739). */
function slotGroup(inst: LiftInstance): string {
  const [first = '', ...rest] = weekGroups(inst);
  return rest.every((g) => g === first) ? first : GROUP_VARIES;
}

/**
 * The slot's one activation movement, '' for none, or null when its weeks name different ones,
 * which a spec file can give (#973).
 */
function slotActivation(inst: LiftInstance): string | null {
  const [first = '', ...rest] = WEEKS.map((w) => inst.weeks[w].activation);
  return rest.every((a) => a === first) ? first : null;
}

/**
 * A week's params with `group` set, or unset for '' (#1739). The slot takes the timing of the group
 * it joins, from `timing`, the timing its other members have that week (#2064): a timing kept from
 * its old group would make the group's rows disagree, and the API refuses that.
 */
function withGroup(params: WeekParams, group: string, timing: GroupTimingDraft | undefined): WeekParams {
  if (params.group === group) return params;
  const { group: _old, groupTiming: _oldTiming, ...rest } = params;
  if (group === '') return rest;
  return timing === undefined ? { ...rest, group } : { ...rest, group, groupTiming: timing };
}

/** The timing the slots of `day` other than `instId` in `group` have on `week`, if any (#2064). */
function memberTiming(day: WorkoutDayModel, instId: string, week: EditableWeek, group: string): GroupTimingDraft | undefined {
  if (group === '') return undefined;
  return day.instances.find((other) => other.id !== instId && other.weeks[week].group === group)?.weeks[week].groupTiming;
}

/** The Timing select's value for a group whose slots or weeks give different timings (#2067). */
const TIMING_VARIES = 'varies';

/**
 * The letters of `day`'s slots, in order (#2067): the groups a Timing select is shown for. A letter
 * no two slots share on any week is `lone` (#2150): one lift, which only a work/rest timing may
 * time. Counted per week, so a slot whose group differs by week (from a spec file) still counts
 * toward each letter it holds.
 */
function dayGroups(day: WorkoutDayModel): { group: string; lone: boolean }[] {
  const shared = new Set<string>();
  const all = new Set<string>();
  for (const w of WEEKS) {
    const counts = new Map<string, number>();
    for (const inst of day.instances) {
      const group = inst.weeks[w].group;
      if (group) counts.set(group, (counts.get(group) ?? 0) + 1);
    }
    for (const [group, n] of counts) {
      all.add(group);
      if (n > 1) shared.add(group);
    }
  }
  return [...all].sort().map((group) => ({ group, lone: !shared.has(group) }));
}

/** Every week's timing draft of the slots of `day` in `group`, '' standing for none (#2067). */
function groupDrafts(day: WorkoutDayModel, group: string): (GroupTimingDraft | '')[] {
  return day.instances.flatMap((inst) =>
    WEEKS.flatMap((w) => (inst.weeks[w].group === group ? [inst.weeks[w].groupTiming ?? ''] : [])),
  );
}

/** The group's one timing draft, undefined for none, or {@link TIMING_VARIES} when its rows differ. */
function groupTimingOf(day: WorkoutDayModel, group: string): GroupTimingDraft | undefined | typeof TIMING_VARIES {
  // A key in a fixed field order, so two equal drafts built in different orders still match.
  const keyOf = (d: GroupTimingDraft | '') => {
    if (d === '') return '';
    if (d.kind === 'workrest') return `${d.kind}|${d.workSeconds ?? ''}|${d.restSeconds ?? ''}|${d.rounds ?? ''}`;
    return `${d.kind}|${d.seconds ?? ''}|${d.kind === 'interval' ? d.rounds ?? '' : ''}`;
  };
  const [first = '', ...rest] = groupDrafts(day, group);
  const key = keyOf(first);
  if (!rest.every((d) => keyOf(d) === key)) return TIMING_VARIES;
  return first === '' ? undefined : first;
}

/**
 * A cap typed in minutes, as whole seconds (#2067). A value outside 1 to 60 minutes is kept
 * unrounded, so Save refuses it instead of rounding 0.995 up into range.
 */
function capSeconds(minutes: number): number {
  const seconds = minutes * 60;
  const { MIN_CAP_SECONDS, MAX_CAP_SECONDS } = GROUP_TIMING_LIMITS;
  return seconds < MIN_CAP_SECONDS || seconds > MAX_CAP_SECONDS ? seconds : Math.round(seconds);
}

/** A work/rest timing's three boxes (#2150): its label, bound and the end of its accessible name. */
const WORK_REST_FIELDS = [
  { field: 'workSeconds', label: 'Work', unit: 'seconds, ', max: GROUP_TIMING_LIMITS.MAX_INTERVAL_SECONDS, aria: 'work seconds' },
  { field: 'restSeconds', label: 'Rest', unit: 'seconds, ', max: GROUP_TIMING_LIMITS.MAX_INTERVAL_SECONDS, aria: 'rest seconds' },
  { field: 'rounds', label: 'Rounds', unit: '', max: GROUP_TIMING_LIMITS.MAX_ROUNDS, aria: 'rounds' },
] as const;

/** An interval (#2067) or work/rest (#2150) draft with one number set, or unset for a cleared box. */
function withTimingNumber<
  T extends Extract<GroupTimingDraft, { kind: 'interval' | 'workrest' }>,
  K extends Exclude<keyof T, 'kind'>,
>(timing: T, field: K, value: number | null): Omit<T, K> | (Omit<T, K> & Record<K, number>) {
  const { [field]: _old, ...rest } = timing;
  return value === null ? rest : { ...rest, [field]: value };
}

/**
 * A new timing of `kind`, at the values the proposals' examples use: a 15-minute cap, 60 s x 10,
 * and a Tabata's 20 s on, 10 s off, 8 rounds (#2150).
 */
function freshTiming(kind: GroupTimingDraft['kind']): GroupTimingDraft {
  if (kind === 'cap') return { kind, seconds: 900 };
  if (kind === 'workrest') return { kind, workSeconds: 20, restSeconds: 10, rounds: 8 };
  return { kind, seconds: 60, rounds: 10 };
}

/**
 * The editor's message for the first group timing that can't be saved (#2067), naming the day and
 * group, then the problem. Every grouped row's draft is checked, so none reaches a save unchecked.
 */
function groupTimingError(days: readonly WorkoutDayModel[]): string | null {
  for (const [dayIdx, day] of days.entries()) {
    for (const inst of day.instances) {
      for (const week of WEEKS) {
        const { group, groupTiming } = inst.weeks[week];
        const problem = group === undefined ? null : groupTimingDraftProblem(groupTiming);
        if (problem !== null) return `Day ${dayIdx + 1}, group ${group}: ${problem}.`;
      }
    }
  }
  return null;
}

/**
 * The editor's own message for a group with one lift on a day of a week (#1739), naming the day
 * as the editor numbers it. Core's `singletonGroups` finds them, but its message names a spec
 * file's offset, and a production server action hides the API's message.
 */
function loneGroupError(days: readonly WorkoutDayModel[]): string | null {
  const rows = days.flatMap((day, dayIdx) =>
    day.instances.flatMap((inst) =>
      WEEKS.map((week) => {
        const { group, groupTiming } = inst.weeks[week];
        return { week, offset: dayIdx, group, groupTiming };
      }),
    ),
  );
  // A work/rest timing keeps a group of one (#2150), so the message says how to keep the letter.
  const [lone] = singletonGroups(rows);
  if (!lone) return null;
  return (
    `Week ${lone.week}, Day ${lone.offset + 1}: group ${lone.group} has only one lift. ` +
    'A group needs two or more: two make a superset, three or more a circuit. ' +
    'One lift on its own can be timed work/rest.'
  );
}

type LoadPctFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'min' | 'max' | 'onChange' | 'onBlur'
> & {
  value: number | null | undefined;
  onCommit: (value: number | null) => void;
};

// A row's load percentage (#1526), edited as a percent and stored as a fraction. Blank is no load
// percentage: the row plans from the whole max. Like NumberField it clamps, to the API's
// LOAD_PCT_MIN–LOAD_PCT_MAX, and leaves partial text ("-") uncommitted.
function LoadPctField({ value, onCommit, ...inputProps }: LoadPctFieldProps) {
  const [draft, setDraft] = useState(percentOf(value));
  return (
    <input
      {...inputProps}
      type="number"
      min={LOAD_PCT_MIN * 100}
      max={LOAD_PCT_MAX * 100}
      placeholder="100"
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Number(raw);
        if (raw.trim() === '') onCommit(null);
        else if (Number.isFinite(n)) onCommit(Math.min(Math.max(n / 100, LOAD_PCT_MIN), LOAD_PCT_MAX));
      }}
      onBlur={() => setDraft(percentOf(value))}
    />
  );
}

type BackOffFieldProps = Omit<
  InputHTMLAttributes<HTMLInputElement>,
  'type' | 'value' | 'min' | 'max' | 'onChange' | 'onBlur'
> & {
  value: number;
  onCommit: (value: number) => void;
};

// A row's back-off decrement (#2858), edited as a percent and stored as a fraction: how much of the
// load each set drops from the one before. Like NumberField it clamps, to the API's 0–100%, and a
// cleared or partial entry commits nothing and shows the stored value again on blur. The bound that
// depends on the row's sets is checked before a save instead, as Sets can change after it.
function BackOffField({ value, onCommit, ...inputProps }: BackOffFieldProps) {
  const [draft, setDraft] = useState(percentOf(value));
  return (
    <input
      {...inputProps}
      type="number"
      min={0}
      max={100}
      step="any"
      value={draft}
      onChange={(e) => {
        const raw = e.target.value;
        setDraft(raw);
        const n = Number(raw);
        if (raw.trim() !== '' && Number.isFinite(n)) onCommit(Math.min(Math.max(n / 100, 0), 1));
      }}
      onBlur={() => setDraft(percentOf(value))}
    />
  );
}

export default function ProgramEditor({
  mode,
  existing,
  baseTemplateId,
  activeProgram: _activeProgram,
  defaultWeightIncrement,
  complexes = [],
  volumeInputs,
  customPrograms = [],
  onSaved,
  onCancel,
}: Props) {
  const router = useRouter();
  // Element ids for the back-off field's notes. Slot ids come from a counter that differs between
  // the server render and the client's, so ids built from them don't match on hydration (#2858).
  const idPrefix = useId();
  // A row naming a complex shows the complex's name; one deleted since shows as such.
  const complexNames = new Map((complexes ?? []).map((c) => [c.id, c.name]));
  const complexLabel = (lift: string): string => {
    const id = complexIdOf(lift);
    if (id === undefined) return lift;
    if (complexes === null) return 'Complex (couldn’t load)';
    return complexNames.get(id) ?? 'Deleted complex';
  };
  // A row is named by the lift it stores, not the spelling it was stored as (#2843): a sheet's
  // abbreviation (`Bench P.`) or a catalog id shows the catalog name, and a custom lift's id its
  // name. Display only; the row still saves its stored `lift`, so slots kept apart stay apart (#1135).
  const customLifts = volumeInputs?.customLifts ?? [];
  const liftLabel = (lift: string): string => {
    if (complexIdOf(lift) !== undefined) return complexLabel(lift);
    const { builtIn, custom } = lookupLift(lift, customLifts);
    return custom?.name ?? builtIn?.name ?? lift;
  };
  const [isPending, startTransition] = useTransition();
  const [error, setError] = useState<string | null>(null);
  // Seeds new instances (custom programs only — see docs/standards/training-max-precision.md).
  // Clone templates carry their own per-lift increments via templateSeedSpecs; this is the
  // fallback for lifts added by hand.
  const increment = defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT;

  const [name, setName] = useState(
    mode === 'edit'
      ? (existing?.name ?? '')
      : mode === 'clone'
        ? // A built-in template has no `existing`; its copy is named after it, not " (copy)" (#976).
          `${existing?.name ?? catalogProgramFor(baseTemplateId ?? '')?.name ?? ''} (copy)`.trim()
        : '',
  );
  const [description, setDescription] = useState(
    mode === 'edit' ? (existing?.description ?? '') : '',
  );
  // The macrocycle length in weeks (#1552), as typed. Blank runs one block of the weeks below.
  const [lengthWeeks, setLengthWeeks] = useState(
    existing?.lengthWeeks != null ? String(existing.lengthWeeks) : '',
  );
  // A number input reports text it can't parse as '' (blank), so the input's own validity says
  // whether a blank value is really blank.
  const lengthInput = useRef<HTMLInputElement>(null);
  // The rows the editor starts from. Load an existing program's specs whenever they are provided,
  // regardless of mode — so a future "clone an existing custom program" flow (which would pass
  // `existing` under mode="clone") starts from the source specs instead of empty.
  const [seedSpecs] = useState(() =>
    existing?.specs && existing.specs.length > 0
      ? existing.specs
      : mode === 'clone' && baseTemplateId ? templateSeedSpecs(baseTemplateId) : [],
  );
  // What the program's warm-up percentages are of (#2697), one value for every row: the seed rows',
  // so a save sends the same basis on a row the lifter added, which the API would otherwise refuse.
  const [warmUpBasis] = useState<WarmUpBasis>(() => seedSpecs[0]?.warmUpBasis ?? 'top_set');

  const [days, setDays] = useState<WorkoutDayModel[]>(() => {
    const seeded = daysFromSpecs(seedSpecs);
    if (seeded.length > 0) return seeded;
    // New program (or a clone of a template with no registered builder): start
    // with one empty day so there is somewhere to add the first exercise.
    return [{ id: uid(), instances: [] }];
  });

  // Live weekly set counts for the days as edited (#1018). Read straight from the days, not
  // through specsFromDays, which checks each last-set plan and throws on one still being typed.
  // A complex's round is a set of each of its lifts (#1818, #2082). A complex that couldn't load,
  // or was deleted, goes by its label, so "No muscle assigned" lists it as the day does, not by its id.
  const volumeSpecs = useMemo(
    () =>
      expandComplexSlots(
        days.flatMap((day) =>
          day.instances.flatMap((inst) => WEEKS.map((week) => ({ week, lift: inst.lift, sets: inst.weeks[week].sets }))),
        ),
        (id) => complexes?.find((c) => c.id === id)?.components.map((c) => c.lift),
      ).map((slot) => ({ ...slot, lift: complexLabel(slot.lift) })),
    // complexLabel reads only `complexes`.
    [days, complexes],
  );

  function addDay() {
    setDays((prev) => (prev.length >= MAX_DAYS ? prev : [...prev, { id: uid(), instances: [] }]));
  }

  function removeDay(dayId: string) {
    setDays((prev) => prev.filter((d) => d.id !== dayId));
  }

  function addInstance(dayId: string, lift: string) {
    if (!lift) return;
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : d.instances.length >= MAX_INSTANCES_PER_DAY
            ? d
            : { ...d, instances: [...d.instances, { id: uid(), lift, weeks: defaultWeeks(increment), modifications: [] }] },
      ),
    );
  }

  // The modifications each lift in the program has (#1155), for the slots' "Starts with" boxes.
  // Fetched in the browser like the logger's. A failed fetch shows no boxes and logs; the slot's
  // saved list is untouched, since the editor only sends what it holds.
  const [modificationsByLift, setModificationsByLift] = useState<ReadonlyMap<string, LiftModificationResponse[]>>(
    new Map(),
  );
  // A complex slot has no modifications of its own, so it isn't asked about.
  const liftsKey = [
    ...new Set(days.flatMap((d) => d.instances.map((i) => i.lift)).filter((l) => complexIdOf(l) === undefined)),
  ]
    .sort()
    .join('\n');
  useEffect(() => {
    if (liftsKey === '') return;
    let cancelled = false;
    fetchLiftModificationsByLift(liftsKey.split('\n'))
      .then((byLift) => {
        if (!cancelled) setModificationsByLift(new Map(Object.entries(byLift)));
      })
      .catch((err) => logClientError('fetchLiftModificationsByLift', err, { program: existing?.id }));
    return () => {
      cancelled = true;
    };
  }, [liftsKey, existing?.id]);

  function toggleStartOn(dayId: string, instId: string, modificationId: string) {
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : {
              ...d,
              instances: d.instances.map((inst) =>
                inst.id !== instId
                  ? inst
                  : {
                      ...inst,
                      modifications: inst.modifications.includes(modificationId)
                        ? inst.modifications.filter((m) => m !== modificationId)
                        : [...inst.modifications, modificationId],
                    },
              ),
            },
      ),
    );
  }

  // A slot's activation movement (#973): one name, or none, on all three weeks.
  function setInstanceActivation(dayId: string, instId: string, activation: string) {
    for (const week of WEEKS) updateInstanceWeek(dayId, instId, week, 'activation', activation);
  }

  // A slot's group on its day (#1739): one letter, or none, on all three weeks.
  function setInstanceGroup(dayId: string, instId: string, group: string) {
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : {
              ...d,
              instances: d.instances.map((inst) =>
                inst.id !== instId
                  ? inst
                  : {
                      ...inst,
                      weeks: {
                        1: withGroup(inst.weeks[1], group, memberTiming(d, inst.id, 1, group)),
                        2: withGroup(inst.weeks[2], group, memberTiming(d, inst.id, 2, group)),
                        3: withGroup(inst.weeks[3], group, memberTiming(d, inst.id, 3, group)),
                      },
                    },
              ),
            },
      ),
    );
  }

  // A group's timing on its day (#2067): the same draft on every week of every slot in the group;
  // undefined is none.
  function setGroupTiming(dayId: string, group: string, timing: GroupTimingDraft | undefined) {
    const withTiming = (params: WeekParams): WeekParams => {
      if (params.group !== group) return params;
      const { groupTiming: _old, ...rest } = params;
      return timing === undefined ? rest : { ...rest, groupTiming: timing };
    };
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : {
              ...d,
              instances: d.instances.map((inst) => ({
                ...inst,
                weeks: { 1: withTiming(inst.weeks[1]), 2: withTiming(inst.weeks[2]), 3: withTiming(inst.weeks[3]) },
              })),
            },
      ),
    );
  }

  // A week's last-set plan (#1740), as it's edited; undefined is none.
  function setLastSet(dayId: string, instId: string, week: EditableWeek, draft: LastSetPlanDraft | undefined) {
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : {
              ...d,
              instances: d.instances.map((inst) =>
                inst.id !== instId
                  ? inst
                  : { ...inst, weeks: { ...inst.weeks, [week]: withLastSet(inst.weeks[week], draft) } },
              ),
            },
      ),
    );
  }

  function removeInstance(dayId: string, instId: string) {
    setDays((prev) =>
      prev.map((d) => (d.id !== dayId ? d : { ...d, instances: d.instances.filter((i) => i.id !== instId) })),
    );
  }

  function updateInstanceWeek<K extends keyof WeekParams>(
    dayId: string,
    instId: string,
    week: EditableWeek,
    field: K,
    value: WeekParams[K],
  ) {
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : {
              ...d,
              instances: d.instances.map((inst) =>
                inst.id !== instId
                  ? inst
                  : {
                      ...inst,
                      weeks: { ...inst.weeks, [week]: { ...inst.weeks[week], [field]: value } },
                    },
              ),
            },
      ),
    );
  }

  // ---- Proposed additions (#2846, #2854) ----------------------------------------------------
  // The lifter's list of lifts they might add to a program. Its own changes are kept at once by
  // the section; a promote or a move changes the program, so it's staged here and applied to the
  // list after a successful save.
  const openProgramId = mode === 'edit' ? (existing?.id ?? null) : null;
  // Undefined while loading, null when the list couldn't be read.
  const [proposed, setProposed] = useState<ProposedAdditionResponse[] | null | undefined>(undefined);
  // A promoted entry's id, and the row it added.
  const [promotes, setPromotes] = useState<ReadonlyMap<string, { dayId: string; instId: string }>>(new Map());
  const [moves, setMoves] = useState<readonly StagedMoveRow[]>([]);
  // The last promote, move or undo, for the list's status region (screen readers).
  const [announcement, setAnnouncement] = useState('');
  // A save that stood while the list update after it failed: what went wrong, what's left of the
  // update, and what the save would have done next.
  const [listFailure, setListFailure] = useState<
    { message: string; programId: string; plan: ListPlan; finish: () => void } | null
  >(null);
  // While a save runs or its list update failed, the list's own controls wait.
  const listLocked = isPending || listFailure !== null;
  const loadSeq = useRef(0);

  function loadProposed() {
    const seq = ++loadSeq.current;
    setProposed(undefined);
    // Only the latest read lands, so an older one finishing late can't overwrite it.
    fetchProposedAdditions().then(
      (entries) => {
        if (seq === loadSeq.current) setProposed(entries);
      },
      (err: unknown) => {
        logClientError('fetchProposedAdditions', err, { program: openProgramId });
        if (seq === loadSeq.current) setProposed(null);
      },
    );
  }
  // Read once when the editor opens; a different program remounts it.
  useEffect(loadProposed, []);

  const offsets = dayOffsets(days);
  // An entry names a day by the offset it was saved at, plus one. Each loaded day keeps the offset
  // it was loaded with, so the entry finds its day even after days are emptied, removed or added.
  const dayIndexOfEntry = (day: number) => days.findIndex((d) => d.offset === day - 1);
  // A day with no lifts isn't saved, so saving removes it; the list says so before the lifter saves.
  const dayLabelAt = (idx: number, warn: boolean): string => {
    if (idx < 0) return 'a removed day';
    const emptied = warn && days[idx]?.instances.length === 0;
    return `Day ${idx + 1}${emptied ? ' (no lifts left, so saving removes this day)' : ''}`;
  };
  /** A stored day (offset + 1) as the editor numbers it. */
  const dayLabelOf = (day: number, warn = false) => dayLabelAt(dayIndexOfEntry(day), warn);
  const dayLabelById = (dayId: string, warn = false) => dayLabelAt(days.findIndex((d) => d.id === dayId), warn);
  const programNames = new Map(customPrograms.map((p) => [p.id, p.name]));
  if (openProgramId !== null) programNames.set(openProgramId, existing?.name ?? '');
  const liftChoices: Choice<string>[] = useMemo(() => proposedLiftChoices(ALL_LIFTS, customLifts), [customLifts]);
  const orderedProposed = useMemo(
    () => (proposed === null ? null : orderProposedAdditions(proposed ?? [], openProgramId)),
    [proposed, openProgramId],
  );
  // The list holds at most MAX_ENTRIES, counting the moves waiting for a save.
  const listFull =
    Array.isArray(proposed) && proposed.length + moves.length >= PROPOSED_ADDITION_LIMITS.MAX_ENTRIES;
  // The days the API knows: the saved program's, which an entry's day must be one of.
  const savedDays: Choice<number>[] = savedProgramDays(existing?.specs ?? []).map((day) => ({
    value: day,
    label: dayLabelOf(day),
  }));
  const placeOfEntry = (entry: ProposedAdditionResponse): string => {
    if (entry.programId === null) return 'No program';
    const name = programNames.get(entry.programId) ?? 'A deleted program';
    if (entry.day === null) return name;
    return `${name}, ${entry.programId === openProgramId ? dayLabelOf(entry.day, true) : `Day ${entry.day}`}`;
  };

  function promote(entry: ProposedAdditionResponse, dayId: string) {
    const day = days.find((d) => d.id === dayId);
    if (!day || day.instances.length >= MAX_INSTANCES_PER_DAY) return;
    const instId = uid();
    setDays((prev) =>
      prev.map((d) =>
        d.id !== dayId
          ? d
          : { ...d, instances: [...d.instances, { id: instId, lift: entry.lift, weeks: defaultWeeks(increment), modifications: [] }] },
      ),
    );
    setPromotes((prev) => new Map(prev).set(entry.id, { dayId, instId }));
    setAnnouncement(`${entry.liftName} added to ${dayLabelById(dayId)}; it leaves the list when you save the program.`);
  }

  function undoPromote(entryId: string) {
    const staged = promotes.get(entryId);
    if (staged) removeInstance(staged.dayId, staged.instId);
    setPromotes((prev) => {
      const next = new Map(prev);
      next.delete(entryId);
      return next;
    });
    const entry = proposed?.find((e) => e.id === entryId);
    if (entry) setAnnouncement(`Undone: ${entry.liftName} stays on the list and out of the program.`);
  }

  // "Move to proposed additions" on a row: out of every week now, onto the list after the save.
  // A row a promote added goes back to being the entry it came from.
  function moveToProposed(dayId: string, instId: string) {
    const fromPromote = [...promotes].find(([, p]) => p.instId === instId);
    if (fromPromote) {
      undoPromote(fromPromote[0]);
      return;
    }
    const day = days.find((d) => d.id === dayId);
    const index = day?.instances.findIndex((i) => i.id === instId) ?? -1;
    if (!day || index < 0 || listFull) return;
    setMoves((prev) => [...prev, { dayId, index, inst: day.instances[index] }]);
    removeInstance(dayId, instId);
    setAnnouncement(
      `${liftLabel(day.instances[index].lift)} is out of every week and moves to proposed additions when you save the program.`,
    );
  }

  function undoMove(instId: string) {
    const move = moves.find((m) => m.inst.id === instId);
    // A move whose day was removed since has nowhere to go back to, so it stays staged.
    if (!move || !days.some((d) => d.id === move.dayId)) return;
    setDays((prev) =>
      prev.map((d) => {
        if (d.id !== move.dayId) return d;
        const instances = [...d.instances];
        instances.splice(Math.min(move.index, instances.length), 0, move.inst);
        return { ...d, instances };
      }),
    );
    setMoves((prev) => prev.filter((m) => m !== move));
    setAnnouncement(`Undone: ${liftLabel(move.inst.lift)} is back in ${dayLabelById(move.dayId)}.`);
  }

  /**
   * What the save just made does to the list, worked out from the editor as it was saved. The
   * staged promotes and moves are now part of the saved program, so they leave the staging.
   */
  function planListChanges(): ListPlan {
    const rows = new Set(days.flatMap((d) => d.instances.map((i) => i.id)));
    // Each loaded day's offset, and the offset the save gave it: null for a day removed, or left
    // with no lifts, which isn't saved.
    const savedOffsetOf = new Map<number, number | null>();
    for (const s of existing?.specs ?? []) savedOffsetOf.set(s.offset, null);
    days.forEach((d, idx) => {
      if (d.offset !== undefined && savedOffsetOf.has(d.offset)) savedOffsetOf.set(d.offset, offsets[idx] ?? null);
    });
    const daysChanged = [...savedOffsetOf].some(([loaded, saved]) => loaded !== saved);
    const plan: ListPlan = {
      // A promoted row removed before the save leaves its entry on the list.
      deletes: [...promotes].filter(([, p]) => rows.has(p.instId)).map(([id]) => id),
      creates: moves.map((m) => {
        const offset = offsets[days.findIndex((d) => d.id === m.dayId)] ?? null;
        return { lift: m.inst.lift, day: offset === null ? null : offset + 1 };
      }),
      // Only a save that moved or dropped a loaded day leaves entries to fix.
      fixes: daysChanged ? null : [],
      entries: Array.isArray(proposed) ? proposed : null,
      savedOffsetOf,
    };
    setPromotes(new Map());
    setMoves([]);
    return plan;
  }

  /**
   * Carries out a list plan for the saved program. Returns what the lifter is told when part of it
   * failed, and the part left for a retry, or null when all of it landed.
   */
  async function runListPlan(programId: string, plan: ListPlan): Promise<{ message: string; plan: ListPlan } | null> {
    let failure: string | null = null;
    const fail = (op: string, err: unknown, action: string, ctx: Record<string, string> = {}) => {
      logClientError(op, err, { program: programId, ...ctx });
      failure ??= proposedAdditionError(err, action);
    };

    const deleted = await Promise.allSettled(plan.deletes.map((id) => deleteProposedAddition(id)));
    const gone = new Set(plan.deletes.filter((_, i) => deleted[i]?.status === 'fulfilled'));
    deleted.forEach((r, i) => {
      if (r.status === 'rejected') fail('deleteProposedAddition', r.reason, 'remove a promoted lift from the list', { entry: plan.deletes[i] ?? '' });
    });
    if (gone.size > 0) setProposed((prev) => prev?.filter((e) => !gone.has(e.id)));

    const created = await Promise.allSettled(plan.creates.map((c) => createProposedAddition({ ...c, programId })));
    const added = created.flatMap((r) => (r.status === 'fulfilled' ? [r.value] : []));
    created.forEach((r) => {
      if (r.status === 'rejected') fail('createProposedAddition', r.reason, 'add a moved lift to the list');
    });
    if (added.length > 0) setProposed((prev) => (prev ? [...prev, ...added] : prev));

    // An entry naming a day the save moved follows it; one naming a day the save dropped keeps the
    // program and loses the day, as when a program is deleted.
    let fixes = plan.fixes;
    if (fixes === null) {
      let entries = plan.entries;
      if (entries === null) {
        try {
          const read = await fetchProposedAdditions();
          setProposed(read);
          entries = read;
        } catch (err) {
          fail('fetchProposedAdditions', err, 'check the lifts naming a day this save changed');
        }
      }
      if (entries !== null) fixes = dayFixes(entries, programId, plan.savedOffsetOf, gone);
    }
    let fixesLeft: readonly DayFix[] | null = null;
    if (fixes !== null) {
      const list = fixes;
      const fixed = await Promise.allSettled(list.map((f) => updateProposedAddition(f.id, { day: f.day })));
      const updated = new Map(fixed.flatMap((r) => (r.status === 'fulfilled' ? [[r.value.id, r.value] as const] : [])));
      // A fix for an entry removed on another device (404) is dropped, with the entry, so a retry
      // doesn't repeat it. (A delete already treats a 404 as done.)
      const missing = (r: PromiseSettledResult<unknown> | undefined) => r?.status === 'rejected' && proposedAdditionGone(r.reason);
      const removed = new Set(list.filter((_, i) => missing(fixed[i])).map((f) => f.id));
      fixed.forEach((r, i) => {
        if (r.status === 'rejected' && !missing(r)) fail('updateProposedAddition', r.reason, 'update the day of a lift whose day this save changed', { entry: list[i]?.id ?? '' });
      });
      if (updated.size > 0) setProposed((prev) => prev?.map((e) => updated.get(e.id) ?? e));
      if (removed.size > 0) setProposed((prev) => prev?.filter((e) => !removed.has(e.id)));
      fixesLeft = list.filter((_, i) => fixed[i]?.status === 'rejected' && !missing(fixed[i]));
    }

    if (failure === null) return null;
    return {
      message: failure,
      plan: {
        deletes: plan.deletes.filter((id) => !gone.has(id)),
        creates: plan.creates.filter((_, i) => created[i]?.status === 'rejected'),
        fixes: fixesLeft,
        entries: null,
        savedOffsetOf: plan.savedOffsetOf,
      },
    };
  }

  /** After a save: update the list, then `finish`, or say the list failed and offer a retry. */
  async function afterSave(programId: string, finish: () => void) {
    const left = await runListPlan(programId, planListChanges());
    if (left === null) finish();
    else setListFailure({ ...left, programId, finish });
  }

  function retryListChanges() {
    if (!listFailure) return;
    const { programId, plan, finish } = listFailure;
    startTransition(async () => {
      const left = await runListPlan(programId, plan);
      if (left === null) {
        setListFailure(null);
        finish();
      } else {
        setListFailure({ ...left, programId, finish });
      }
    });
  }

  // Validates name, length + at least one exercise and returns the spec rows and length, or null
  // (with an error set) when invalid. Uniqueness of (week, offset, lift, order)
  // is guaranteed by construction — offsets strictly increase across days and
  // order is the within-day position — so no duplicate-key guard is needed here.
  function collectSpecs(): { specs: CustomProgramSpecRow[]; length: number | null } | null {
    if (!name.trim()) {
      setError('Name is required.');
      return null;
    }
    const length = lengthWeeks.trim() === '' ? null : Number(lengthWeeks);
    if (
      lengthInput.current?.validity.badInput ||
      (length !== null &&
        !(Number.isInteger(length) && length >= CUSTOM_PROGRAM_LENGTH_MIN && length <= CUSTOM_PROGRAM_LENGTH_MAX))
    ) {
      setError(
        `Macrocycle length must be a whole number of weeks from ${CUSTOM_PROGRAM_LENGTH_MIN} to ${CUSTOM_PROGRAM_LENGTH_MAX}.`,
      );
      return null;
    }
    // Before the days are flattened: a last-set draft that can't be saved is refused here, never
    // sent as no plan (#1740).
    const lastSet = lastSetError(days, liftLabel);
    if (lastSet !== null) {
      setError(lastSet);
      return null;
    }
    // A back-off decrement past its bound for the row's sets, which the API refuses (#2858).
    const backOff = backOffError(days, liftLabel);
    if (backOff !== null) {
      setError(backOff);
      return null;
    }
    // And a group timing with a blank or out-of-bounds number, never sent as none (#2067).
    const timing = groupTimingError(days);
    if (timing !== null) {
      setError(timing);
      return null;
    }
    const specs = specsFromDays(days, warmUpBasis);
    if (specs.length === 0) {
      setError('Add at least one lift to a workout day.');
      return null;
    }
    const block = baseSpecMesocycleWeeks(specs);
    if (length !== null && length < block) {
      setError(`Macrocycle length can't be shorter than the ${block} weeks below.`);
      return null;
    }
    const loneGroup = loneGroupError(days);
    if (loneGroup !== null) {
      setError(loneGroup);
      return null;
    }
    setError(null);
    return { specs, length };
  }

  async function persist({ specs, length }: { specs: CustomProgramSpecRow[]; length: number | null }): Promise<CustomProgramResponse> {
    if (mode === 'edit' && existing) {
      return updateCustomProgram(existing.id, {
        name: name.trim(),
        description: description.trim() || undefined,
        // Null clears a stored length.
        lengthWeeks: length,
        specs,
      });
    }
    return createCustomProgram({
      name: name.trim(),
      description: description.trim() || undefined,
      baseTemplate: baseTemplateId,
      ...(length !== null && { lengthWeeks: length }),
      specs,
    });
  }

  function handleSave() {
    const specs = collectSpecs();
    if (!specs) return;
    startTransition(async () => {
      try {
        const saved = await persist(specs);
        // A change in the workout count (a new length, or weeks added to or removed from the
        // block) moves the current macrocycle's end, so its scheduled days are re-dated, as
        // saving a schedule does (#1552). The save stands if the re-date fails.
        if (mode === 'edit' && existing && workoutCount(saved) !== workoutCount(existing)) {
          try {
            await redateMacrocycle(saved.id, localToday());
          } catch (err) {
            logClientError('redateMacrocycle', err, { program: saved.id });
          }
        }
        await afterSave(saved.id, () => onSaved(saved.id));
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to save program.');
      }
    });
  }

  function switchTo(programId: string) {
    startTransition(async () => {
      try {
        const result = await switchProgram(programId);
        router.push(`/macrocycle/${result.macrocycleNum}`);
        router.refresh();
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to save or switch program.');
      }
    });
  }

  function handleSaveAndSwitch() {
    const specs = collectSpecs();
    if (!specs) return;
    startTransition(async () => {
      let saved: CustomProgramResponse;
      try {
        saved = await persist(specs);
      } catch (e) {
        setError(e instanceof Error ? e.message : 'Failed to save or switch program.');
        return;
      }
      await afterSave(saved.id, () => switchTo(saved.id));
    });
  }

  return (
    <div className={styles.editorForm}>
      <div className={styles.formField}>
        <label className={styles.formLabel} htmlFor="prog-name">Program Name</label>
        <input
          id="prog-name"
          className={styles.formInput}
          value={name}
          onChange={(e) => setName(e.target.value)}
          placeholder="e.g. My Custom 5/3/1"
        />
      </div>

      <div className={styles.formField}>
        <label className={styles.formLabel} htmlFor="prog-desc">Description (optional)</label>
        <textarea
          id="prog-desc"
          className={styles.formTextarea}
          value={description}
          onChange={(e) => setDescription(e.target.value)}
          placeholder="Describe your program…"
        />
      </div>

      <div className={styles.formField}>
        <label className={styles.formLabel} htmlFor="prog-length">Macrocycle length in weeks (optional)</label>
        <p className={styles.infoText} id="prog-length-help">
          The {WEEKS.length} weeks below repeat until the macrocycle ends. Leave blank to run them once.
        </p>
        <input
          id="prog-length"
          className={styles.formInput}
          type="number"
          inputMode="numeric"
          min={CUSTOM_PROGRAM_LENGTH_MIN}
          max={CUSTOM_PROGRAM_LENGTH_MAX}
          step={1}
          ref={lengthInput}
          value={lengthWeeks}
          onChange={(e) => setLengthWeeks(e.target.value)}
          aria-describedby="prog-length-help"
        />
      </div>

      <div className={styles.formField}>
        <p className={styles.formLabel}>Workout Days</p>
        <p className={styles.infoText}>
          Group lifts into workout days. Add a lift to more than one day to train it
          multiple times in a week.
        </p>

        {days.map((day, dayIdx) => {
          const n = dayIdx + 1;
          return (
            <div key={day.id} className={styles.dayCard} role="group" aria-label={`Day ${n}`}>
              <div className={styles.dayHeader}>
                <span className={styles.dayTitle}>Day {n}</span>
                <button
                  type="button"
                  className={styles.btnDanger}
                  aria-label={`Remove Day ${n}`}
                  onClick={() => removeDay(day.id)}
                >
                  Remove Day
                </button>
              </div>

              {day.instances.length === 0 ? (
                <p className={styles.infoText}>No lifts yet — add one below.</p>
              ) : (
                day.instances.map((inst, i) => {
                  const guideId = (key: FieldGuideKey) => `${idPrefix}d${n}l${i + 1}-guide-${key}`;
                  return (
                  <div key={inst.id} className={styles.instanceRow}>
                    <div className={styles.instanceHeader}>
                      <strong>{liftLabel(inst.lift)}</strong>
                      <span className={styles.instanceActions}>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          aria-label={`Move ${liftLabel(inst.lift)} #${i + 1} from Day ${n} to proposed additions`}
                          title="Takes this lift out of every week and keeps it in Proposed additions, when you save"
                          disabled={
                            listLocked || (listFull && ![...promotes.values()].some((p) => p.instId === inst.id))
                          }
                          onClick={() => moveToProposed(day.id, inst.id)}
                        >
                          Move to proposed additions
                        </button>
                        <button
                          type="button"
                          className={styles.btnSecondary}
                          aria-label={`Remove ${liftLabel(inst.lift)} #${i + 1} from Day ${n}`}
                          onClick={() => removeInstance(day.id, inst.id)}
                        >
                          Remove
                        </button>
                      </span>
                    </div>
                    <details className={styles.fieldGuide}>
                      <summary>What these fields mean</summary>
                      <dl>
                        {FIELD_GUIDE.map(({ key, term, meaning }) => (
                          <div key={key}>
                            <dt>{term}</dt>
                            <dd id={guideId(key)}>{typeof meaning === 'function' ? meaning(warmUpBasis) : meaning}</dd>
                          </div>
                        ))}
                      </dl>
                    </details>
                    <label className={styles.groupField}>
                      Group{' '}
                      <select
                        value={slotGroup(inst)}
                        title="Lifts of this day with the same letter are done together: two make a superset, three or more a circuit"
                        aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} group`}
                        aria-describedby={guideId('group')}
                        onChange={(e) => setInstanceGroup(day.id, inst.id, e.target.value)}
                      >
                        {/* Weeks a spec file grouped differently keep their groups until a letter is picked. */}
                        {slotGroup(inst) === GROUP_VARIES && (
                          <option value={GROUP_VARIES} disabled>
                            Varies by week
                          </option>
                        )}
                        <option value="">None</option>
                        {groupLetters(day.instances.length, weekGroups(inst)).map((letter) => (
                          <option key={letter} value={letter}>
                            {letter}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label className={styles.groupField}>
                      Activation{' '}
                      <input
                        type="text"
                        value={slotActivation(inst) ?? ''}
                        placeholder={slotActivation(inst) === null ? 'Varies by week' : 'None'}
                        title="A movement done before this lift's first set, such as a glute bridge. The rest timer gives it a phase of its own."
                        aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} activation`}
                        aria-describedby={guideId('activation')}
                        onChange={(e) => setInstanceActivation(day.id, inst.id, e.target.value)}
                      />
                    </label>
                    {(modificationsByLift.get(inst.lift) ?? []).length > 0 && (
                      <fieldset className={styles.startOn}>
                        <legend>Starts with on</legend>
                        {(modificationsByLift.get(inst.lift) ?? []).map((m) => (
                          <label key={m.id}>
                            <input
                              type="checkbox"
                              aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} starts with ${m.name}`}
                              checked={inst.modifications.includes(m.id)}
                              onChange={() => toggleStartOn(day.id, inst.id, m.id)}
                            />{' '}
                            {m.name}
                          </label>
                        ))}
                      </fieldset>
                    )}
                    <div className={styles.instanceSpec}>
                      <table className={styles.specTable}>
                        <thead>
                          <tr>
                            {WEEK_COLUMNS.map((column) => (
                              <th key={column}>{column}</th>
                            ))}
                          </tr>
                        </thead>
                        <tbody>
                          {WEEKS.map((week) => {
                            const p = inst.weeks[week];
                            const plan = p.lastSet;
                            const field = `${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week}`;
                            const backOff = backOffProblem(p);
                            const backOffId = `${idPrefix}d${n}l${i + 1}w${week}-back-off`;
                            const editPlan = (change: LastSetPlanDraft) =>
                              setLastSet(day.id, inst.id, week, { ...plan, ...change });
                            return (
                              <Fragment key={week}>
                              <tr>
                                <td className={styles.specWeek}>{WEEK_LABELS[week]}</td>
                                <td data-label={WEEK_COLUMNS[1]}>
                                  <NumberField
                                    className={styles.specInput}
                                    min={1}
                                    max={20}
                                    value={p.sets}
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} sets`}
                                    aria-describedby={guideId('sets-reps')}
                                    onCommit={(v) => updateInstanceWeek(day.id, inst.id, week, 'sets', v)}
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[2]}>
                                  <NumberField
                                    className={styles.specInput}
                                    min={1}
                                    max={20}
                                    value={p.reps}
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} reps`}
                                    aria-describedby={guideId('sets-reps')}
                                    onCommit={(v) => updateInstanceWeek(day.id, inst.id, week, 'reps', v)}
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[3]}>
                                  <input
                                    type="checkbox"
                                    checked={p.amrap}
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} AMRAP`}
                                    aria-describedby={guideId('amrap')}
                                    onChange={(e) => updateInstanceWeek(day.id, inst.id, week, 'amrap', e.target.checked)}
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[4]}>
                                  <NumberField
                                    className={styles.specInput}
                                    min={0}
                                    step={2.5}
                                    value={p.increment}
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} increment`}
                                    aria-describedby={guideId('increment')}
                                    onCommit={(v) => updateInstanceWeek(day.id, inst.id, week, 'increment', v)}
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[5]}>
                                  <input
                                    className={styles.specInput}
                                    style={{ width: '120px' }}
                                    type="text"
                                    value={p.warmUpPct}
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} warmup percents`}
                                    aria-describedby={guideId('warmup')}
                                    onChange={(e) => updateInstanceWeek(day.id, inst.id, week, 'warmUpPct', e.target.value)}
                                    placeholder="0.4,0.5,0.6"
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[6]}>
                                  <LoadPctField
                                    className={styles.specInput}
                                    value={p.loadPct}
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} load percent`}
                                    aria-describedby={guideId('load')}
                                    onCommit={(v) => updateInstanceWeek(day.id, inst.id, week, 'loadPct', v)}
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[7]}>
                                  <BackOffField
                                    className={styles.specInput}
                                    value={p.wtDecrementPct}
                                    title={
                                      p.ascending === true
                                        ? "This row's sets climb: how much heavier each set is than the one before, as a percent of the load. 0 is every set at one weight."
                                        : 'How much lighter each set is than the one before, as a percent of the load. 0 is every set at one weight.'
                                    }
                                    aria-label={`${field} back-off percent`}
                                    aria-invalid={backOff !== null || undefined}
                                    aria-describedby={
                                      [p.ascending === true && `${backOffId}-climb`, backOff !== null && backOffId, guideId('back-off')]
                                        .filter(Boolean)
                                        .join(' ')
                                    }
                                    onCommit={(v) => updateInstanceWeek(day.id, inst.id, week, 'wtDecrementPct', v)}
                                  />
                                  {/* The tooltip doesn't show on a phone, so a climbing row says so in words. */}
                                  {p.ascending === true && (
                                    <span id={`${backOffId}-climb`} className={styles.fieldNote}>
                                      Sets climb: each set heavier
                                    </span>
                                  )}
                                  {backOff !== null && (
                                    <span id={backOffId} className={styles.fieldError} role="alert">
                                      {backOff}
                                    </span>
                                  )}
                                </td>
                                <td data-label={WEEK_COLUMNS[8]}>
                                  <input
                                    type="checkbox"
                                    checked={p.holdsMax === true}
                                    title="Sets logged on this row don't move the lift's max"
                                    aria-label={`${liftLabel(inst.lift)} #${i + 1} Day ${n} Week ${week} holds max`}
                                    aria-describedby={guideId('holds-max')}
                                    onChange={(e) => updateInstanceWeek(day.id, inst.id, week, 'holdsMax', e.target.checked)}
                                  />
                                </td>
                                <td data-label={WEEK_COLUMNS[9]}>
                                  <select
                                    value={plan?.style ?? ''}
                                    title="How this week's last working set goes on past its first stage"
                                    aria-label={`${field} last set`}
                                    aria-describedby={guideId('last-set')}
                                    onChange={(e) => {
                                      const style = LAST_SET_STYLES.find((s) => s.value === e.target.value)?.value;
                                      setLastSet(day.id, inst.id, week, style === undefined ? undefined : withStyle(plan, style));
                                    }}
                                  >
                                    <option value="">None</option>
                                    {LAST_SET_STYLES.map((s) => (
                                      <option key={s.value} value={s.value}>
                                        {s.label}
                                      </option>
                                    ))}
                                  </select>
                                </td>
                              </tr>
                              {plan?.style != null && (
                                <tr>
                                  <td colSpan={WEEK_COLUMNS.length}>
                                    <div className={styles.lastSetFields} role="group" aria-label={`${field} last set plan`}>
                                      <label>
                                        Stages{' '}
                                        <OptionalNumberField
                                          className={styles.specInput}
                                          min={1}
                                          max={SET_STRUCTURE_LIMITS.MAX_STAGES}
                                          value={plan.stages}
                                          title="How many stages follow the set's first"
                                          aria-label={`${field} stages`}
                                          aria-describedby={guideId('last-set')}
                                          onCommit={(v) => editPlan({ stages: v })}
                                        />
                                      </label>
                                      <label>
                                        Stage reps{' '}
                                        <OptionalNumberField
                                          className={styles.specInput}
                                          min={1}
                                          value={plan.reps}
                                          placeholder="AMRAP"
                                          title="The reps each stage aims for. Blank is as many as possible."
                                          aria-label={`${field} stage reps`}
                                          aria-describedby={guideId('last-set')}
                                          onCommit={(v) => editPlan({ reps: v })}
                                        />
                                      </label>
                                      {/* Distinct keys, so a style switch mounts a fresh field
                                          rather than keeping the other one's typed text. */}
                                      {plan.style === 'drop' ? (
                                        <label key="drop-pct">
                                          Drop %{' '}
                                          <OptionalNumberField
                                            className={styles.specInput}
                                            min={1}
                                            max={SET_STRUCTURE_LIMITS.MAX_DROP_PCT}
                                            value={plan.dropPct}
                                            title="How much lighter each stage is than the one before"
                                            aria-label={`${field} drop percent`}
                                            aria-describedby={guideId('last-set')}
                                            onCommit={(v) => editPlan({ dropPct: v })}
                                          />
                                        </label>
                                      ) : (
                                        <label key="stage-rest">
                                          Stage rest{' '}
                                          <OptionalNumberField
                                            className={styles.specInput}
                                            min={1}
                                            max={SET_STRUCTURE_LIMITS.MAX_STAGE_REST_SECONDS}
                                            value={plan.restSeconds}
                                            placeholder={String(SET_STRUCTURE_LIMITS.DEFAULT_STAGE_REST_SECONDS)}
                                            title="Seconds of rest before each stage"
                                            aria-label={`${field} stage rest seconds`}
                                            aria-describedby={guideId('last-set')}
                                            onCommit={(v) => editPlan({ restSeconds: v })}
                                          />
                                        </label>
                                      )}
                                      <label>
                                        Stage rule{' '}
                                        <select
                                          value={plan.rule === 'all' ? 'all' : 'first'}
                                          title="What a set must do for the lift's max to go up"
                                          aria-label={`${field} stage rule`}
                                          aria-describedby={guideId('last-set')}
                                          onChange={(e) => editPlan({ rule: e.target.value })}
                                        >
                                          <option value="first">First stage</option>
                                          <option value="all">All stages</option>
                                        </select>
                                      </label>
                                    </div>
                                  </td>
                                </tr>
                              )}
                              </Fragment>
                            );
                          })}
                        </tbody>
                      </table>
                    </div>
                  </div>
                  );
                })
              )}

              {/* One Timing select per group of the day (#2067), written to every slot of the group.
                  A group of one lift is offered only work/rest, the one timing it may have (#2150). */}
              {/* Timing is set per group, so a day with lifts and no group says how to time one (#2150). */}
              {day.instances.length > 0 && dayGroups(day).length === 0 && (
                <p className={styles.infoText}>
                  To time lifts, give them a group letter. One lift with its own letter can be timed work/rest,
                  Tabata-style.
                </p>
              )}
              {dayGroups(day).map(({ group, lone }) => {
                const timing = groupTimingOf(day, group);
                const prefix = `Day ${n} group ${group}`;
                const offers = (kind: GroupTimingDraft['kind']) =>
                  !lone || timesLoneLift({ kind }) || (timing !== TIMING_VARIES && timing?.kind === kind);
                return (
                  <div key={group} className={styles.groupTimingFields}>
                    <label>
                      Group {group} timing{' '}
                      <select
                        value={timing === TIMING_VARIES ? TIMING_VARIES : timing?.kind ?? ''}
                        title="A time cap does the group's lifts in turn until the time runs out; an interval starts a round every so many seconds; work/rest times each lift's work then rest, round after round"
                        aria-label={`${prefix} timing`}
                        {...(lone && { 'aria-describedby': `${day.id}-${group}-lone` })}
                        onChange={(e) =>
                          setGroupTiming(
                            day.id,
                            group,
                            e.target.value === '' ? undefined : freshTiming(e.target.value as GroupTimingDraft['kind']),
                          )
                        }
                      >
                        {/* Rows a spec file timed differently keep their timings until one is picked. */}
                        {timing === TIMING_VARIES && (
                          <option value={TIMING_VARIES} disabled>
                            Varies
                          </option>
                        )}
                        <option value="">None</option>
                        {offers('cap') && <option value="cap">Time cap</option>}
                        {offers('interval') && <option value="interval">Every interval</option>}
                        {offers('workrest') && <option value="workrest">Work/rest</option>}
                      </select>
                    </label>
                    {/* Says why a lone lift is offered only work/rest (#2150). */}
                    {lone && (
                      <p className={styles.infoText} id={`${day.id}-${group}-lone`}>
                        One lift on its own can only be timed work/rest. A time cap or an interval needs a second lift in group {group}.
                      </p>
                    )}
                    {timing !== TIMING_VARIES && timing?.kind === 'workrest' && (
                      <>
                        {WORK_REST_FIELDS.map(({ field, label, unit, max, aria }) => (
                          <label key={field}>
                            {label} ({unit}1–{max}){' '}
                            <OptionalNumberField
                              className={styles.specInput}
                              min={1}
                              max={max}
                              value={timing[field]}
                              aria-label={`${prefix} ${aria}`}
                              onCommit={(v) => setGroupTiming(day.id, group, withTimingNumber(timing, field, v))}
                            />
                          </label>
                        ))}
                      </>
                    )}
                    {timing !== TIMING_VARIES && timing?.kind === 'cap' && (
                      <label>
                        Minutes ({GROUP_TIMING_LIMITS.MIN_CAP_SECONDS / 60}–{GROUP_TIMING_LIMITS.MAX_CAP_SECONDS / 60}){' '}
                        <OptionalNumberField
                          className={styles.specInput}
                          min={GROUP_TIMING_LIMITS.MIN_CAP_SECONDS / 60}
                          max={GROUP_TIMING_LIMITS.MAX_CAP_SECONDS / 60}
                          value={timing.seconds === undefined ? undefined : Math.round((timing.seconds / 60) * 100) / 100}
                          aria-label={`${prefix} cap minutes`}
                          onCommit={(v) =>
                            setGroupTiming(day.id, group, { kind: 'cap', ...(v !== null && { seconds: capSeconds(v) }) })
                          }
                        />
                      </label>
                    )}
                    {timing !== TIMING_VARIES && timing?.kind === 'interval' && (
                      <>
                        <label>
                          Every (seconds, 1–{GROUP_TIMING_LIMITS.MAX_INTERVAL_SECONDS}){' '}
                          <OptionalNumberField
                            className={styles.specInput}
                            min={1}
                            max={GROUP_TIMING_LIMITS.MAX_INTERVAL_SECONDS}
                            value={timing.seconds}
                            aria-label={`${prefix} interval seconds`}
                            onCommit={(v) => setGroupTiming(day.id, group, withTimingNumber(timing, 'seconds', v))}
                          />
                        </label>
                        <label>
                          Rounds (1–{GROUP_TIMING_LIMITS.MAX_ROUNDS}){' '}
                          <OptionalNumberField
                            className={styles.specInput}
                            min={1}
                            max={GROUP_TIMING_LIMITS.MAX_ROUNDS}
                            value={timing.rounds}
                            aria-label={`${prefix} rounds`}
                            onCommit={(v) => setGroupTiming(day.id, group, withTimingNumber(timing, 'rounds', v))}
                          />
                        </label>
                      </>
                    )}
                  </div>
                );
              })}

              <div className={styles.addExerciseRow}>
                <select
                  className={styles.formSelect}
                  value=""
                  aria-label={`Add lift to Day ${n}`}
                  disabled={day.instances.length >= MAX_INSTANCES_PER_DAY}
                  onChange={(e) => addInstance(day.id, e.target.value)}
                >
                  <option value="" disabled>Add lift…</option>
                  {ALL_LIFTS.map((lift) => (
                    <option key={lift} value={lift}>{lift}</option>
                  ))}
                  {complexes !== null && complexes.length > 0 && (
                    <optgroup label="Complexes">
                      {complexes.map((c) => (
                        <option key={c.id} value={complexLift(c.id)}>{c.name}</option>
                      ))}
                    </optgroup>
                  )}
                </select>
              </div>
            </div>
          );
        })}

        {/* A new tab, so the program being edited isn't lost (#1506). Shown whatever the lifter
            has, since the built-in complexes mean the list is never empty (#2089). */}
        {complexes !== null && (
          <p className={styles.complexesNote}>
            {complexes.length === 0 ? 'No complexes yet. Make one in' : 'See or build complexes in'}{' '}
            <Link href="/settings/groups" target="_blank" rel="noopener">
              Settings → Complexes &amp; Groups
            </Link>{' '}
            (opens a new tab) to plan {complexes.length === 0 ? 'it' : 'them'} here.
          </p>
        )}

        <button
          type="button"
          className={styles.addDayButton}
          onClick={addDay}
          disabled={days.length >= MAX_DAYS}
        >
          + Add Day
        </button>

        <h2 className={styles.sectionLabel}>Sets per week</h2>
        <ProgramVolume specs={volumeSpecs} inputs={volumeInputs} />
      </div>

      <ProposedAdditionsSection
        entries={orderedProposed}
        locked={listLocked}
        listFull={listFull}
        programId={openProgramId}
        programNames={programNames}
        liftChoices={liftChoices}
        savedDays={savedDays}
        promoteDays={days
          .map((d, idx) => ({ d, choice: { value: d.id, label: `Day ${idx + 1}` } }))
          .filter(({ d }) => d.instances.length < MAX_INSTANCES_PER_DAY)
          .map(({ choice }) => choice)}
        placeOf={placeOfEntry}
        promoteDefault={(entry) =>
          entry.programId === openProgramId && entry.day !== null ? days[dayIndexOfEntry(entry.day)]?.id : undefined
        }
        staged={{
          promotes: new Map([...promotes].map(([id, p]) => [id, { dayLabel: dayLabelById(p.dayId) }])),
          moves: moves.map((m) => ({
            key: m.inst.id,
            liftName: liftLabel(m.inst.lift),
            dayLabel: dayLabelById(m.dayId, true),
            undoable: days.some((d) => d.id === m.dayId),
          })),
        }}
        onEntries={(update) => setProposed((prev) => (prev ? update(prev) : prev))}
        onReload={loadProposed}
        announcement={announcement}
        onPromote={promote}
        onUndoPromote={undoPromote}
        onUndoMove={undoMove}
      />

      {/* An alert, so a refused save is announced: its message is below the long week tables. */}
      {error && <p className={styles.errorNote} role="alert">{error}</p>}

      {/* The program saved but the list didn't change with it (#2854): the save stands, and the
          lifter can try the list again or go on without it. */}
      {listFailure && (
        <div className={styles.errorNote} role="alert">
          <p>The program is saved, but your proposed additions weren’t updated. {listFailure.message}</p>
          <p className={styles.infoText}>
            Going on without trying again leaves the list as it is: a lift you moved out of the program
            isn’t kept there. Changes made in the editor now aren’t saved.
          </p>
          <div className={styles.programActions}>
            <button type="button" className={styles.btnPrimary} onClick={retryListChanges} disabled={isPending}>
              {isPending ? 'Trying…' : 'Try again'}
            </button>
            <button
              type="button"
              className={styles.btnSecondary}
              disabled={isPending}
              onClick={() => {
                const { finish } = listFailure;
                setListFailure(null);
                finish();
              }}
            >
              Go on without
            </button>
          </div>
        </div>
      )}

      {!listFailure && (
      <div className={styles.programActions}>
        <button type="button" className={styles.btnSecondary} onClick={onCancel} disabled={isPending}>
          Cancel
        </button>
        <button type="button" className={styles.btnSecondary} onClick={handleSave} disabled={isPending}>
          {isPending ? 'Saving…' : 'Save'}
        </button>
        <button type="button" className={styles.btnPrimary} onClick={handleSaveAndSwitch} disabled={isPending}>
          {isPending ? 'Saving…' : 'Save & Switch to This Program'}
        </button>
      </div>
      )}
    </div>
  );
}
