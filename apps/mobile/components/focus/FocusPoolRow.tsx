import { formatWeight, isWaveEntry, storedIdListing, waveRaiseOf, type FocusMuscleResolver } from '@lifting-logbook/core';
import type { FocusBlock, FocusInclude, FocusPoolEntry, FocusStyle, WeightUnit } from '@lifting-logbook/types';
import { FOCUS_INCLUDES, FOCUS_LIMITS, FOCUS_STYLES } from '@lifting-logbook/types/values';
import {
  FOCUS_PROGRESSION_LABELS,
  FOCUS_PROGRESSION_SHAPES,
  FOCUS_STYLE_LABELS,
  FOCUS_STYLE_SHAPES,
  INCLUDE_LABELS,
  WAVE_PLATE_NOTE,
  focusLiftMuscleTags,
  focusStandInNote,
  focusStandsInFor,
  focusStartingValuesNote,
  focusWavePreview,
  liftOffTarget,
  offTargetText,
  withFocusStyle,
  withSitOut,
  withSubstitute,
  type WaveIncrements,
} from '@lifting-logbook/view-models/focus';
import { Link } from 'expo-router';
import { useState, type ReactNode } from 'react';
import { Pressable, Switch, Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { ChoiceSheet } from '../ChoiceSheet';
import { Stepper } from '../Stepper';

const { MAX_SETS, MAX_REPS, MAX_WEIGHT, MIN_WAVE_RAISE, MAX_WAVE_RAISE } = FOCUS_LIMITS;

type Props = {
  block: FocusBlock;
  entry: FocusPoolEntry;
  /** The program's lifts, for "Sit out on days with". */
  programLifts: readonly string[];
  unit: WeightUnit;
  waveIncrements: WaveIncrements;
  today: string;
  /**
   * Saves this lift as `next`. `chosen`, a substitute or overlap swap from outside the pool, joins
   * it as "Only in its place" in the same save (#2702).
   */
  onChange: (next: FocusPoolEntry, chosen?: string) => void;
  /** Saves another lift in the pool, by its lift: the substitute's "only in its place" (#2606). */
  onChangeLift: (next: FocusPoolEntry) => void;
  /** The lifts outside the pool a substitute can be, as `focusLiftOptions` gives them; empty when the pool is full. */
  liftChoices: readonly (readonly [string, string])[];
  /** The lifter's muscles, so this lift's off-area note agrees with the workout's (#2702). */
  resolveMuscles: FocusMuscleResolver;
  /** Added on this visit: its prescription is the block's starting one, which it says (#2725). */
  isNew: boolean;
  onRemove: () => void;
};

/**
 * One lift in a focus block's pool, as the web's `FocusPoolRow` (#3376): when it is used, what it
 * does instead or swaps to, its style, and its prescription. Each choice saves as it changes; the
 * pool rules themselves are view-models', shared with the web.
 */
export function FocusPoolRow({
  block,
  entry,
  programLifts,
  unit,
  waveIncrements,
  today,
  onChange,
  onChangeLift,
  liftChoices,
  resolveMuscles,
  isNew,
  onRemove,
}: Props) {
  const { theme } = useTheme();
  const [stylesOpen, setStylesOpen] = useState(false);
  // Closed to its name and a summary, so a pool's Add a lift and its block's Done stay in reach
  // (#3517); a lift added on this visit opens, to show its starting values.
  const [open, setOpen] = useState(isNew);
  const { lift } = entry;
  const progression = block.progression;
  const set = <K extends keyof FocusPoolEntry>(key: K, value: FocusPoolEntry[K]) => onChange({ ...entry, [key]: value });
  // Focus weights are stored in lbs; shown in the lifter's unit, as the wave's preview shows them.
  const weight = (value: number) => formatWeight(value, 'lbs', unit);
  const substitute = block.pool.find((other) => other.lift === entry.ruleInstead);
  // Program rows store a catalog lift under its id (#1118): show its name, save the stored value (#2563).
  const programLiftName = storedIdListing(programLifts);
  const plannedOnItsOwn = substitute !== undefined && substitute.include !== 'swap' && substitute.include !== 'off';
  const canSitOut = entry.include === 'auto' || entry.include === 'rule';
  const ruleOn = entry.include === 'rule' && entry.ruleLift !== '';
  const others = block.pool.filter((other) => other.lift !== lift).map((other) => other.lift);
  // Headed groups, so the two kinds of choice don't read as one list; no headings with a full pool.
  const substituteChoices =
    liftChoices.length === 0 ?
      others.map((other) => ({ value: other, label: other }))
    : [
        ...others.map((other) => ({ value: other, label: other, heading: 'In the pool' })),
        ...liftChoices.map(([value, label]) => ({ value, label, heading: 'Adds it to the pool, only in this place' })),
      ];
  const standsInFor = focusStandsInFor(block, lift);
  const standInNote = focusStandInNote(entry, standsInFor);
  const tags = focusLiftMuscleTags(lift);

  const text = { fontSize: 16, color: theme.colorText } as const;
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  const note = (words: string) => <Text style={muted}>{words}</Text>;

  return (
    <View testID={`focus-pool-${lift}`} style={{ gap: 10, paddingTop: 12, borderTopWidth: 1, borderColor: theme.colorBorder }}>
      <View style={{ flexDirection: 'row', alignItems: 'center', gap: 8 }}>
        <View style={{ flex: 1 }}>
          <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>
            {lift}
          </Text>
          {tags ? <Text style={muted}>{tags}</Text> : null}
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={`Remove ${lift} from the pool`}
          onPress={onRemove}
          style={({ pressed }) => ({
            minHeight: 48,
            minWidth: 48,
            paddingHorizontal: 12,
            alignItems: 'center',
            justifyContent: 'center',
            borderWidth: 1,
            borderRadius: 8,
            borderColor: theme.colorBorderStrong,
            backgroundColor: pressed ? theme.colorSurfaceAlt : 'transparent',
          })}
        >
          <Text style={{ ...text, fontWeight: '600' }}>Remove</Text>
        </Pressable>
      </View>

      {/* Any lift can join the pool; one that doesn't suit the block is said, not refused (#2702). */}
      {liftOffTarget(lift, block.area, resolveMuscles) ? note(`${offTargetText(lift, block.area)}.`) : null}
      {standInNote ? note(standInNote) : null}
      {isNew ? note(focusStartingValuesNote(lift)) : null}
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={`Settings for ${lift}`}
        accessibilityHint={open ? 'Closes its settings' : 'Opens its settings'}
        accessibilityState={{ expanded: open }}
        onPress={() => setOpen((was) => !was)}
        style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 8 }}
      >
        <Text importantForAccessibility="no" style={{ fontSize: 18, color: theme.colorTextMuted }}>
          {open ? '⌄' : '›'}
        </Text>
        <Text style={{ ...text, flex: 1 }}>{poolRowSummary(entry, progression, weight)}</Text>
      </Pressable>
      {open ?
      <View style={{ gap: 10 }}>
      <ChoiceSheet
        label="Include"
        value={entry.include === 'rule' ? 'auto' : entry.include}
        options={FOCUS_INCLUDES.filter((include) => include !== 'rule').map((include) => ({ value: include, label: INCLUDE_LABELS[include] }))}
        // Only includes are offered, so the chosen value is one.
        onChange={(value) => set('include', value as FocusInclude)}
      />
      {canSitOut ?
        <ChoiceSheet
          label="Sit out on days with"
          value={ruleOn ? entry.ruleLift : ''}
          options={[
            { value: '', label: 'No lift: never sits out' },
            // A rule saved against a lift the program no longer has stays selectable.
            ...(ruleOn && !programLifts.includes(entry.ruleLift) ? [entry.ruleLift] : []).map((stored) => ({ value: stored, label: programLiftName(stored) })),
            ...programLifts.map((stored) => ({ value: stored, label: programLiftName(stored) })),
          ]}
          onChange={(value) => onChange(withSitOut(entry, value))}
        />
      : null}
      {ruleOn ?
        <View style={{ gap: 6 }}>
          {/* Said before the choice, so "Nothing: skip it" reads as the answer to it (#3510's usability test). */}
          {note(`When ${programLiftName(entry.ruleLift)} is planned, in place of ${lift}:`)}
          <ChoiceSheet
            label="Instead, do"
            value={entry.ruleInstead ?? ''}
            options={[
              { value: '', label: 'Nothing: skip it' },
              // A substitute no longer in the pool stays visible, so the lifter can see it and change it,
              // once: a lift the choices already offer isn't listed again.
              ...(entry.ruleInstead && !substitute && !liftChoices.some(([value]) => value === entry.ruleInstead) ?
                [{ value: entry.ruleInstead, label: entry.ruleInstead }]
              : []),
              ...substituteChoices,
            ]}
            onChange={(value) => onChange(withSubstitute(entry, value), value)}
          />
          {substitute ?
            <Toggle
              label={`Do ${substitute.lift} only in ${lift}’s place`}
              value={substitute.include === 'swap'}
              onChange={(only) => onChangeLift({ ...substitute, include: only ? 'swap' : 'auto' })}
            />
          : null}
          {plannedOnItsOwn ? note(`With this off, ${substitute.lift} is also planned on its own, and on a day it already is, ${lift} is skipped instead.`) : null}
          {/* Core never plans an Off lift, even in another's place (`selectForDay`). */}
          {substitute?.include === 'off' ? note(`${substitute.lift} is Off, so ${lift} is skipped instead. Turn this on to have ${substitute.lift} stand in.`) : null}
        </View>
      : null}
      {block.overlap === 'swap' && entry.include !== 'swap' ?
        <ChoiceSheet
          label="On overlap, swap to"
          value={entry.swapTo}
          options={[{ value: '', label: 'Keep this lift' }, ...substituteChoices]}
          onChange={(value) => onChange({ ...entry, swapTo: value }, value)}
        />
      : null}

      <ChoiceSheet
        label="Style"
        value={entry.style ?? ''}
        options={[
          { value: '', label: `Block’s progression: ${FOCUS_PROGRESSION_LABELS[progression]}` },
          ...FOCUS_STYLES.map((style) => ({ value: style, label: FOCUS_STYLE_LABELS[style] })),
        ]}
        // Only styles and '' are offered.
        onChange={(value) => onChange(withFocusStyle(block, entry, value as FocusStyle | ''))}
      />
      {isWaveEntry(entry) ?
        <WaveWeeks {...focusWavePreview(entry, waveIncrements.plate, unit, today)} note={waveIncrements.plateVaries ? WAVE_PLATE_NOTE : undefined} />
      : entry.style ?
        note(`${FOCUS_STYLE_SHAPES[entry.style]}.`)
      : null}
      <Pressable
        accessibilityRole="button"
        accessibilityState={{ expanded: stylesOpen }}
        onPress={() => setStylesOpen((was) => !was)}
        style={{ minHeight: 48, justifyContent: 'center' }}
      >
        <Text style={{ ...text, color: theme.colorAccentText, fontWeight: '600' }}>
          {stylesOpen ? '⌄' : '›'} What the styles do
        </Text>
      </Pressable>
      {stylesOpen ?
        <View style={{ gap: 8 }}>
          <StyleTerm term={`Block’s progression: ${FOCUS_PROGRESSION_LABELS[progression]}`}>{FOCUS_PROGRESSION_SHAPES[progression]}.</StyleTerm>
          {FOCUS_STYLES.map((style) => (
            <StyleTerm key={style} term={FOCUS_STYLE_LABELS[style]}>
              {FOCUS_STYLE_SHAPES[style]}.
            </StyleTerm>
          ))}
          <Text style={muted}>
            In the glossary: <GlossaryLink term="training-max">training max</GlossaryLink>, <GlossaryLink term="deload">deload</GlossaryLink> and{' '}
            <GlossaryLink term="amrap">all-out sets</GlossaryLink>.
          </Text>
        </View>
      : null}

      {entry.style ?
        <>
          <NumberRow label="Training max">
            <Stepper name={`Training max (${lift})`} value={entry.trainingMax} step={5} max={MAX_WEIGHT} format={weight} onChange={(v) => set('trainingMax', v)} />
          </NumberRow>
          {isWaveEntry(entry) ?
            <NumberRow label="Raise per wave">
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
            </NumberRow>
          : null}
        </>
      : <>
          <NumberRow label="Sets">
            <Stepper name={`Sets (${lift})`} value={entry.sets} min={1} max={MAX_SETS} onChange={(v) => set('sets', v)} />
          </NumberRow>
          {progression === 'double' ?
            <>
              <NumberRow label="Fewest reps">
                <Stepper name={`Fewest reps (${lift})`} value={entry.repsLow} min={1} max={entry.repsHigh} onChange={(v) => set('repsLow', v)} />
              </NumberRow>
              <NumberRow label="Most reps">
                <Stepper name={`Most reps (${lift})`} value={entry.repsHigh} min={entry.repsLow} max={MAX_REPS} onChange={(v) => set('repsHigh', v)} />
              </NumberRow>
            </>
          : <NumberRow label="Reps">
              <Stepper
                name={`Reps (${lift})`}
                value={entry.repsHigh}
                min={1}
                max={MAX_REPS}
                // Only the top of the range is shown, so the bottom follows it down.
                onChange={(v) => onChange({ ...entry, repsHigh: v, repsLow: Math.min(entry.repsLow, v) })}
              />
            </NumberRow>
          }
          {progression === 'double' || progression === 'manual' ?
            <NumberRow label="Weight">
              <Stepper name={`Weight (${lift})`} value={entry.weight} step={2.5} max={MAX_WEIGHT} format={weight} onChange={(v) => set('weight', v)} />
            </NumberRow>
          : null}
          {progression === 'percent_wave' ?
            <>
              <NumberRow label="Training max">
                <Stepper name={`Training max (${lift})`} value={entry.trainingMax} step={5} max={MAX_WEIGHT} format={weight} onChange={(v) => set('trainingMax', v)} />
              </NumberRow>
              <NumberRow label="Percent of training max">
                <Stepper
                  name={`Percent of training max (${lift})`}
                  value={entry.percent}
                  step={5}
                  max={100}
                  format={(v) => `${v}%`}
                  onChange={(v) => set('percent', v)}
                />
              </NumberRow>
            </>
          : null}
          {progression === 'rpe' ?
            <NumberRow label="RPE">
              <Stepper name={`RPE (${lift})`} value={entry.rpe} step={0.5} min={5} max={10} onChange={(v) => set('rpe', v)} />
            </NumberRow>
          : null}
        </>
      }
      </View>
      : null}
    </View>
  );
}

