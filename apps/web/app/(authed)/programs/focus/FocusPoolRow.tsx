'use client';

import Link from 'next/link';
import { useId } from 'react';
import { localToday } from '@/lib/calendarDay';
import {
  builtInLiftFor,
  defaultFocusPool,
  defaultPoolEntry,
  focusPoolEntryFor,
  formatWeight,
  isWaveEntry,
  storedIdListing,
  waveRaiseOf,
  withStyleShape,
  type FocusMuscleResolver,
} from '@lifting-logbook/core';
import type {
  FocusBlock,
  FocusInclude,
  FocusPoolEntry,
  FocusStyle,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  FOCUS_INCLUDES,
  FOCUS_LIMITS,
  FOCUS_STYLES,
} from '@lifting-logbook/types/values';
import { Select } from '@/components/form/Select';
import { Stepper } from '@/components/form/Stepper';
import {
  FOCUS_PROGRESSION_LABELS,
  FOCUS_PROGRESSION_SHAPES,
  FOCUS_STYLE_LABELS,
  FOCUS_STYLE_SHAPES,
  INCLUDE_LABELS,
  focusWavePreview,
  liftOffTarget,
  offTargetText,
} from '@lifting-logbook/view-models';
import styles from './focus.module.css';

const { MAX_SETS, MAX_REPS, MAX_WEIGHT, MIN_WAVE_RAISE, MAX_WAVE_RAISE } = FOCUS_LIMITS;

/** "Lateral Raise and Face Pull": the lifts a stand-in stands in for. */
const LIFT_LIST = new Intl.ListFormat('en', { type: 'conjunction' });

/**
 * What a wave lift's preview works out with (#2582): `plate`, the increment its weights round to,
 * as the program's. `plateVaries` when the program's rows round to different increments: the API
 * rounds a day's focus weights to that day's first row's, so a workout can differ from the preview.
 */
export interface WaveIncrements {
  plate: number;
  plateVaries: boolean;
}

/** "Side Delts, Traps (2°)": the catalog's muscles for a lift, secondary ones marked. */
function muscleTags(lift: string): string {
  const entry = builtInLiftFor(lift);
  if (!entry) return '';
  return [...entry.muscles.primary, ...entry.muscles.secondary.map((muscle) => `${muscle} (2°)`)].join(', ');
}

/**
 * `entry` running `style`, or its block's progression for `''` (#2540). A style sets the lift's
 * sets and rep range to its own, as the API does. Leaving one puts back the sets and rep range a
 * lift added to this block starts with, not the style's, which suit none of the block's
 * progressions. It leaves the key out: an API from before #2540 rejects a field it doesn't know.
 */
function withStyle(block: FocusBlock, entry: FocusPoolEntry, style: FocusStyle | ''): FocusPoolEntry {
  const next = { ...entry };
  delete next.style;
  if (style !== '') return withStyleShape({ ...next, style });
  if (entry.style === undefined) return next;
  const { sets, repsLow, repsHigh } =
    defaultFocusPool(block.area).find((fresh) => fresh.lift === entry.lift) ?? defaultPoolEntry(entry.lift);
  return { ...next, sets, repsLow, repsHigh };
}

/** Said under a wave's weeks when the program's rows round to different increments. */
export const WAVE_PLATE_NOTE =
  'Your program rounds its lifts to different increments, and a workout rounds these to its first lift’s, so a day’s weights can differ a little.';

/** A wave lift's weeks, each with its sets, then when its max rises (#2582). */
function WaveWeeks({ id, weeks, raise, note }: { id: string; weeks: readonly string[]; raise: string; note?: string }) {
  return (
    <div id={id} className={styles.miniHint}>
      <ul className={styles.waveWeeks} aria-label="The wave’s weeks">
        {weeks.map((week) => (
          <li key={week}>{week}</li>
        ))}
      </ul>
      <p className={styles.waveRaise}>{raise}</p>
      {note && <p className={styles.waveRaise}>{note}</p>}
    </div>
  );
}