/**
 * A closed pool row's one line (#3517): when the lift is used, then what it does, "Always · 3 sets
 * of 10–12 reps at 25 lbs", or its style.
 */
function poolRowSummary(entry: FocusPoolEntry, progression: FocusBlock['progression'], weight: (value: number) => string): string {
  const include = entry.include === 'rule' ? INCLUDE_LABELS.auto : INCLUDE_LABELS[entry.include];
  const work =
    entry.style ? FOCUS_STYLE_LABELS[entry.style]
    : progression === 'double' ? `${entry.sets} sets of ${entry.repsLow}–${entry.repsHigh} reps at ${weight(entry.weight)}`
    : progression === 'manual' ? `${entry.sets} sets of ${entry.repsHigh} reps at ${weight(entry.weight)}`
    : progression === 'percent_wave' ? `${entry.sets} sets of ${entry.repsHigh} reps at ${entry.percent}% of training max`
    : `${entry.sets} sets of ${entry.repsHigh} reps at RPE ${entry.rpe}`;
  return `${include} · ${work}`;
}

/** A labelled switch, a row at least 48 dp tall, the web's checkbox on a phone. */
function Toggle({ label, value, onChange }: { label: string; value: boolean; onChange: (value: boolean) => void }) {
  const { theme } = useTheme();
  return (
    <View style={{ minHeight: 48, flexDirection: 'row', alignItems: 'center', gap: 12 }}>
      <Text importantForAccessibility="no" style={{ flex: 1, fontSize: 16, color: theme.colorText }}>
        {label}
      </Text>
      <Switch accessibilityLabel={label} value={value} onValueChange={onChange} />
    </View>
  );
}

/** A number's label on the left and its stepper on the right, as the timer's rows. */
function NumberRow({ label, children }: { label: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View style={{ flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between', gap: 8 }}>
      <Text importantForAccessibility="no" style={{ flex: 1, fontSize: 16, color: theme.colorText }}>
        {label}
      </Text>
      {children}
    </View>
  );
}

/** A wave lift's weeks, each with its sets, then when its max rises (#2582). */
function WaveWeeks({ weeks, raise, note }: { weeks: readonly string[]; raise: string; note?: string | undefined }) {
  const { theme } = useTheme();
  const muted = { fontSize: 14, color: theme.colorTextMuted } as const;
  return (
    <View style={{ gap: 2 }}>
      <View accessibilityRole="list" accessibilityLabel="The wave’s weeks">
        {weeks.map((week) => (
          <Text key={week} style={muted}>
            • {week}
          </Text>
        ))}
      </View>
      <Text style={muted}>{raise}</Text>
      {note ? <Text style={muted}>{note}</Text> : null}
    </View>
  );
}

function StyleTerm({ term, children }: { term: string; children: ReactNode }) {
  const { theme } = useTheme();
  return (
    <View>
      <Text style={{ fontSize: 14, fontWeight: '700', color: theme.colorText }}>{term}</Text>
      <Text style={{ fontSize: 14, color: theme.colorTextMuted }}>{children}</Text>
    </View>
  );
}

/** A link to a glossary term, which the Glossary screen scrolls to (#2414). */
function GlossaryLink({ term, children }: { term: string; children: string }) {
  const { theme } = useTheme();
  return (
    <Link href={{ pathname: '/glossary', params: { term } }} style={{ color: theme.colorAccentText, textDecorationLine: 'underline' }}>
      {children}
    </Link>
  );
}