/** One lift in a focus block's pool: when it is used, and its prescription inputs. */
export default function FocusPoolRow({
  block,
  entry,
  programLifts,
  unit,
  waveIncrements,
  onChange,
  onChangeLift,
  onAddLift,
  liftChoices,
  resolveMuscles,
  isNew = false,
  onRemove,
}: {
  block: FocusBlock;
  entry: FocusPoolEntry;
  /** The program's lifts, for "Sit out on days with". */
  programLifts: readonly string[];
  unit: WeightUnit;
  waveIncrements: WaveIncrements;
  onChange: (next: FocusPoolEntry) => void;
  /** Saves another lift in the pool, by its lift: the substitute's "only in its place" (#2606). */
  onChangeLift: (next: FocusPoolEntry) => void;
  /** Saves this lift with `added` joining the pool, in one change (#2702): a substitute chosen from outside the pool. */
  onAddLift: (next: FocusPoolEntry, added: FocusPoolEntry) => void;
  /**
   * The lifts outside the pool a substitute can be, as `focusLiftOptions` gives them, built once by
   * the card (#2702); empty when the pool is full, so a substitute comes from the pool.
   */
  liftChoices: readonly (readonly [string, string])[];
  /** The lifter's muscles, so this lift's off-area note agrees with the workout's (#2702). */
  resolveMuscles: FocusMuscleResolver;
  /** Added on this visit: its prescription is the block's starting one, which it says (#2725). */
  isNew?: boolean;
  onRemove: () => void;
}) {
  const { lift } = entry;
  const progression = block.progression;
  const set = <K extends keyof FocusPoolEntry>(key: K, value: FocusPoolEntry[K]) =>
    onChange({ ...entry, [key]: value });
  // Focus weights are stored in lbs; shown in the lifter's unit, as the wave's preview shows them.
  const weight = (value: number) => formatWeight(value, 'lbs', unit);
  const onlyHintId = useId();
  const styleHintId = useId();
  // A substitute the block can also plan on its own is skipped instead on a day it is already
  // in the focus work, so the lift isn't done twice (#2539).
  const substitute = block.pool.find((other) => other.lift === entry.ruleInstead);
  // Program rows store a catalog lift under its id (#1118): show its name, save the stored value (#2563).
  const programLiftName = storedIdListing(programLifts);
  const programLiftOption = (stored: string) => [stored, programLiftName(stored)] as const;
  const plannedOnItsOwn = substitute !== undefined && substitute.include !== 'swap' && substitute.include !== 'off';
  // The rule has its own picker (#2606), so Include shows a rule lift as following the selection,
  // which it does on the days its lift isn't planned. Always, Off and stand-in lifts have no rule.
  const canSitOut = entry.include === 'auto' || entry.include === 'rule';
  const ruleOn = entry.include === 'rule' && entry.ruleLift !== '';
  // A substitute can be any lift (#2702): the pool's first, then every other, which joins the pool
  // as "Only in its place" so it has sets and reps and is done only as the substitute.
  const others = block.pool.filter((other) => other.lift !== lift).map((other) => other.lift);
  // Headed groups, so the two kinds of choice don't read as one list.
  const substituteChoices =
    liftChoices.length === 0 ? others
    : [
        { heading: 'In the pool', options: others },
        { heading: 'Adds it to the pool, only in this place', options: liftChoices },
      ];
  const substituteWith = (value: string, next: FocusPoolEntry) => {
    if (value && !block.pool.some((other) => other.lift === value)) {
      onAddLift(next, { ...focusPoolEntryFor(value, block.area), include: 'swap' });
    } else {
      onChange(next);
    }
  };
  // A stand-in names the lifts it stands in for (#2725): a sit-out's substitute, or an overlap swap's.
  const standsInFor = block.pool
    .filter(
      (other) =>
        (other.include === 'rule' && other.ruleLift !== '' && other.ruleInstead === lift) ||
        (block.overlap === 'swap' && other.swapTo === lift),
    )
    .map((other) => other.lift);
  const sitOutOn = (value: string) => {
    if (value) return onChange({ ...entry, include: 'rule', ruleLift: value });
    // No lift drops the substitute too, leaving its key out: an API from before #2539 rejects a field it doesn't know.
    const next: FocusPoolEntry = { ...entry, include: 'auto', ruleLift: '' };
    delete next.ruleInstead;
    onChange(next);
  };

  return (
    <li className={styles.poolRow}>
      <div className={styles.poolTop}>
        <span className={styles.poolName}>{lift}</span>
        <span className={styles.poolTags}>{muscleTags(lift)}</span>
        <button
          type="button"
          className={`${styles.removeLift} focus-ring`}
          aria-label={`Remove ${lift} from the pool`}
          onClick={onRemove}
        >
          ×
        </button>
      </div>
      {/* Any lift can join the pool; one that doesn't suit the block is said, not refused (#2702). */}
      {liftOffTarget(lift, block.area, resolveMuscles) && <p className={styles.poolNote}>{offTargetText(lift, block.area)}.</p>}
      {entry.include === 'swap' ?
        <p className={styles.poolNote}>
          {standsInFor.length > 0
            ? `Stands in for ${LIFT_LIST.format(standsInFor)}.`
            : 'Stands in for no lift yet: choose it as another lift’s “Instead, do” or overlap swap, or set Include to Follows selection.'}
        </p>
      : standsInFor.length > 0 && (
          // A lift planned on its own can stand in too; its row says so, as a stand-in's does.
          <p className={styles.poolNote}>Also stands in for {LIFT_LIST.format(standsInFor)}.</p>
        )
      }
      {isNew && (
        <p className={styles.poolNote}>
          These are starting values, the same for every lift added to this block: change them below to suit {lift}.
        </p>
      )}
      <div className={styles.poolGrid}>
        <div className={styles.mini}>
          <span aria-hidden="true">Include</span>
          <Select<FocusInclude>
            label={`Include ${lift}`}
            value={entry.include === 'rule' ? 'auto' : entry.include}
            options={FOCUS_INCLUDES.filter((include) => include !== 'rule').map(
              (include) => [include, INCLUDE_LABELS[include]] as const,
            )}
            onChange={(value) => set('include', value)}
          />
        </div>
        {canSitOut && (
          <div className={styles.mini}>
            <span aria-hidden="true">Sit out on days with</span>
            <Select
              // Starts with the visible label, so a voice user can say it (WCAG 2.5.3).
              label={`Sit out on days with (${lift} sits out on days this lift is planned)`}
              value={ruleOn ? entry.ruleLift : ''}
              options={[
                ['', 'No lift: never sits out'] as const,
                // A rule saved against a lift the program no longer has stays selectable.
                ...(ruleOn && !programLifts.includes(entry.ruleLift) ? [programLiftOption(entry.ruleLift)] : []),
                ...programLifts.map(programLiftOption),
              ]}
              onChange={sitOutOn}
            />
          </div>
        )}
        {ruleOn && (
          <div className={styles.mini}>
            <span aria-hidden="true">Instead, do</span>
            <Select
              // Starts with the visible label, so a voice user can say it (WCAG 2.5.3).
              label={`Instead, do (in place of ${lift} when ${programLiftName(entry.ruleLift)} is planned)`}
              value={entry.ruleInstead ?? ''}
              options={[
                ['', 'Nothing: skip it'] as const,
                // A substitute no longer in the pool stays visible, so the lifter can see it and change it.
                ...(entry.ruleInstead && !substitute ? [entry.ruleInstead] : []),
                ...substituteChoices,
              ]}
              onChange={(value) => {
                // Skip leaves the key out: an API from before #2539 rejects a field it doesn't know.
                const next = { ...entry };
                delete next.ruleInstead;
                substituteWith(value, value ? { ...next, ruleInstead: value } : next);
              }}
            />
            {substitute && (
              // Sets the substitute's own Include from here, so one row says it all (#2606).
              <label className={styles.onlyInPlace}>
                <input
                  type="checkbox"
                  checked={substitute.include === 'swap'}
                  aria-describedby={plannedOnItsOwn || substitute.include === 'off' ? onlyHintId : undefined}
                  onChange={(e) => onChangeLift({ ...substitute, include: e.target.checked ? 'swap' : 'auto' })}
                />
                Do {substitute.lift} only in {lift}’s place
              </label>
            )}
            {plannedOnItsOwn && (
              <span id={onlyHintId} className={styles.miniHint}>
                Unticked, {substitute.lift} is also planned on its own, and on a day it already is, {lift} is
                skipped instead.
              </span>
            )}
            {substitute?.include === 'off' && (
              // Core never plans an Off lift, even in another's place (`selectForDay`).
              <span id={onlyHintId} className={styles.miniHint}>
                {substitute.lift} is Off, so {lift} is skipped instead. Tick to have {substitute.lift} stand in.
              </span>
            )}
          </div>
        )}
        {block.overlap === 'swap' && entry.include !== 'swap' && (
          <div className={styles.mini}>
            <span aria-hidden="true">On overlap, swap to</span>
            <Select
              label={`On overlap, swap ${lift} to`}
              value={entry.swapTo}
              options={[
                ['', 'Keep this lift'] as const,
                ...substituteChoices,
              ]}
              onChange={(value) => substituteWith(value, { ...entry, swapTo: value })}
            />
          </div>
        )}
        <div className={styles.mini}>
          <span aria-hidden="true">Style</span>
          <Select<FocusStyle | ''>
            label={`Style (${lift})`}
            value={entry.style ?? ''}
            options={[
              ['', `Block’s progression: ${FOCUS_PROGRESSION_LABELS[progression]}`] as const,
              ...FOCUS_STYLES.map((style) => [style, FOCUS_STYLE_LABELS[style]] as const),
            ]}
            describedBy={entry.style ? styleHintId : undefined}
            onChange={(value) => onChange(withStyle(block, entry, value))}
          />
          <details className={styles.styleHelp}>
            <summary>What the styles do</summary>
            <dl>
              <div>
                <dt>Block’s progression: {FOCUS_PROGRESSION_LABELS[block.progression]}</dt>
                <dd>{FOCUS_PROGRESSION_SHAPES[block.progression]}.</dd>
              </div>
              {FOCUS_STYLES.map((style) => (
                <div key={style}>
                  <dt>{FOCUS_STYLE_LABELS[style]}</dt>
                  <dd>{FOCUS_STYLE_SHAPES[style]}.</dd>
                </div>
              ))}
            </dl>
            <p>
              In the glossary: <Link href="/glossary#training-max">training max</Link>,{' '}
              <Link href="/glossary#deload">deload</Link> and <Link href="/glossary#amrap">all-out sets</Link>.
            </p>
          </details>
          {isWaveEntry(entry) ?
            <WaveWeeks
              id={styleHintId}
              // Rows render only once the page has loaded its blocks in the browser, so today is
              // the lifter's own day, as the workout's plan reads it.
              {...focusWavePreview(entry, waveIncrements.plate, unit, localToday())}
              note={waveIncrements.plateVaries ? WAVE_PLATE_NOTE : undefined}
            />
          : entry.style && (
              <span id={styleHintId} className={styles.miniHint}>
                {FOCUS_STYLE_SHAPES[entry.style]}.
              </span>
            )
          }
        </div>
        {entry.style ?
          <>
            <div className={styles.mini}>
              <span aria-hidden="true">Training max</span>
              <Stepper
                name={`Training max (${lift})`}
                value={entry.trainingMax}
                step={5}
                max={MAX_WEIGHT}
                format={weight}
                onChange={(v) => set('trainingMax', v)}
              />
            </div>
            {isWaveEntry(entry) && (
              <div className={styles.mini}>
                <span aria-hidden="true">Raise per wave</span>
                <Stepper
                  // The lift's own raise, else Wendler's for it: 5 upper-body, 10 lower-body (#2595).
                  name={`Raise per wave (${lift})`}
                  value={waveRaiseOf(entry)}
                  min={MIN_WAVE_RAISE}
                  step={2.5}
                  max={MAX_WAVE_RAISE}
                  format={weight}
                  onChange={(v) => set('waveRaise', v)}
                />
              </div>
            )}
          </>
        : <>
          <div className={styles.mini}>
            <span aria-hidden="true">Sets</span>
            <Stepper name={`Sets (${lift})`} value={entry.sets} min={1} max={MAX_SETS} onChange={(v) => set('sets', v)} />
          </div>
          {progression === 'double' ?
            <div className={styles.mini}>
              <span aria-hidden="true">Rep range</span>
              <span className={styles.pair}>
                <Stepper
                  name={`Fewest reps (${lift})`}
                  value={entry.repsLow}
                  min={1}
                  max={entry.repsHigh}
                  onChange={(v) => set('repsLow', v)}
                />
                <Stepper
                  name={`Most reps (${lift})`}
                  value={entry.repsHigh}
                  min={entry.repsLow}
                  max={MAX_REPS}
                  onChange={(v) => set('repsHigh', v)}
                />
              </span>
            </div>
          : <div className={styles.mini}>
              <span aria-hidden="true">Reps</span>
              <Stepper
                name={`Reps (${lift})`}
                value={entry.repsHigh}
                min={1}
                max={MAX_REPS}
                // Only the top of the range is shown, so the bottom follows it down.
                onChange={(v) => onChange({ ...entry, repsHigh: v, repsLow: Math.min(entry.repsLow, v) })}
              />
            </div>
          }
          {(progression === 'double' || progression === 'manual') && (
            <div className={styles.mini}>
              <span aria-hidden="true">Weight</span>
              <Stepper
                name={`Weight (${lift})`}
                value={entry.weight}
                step={2.5}
                max={MAX_WEIGHT}
                format={weight}
                onChange={(v) => set('weight', v)}
              />
            </div>
          )}
          {progression === 'percent_wave' && (
            <div className={styles.mini}>
              <span aria-hidden="true">TM · %</span>
              <span className={styles.pair}>
                <Stepper
                  name={`Training max (${lift})`}
                  value={entry.trainingMax}
                  step={5}
                  max={MAX_WEIGHT}
                  format={weight}
                  onChange={(v) => set('trainingMax', v)}
                />
                <Stepper
                  name={`Percent of training max (${lift})`}
                  value={entry.percent}
                  step={5}
                  max={100}
                  format={(v) => `${v}%`}
                  onChange={(v) => set('percent', v)}
                />
              </span>
            </div>
          )}
          {progression === 'rpe' && (
            <div className={styles.mini}>
              <span aria-hidden="true">RPE</span>
              <Stepper name={`RPE (${lift})`} value={entry.rpe} step={0.5} min={5} max={10} onChange={(v) => set('rpe', v)} />
            </div>
          )}
          </>
        }
      </div>
    </li>
  );
}
