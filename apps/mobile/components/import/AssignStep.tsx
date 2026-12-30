import type { AssignLift, ImportAssignResponse, LiftProgressionType, MacrocycleStatus } from '@lifting-logbook/types';
import { LIFT_PROGRESSION_TYPES, MACROCYCLE_STATUSES } from '@lifting-logbook/types/values';
import { PROGRAMS, PROGRESSION_LABELS } from '@lifting-logbook/view-models';
import { STATUS_LABEL, STATUS_MARK } from '@lifting-logbook/view-models/history';
import {
  canFile,
  canMoveStart,
  choicesFor,
  continueTarget,
  continuing,
  decisionsLeftText,
  effectiveStretches,
  endOf,
  everyProgramNote,
  everyStatusNote,
  fileAllWithEarlier,
  fileSession,
  fmtDay,
  isConfirmed,
  isSettled,
  joinWithPrevious,
  liftProgression,
  moveStart,
  openDecisions,
  outsideLifts,
  overlaps,
  pendingSessions,
  previousStretchId,
  programNamer,
  SESSION_CHOICES,
  setEveryProgram,
  setEveryStatus,
  setProgram,
  setStatus,
  splitAtLargestGap,
  startOf,
  startWhy,
  statusText,
  statusWhy,
  storedNote,
  storedPlacement,
  stretchName,
  withMember,
  withoutWithdrawnContinue,
  type AssignDraft,
  type OverwriteCountsLoader,
  type SuggestState,
  type SuggestionAnswer,
} from '@lifting-logbook/view-models/import';
import { useState } from 'react';
import { Pressable, Text, View } from 'react-native';

import { useTheme } from '../../theme';
import { Button } from '../Button';
import { ChoiceSheet } from '../ChoiceSheet';
import { Body, ContinuePanel, EveryPanel, OverwritePanel, Panel } from './AssignPanels';
import { AssignSuggestions } from './AssignSuggestions';
import { Hint, Note, NoteText, StepTitle } from './parts';

/** A macrocycle's status as text with its mark, so it doesn't rest on color. */
function Badge({ status }: { status: MacrocycleStatus | null }) {
  const { theme } = useTheme();
  return (
    <Text style={{ fontSize: 14, fontWeight: '600', color: theme.colorTextHeading }}>
      <Text importantForAccessibility="no">{STATUS_MARK[status ?? 'unset']} </Text>
      {statusText(status)}
    </Text>
  );
}

/**
 * The Assign step on the phone (#3290): the server's grouping of a lift-history file into
 * macrocycles, for the lifter to change before the dry run, as the web's step (#1256) does. The
 * wizard owns the draft; this renders it and reports edits.
 */
export function AssignStep({
  res,
  draft,
  onChange: reportChange,
  onConfirmLift,
  liftSaves,
  failedLiftSaves,
  onSaveLift,
  suggestions,
  overwriteCounts,
  targets,
}: {
  res: ImportAssignResponse;
  draft: AssignDraft;
  onChange: (next: AssignDraft) => void;
  onConfirmLift: (name: string, progression: LiftProgressionType) => void;
  liftSaves: ReadonlyMap<string, LiftProgressionType>;
  failedLiftSaves: ReadonlySet<string>;
  onSaveLift: (lift: AssignLift, progression: LiftProgressionType) => void;
  suggestions: {
    state: SuggestState;
    notes: boolean;
    onNotesChange: (notes: boolean) => void;
    onAnswer: (yes: boolean) => void;
    answers: Readonly<Record<number, SuggestionAnswer>>;
    onAnswerSuggestion: (index: number, answer: SuggestionAnswer) => void;
  };
  overwriteCounts: OverwriteCountsLoader;
  /** The programs the lifter can import to; a template among them isn't warned about. */
  targets: readonly string[];
}) {
  const { theme } = useTheme();
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // The stretch whose start the lifter last moved, which is read out as it now runs (#1870).
  const [moved, setMoved] = useState<string | null>(null);
  const [everyNote, setEveryNote] = useState('');
  // An edit that withdraws the continue offer drops the lifter's choices for it (#1180).
  const onChange = (next: AssignDraft) => {
    setMoved(null);
    setEveryNote('');
    reportChange(withoutWithdrawnContinue(next, res));
  };
  const name = programNamer(res);
  const effective = effectiveStretches(draft, res);
  const offered = continueTarget(draft, res, effective);
  const continued = continuing(draft, res, effective);
  // A continued run is in progress whatever status it was given (#1180).
  const stretches = effective.map((s) => (s.id === continued?.id ? { ...s, status: 'in-progress' as const, statusChosen: false } : s));
  const pairs = overlaps(stretches);
  const overlapping = new Set(res.exported ? [] : pairs.flatMap(([a, b]) => [a.id, b.id]));
  const pending = pendingSessions(res);
  const left = openDecisions(draft, res);
  const lone = pending.filter((p) => !p.unnumbered && draft.filed[p.session.date] === undefined);
  const programIds = [...new Set([...res.programs.map((p) => p.id), ...stretches.map((s) => s.program)])];
  const programOptions = programIds.map((id) => ({ value: id, label: name(id) }));
  // Templates the Programs page doesn't offer, so the lifter can't make them active (#1454).
  const unpickable = [...new Set(stretches.map((s) => s.program))].filter(
    (id) => PROGRAMS.find((p) => p.id === id)?.available === false && !targets.includes(id),
  );
  const toggle = (id: string, on: boolean) => setOpen((prev) => withMember(prev, id, on));
  // A stretch the lifter is editing stays open, so settling it doesn't collapse it under them.
  const editStretch = (id: string, next: AssignDraft) => {
    toggle(id, true);
    onChange(next);
  };
  const movedStretch = stretches.find((s) => s.id === moved);
  const movedNote = movedStretch && storedPlacement(movedStretch);
  const movedText = movedStretch
    ? [
        `${stretchName(movedStretch, name)} now runs to ${fmtDay(endOf(movedStretch))}, ${movedStretch.sessions.length} workouts.`,
        movedStretch.status && `${STATUS_LABEL[movedStretch.status]}.`,
        movedNote === null ? 'Where it meets stored macrocycles is known once you preview.' : movedNote && storedNote(movedNote, name),
      ]
        .filter(Boolean)
        .join(' ')
    : '';

  return (
    <View style={{ gap: 16 }} testID="assign-step">
      <StepTitle>Assign your history to macrocycles</StepTitle>
      <Hint>
        We grouped your workouts using their dates. These are suggestions: change anything before you continue. Macrocycles are numbered by date, so yours may be renumbered.
      </Hint>

      <AssignSuggestions res={res} draft={draft} onChange={onChange} programName={name} {...suggestions} />

      <Body testID="assign-summary">{`${res.sessions} workout${res.sessions === 1 ? '' : 's'} in ${stretches.length} macrocycle${stretches.length === 1 ? '' : 's'}.`}</Body>
      {res.undatedRows > 0 ? (
        <Note testID="assign-undated">{`${res.undatedRows} row${res.undatedRows === 1 ? ' has' : 's have'} no date. They can’t be placed in a macrocycle, so they won’t be imported.`}</Note>
      ) : null}
      {res.nonCycle.length > 0 ? (
        <Note>{`${res.nonCycle.length} workout${res.nonCycle.length === 1 ? ' is' : 's are'} marked non-cycle in the file and will be stored outside any macrocycle.`}</Note>
      ) : null}
      {unpickable.map((id) => (
        <Note key={id} testID="assign-unpickable">
          {`${name(id)} isn’t offered on the Programs page, so it can’t become your active program. Its macrocycles are still listed under it in History, where this import can be undone.`}
        </Note>
      ))}
      {res.split ? (
        <Note testID="assign-split">
          {`${res.split.changes} one-rep-max row${res.split.changes === 1 ? '' : 's'} would change a training max.${
            res.split.olderThanCurrent > 0
              ? ` ${res.split.olderThanCurrent} ${res.split.olderThanCurrent === 1 ? 'is' : 'are'} older than that program’s current max and won’t.`
              : ''
          }`}
        </Note>
      ) : null}
      {res.conflicts.map((c) =>
        c.kind === 'gap-inside-number' ? (
          <Note key={`gap-${c.stretch}`}>
            {`Your file numbers the workouts on both sides of a ${c.days}-day break (${fmtDay(c.from)} to ${fmtDay(c.to)}) as one macrocycle. We kept your numbering.`}
          </Note>
        ) : null,
      )}

      {pairs.length > 0 ? (
        res.exported ? (
          <Note>Some macrocycles in this export share dates. They’re kept as the export has them.</Note>
        ) : (
          <Panel title="MACROCYCLES SHARE DATES" testID="assign-overlaps">
            {pairs.map(([a, b]) => (
              <Body key={`${a.id}-${b.id}`}>{`${stretchName(a, name)} and ${stretchName(b, name)} overlap. Join them, or move a boundary so they don’t.`}</Body>
            ))}
          </Panel>
        )
      ) : null}

      {pending.length > 0 ? (
        <Panel title="YOUR CALL" testID="assign-pending">
          {lone.length > 1 ? (
            <Button
              label={`Keep every break: file the ${lone.length} one-lift workouts with the macrocycle before each`}
              variant="secondary"
              onPress={() => onChange(fileAllWithEarlier(draft, res))}
            />
          ) : null}
          {pending.map((p) => {
            const day = fmtDay(p.session.date);
            const chosen = draft.filed[p.session.date];
            return (
              <View key={p.session.date} style={{ gap: 8, paddingTop: 8, borderTopWidth: 1, borderColor: theme.colorBorder }}>
                <Text accessibilityRole="header" style={{ fontSize: 16, fontWeight: '700', color: theme.colorTextHeading }}>
                  {p.unnumbered ? `Workout on ${day} has no macrocycle number` : `One-lift workout on ${day}, in a break`}
                </Text>
                <Hint>
                  {`${p.session.lifts.join(', ')}${p.daysAfterPrevious !== null ? `, ${p.daysAfterPrevious} days after the workout before it` : ''}${
                    p.daysBeforeNext !== null ? `, ${p.daysBeforeNext} days before the next` : ''
                  }.`}
                </Hint>
                {/* A place it can't be filed isn't offered, rather than shown and refusing the tap. */}
                {choicesFor(p, res)
                  .filter((choice) => !((choice === 'earlier' || choice === 'later') && !canFile(draft, p.session.date, choice)))
                  .map((choice) => {
                    const { label, name: controlName } = SESSION_CHOICES[choice];
                    const on = chosen === choice;
                    return (
                      <Button
                        key={choice}
                        label={on ? `✓ ${label}` : label}
                        variant={on ? 'primary' : 'secondary'}
                        accessibilityLabel={`${controlName(day)}${on ? ', chosen' : ''}`}
                        onPress={() => onChange(fileSession(draft, p.session.date, choice))}
                      />
                    );
                  })}
              </View>
            );
          })}
        </Panel>
      ) : null}

      {offered && res.continue ? <ContinuePanel offer={res.continue} label={stretchName(offered, name)} draft={draft} onChange={onChange} /> : null}

      {stretches.length > 1 ? (
        <EveryPanel
          count={stretches.length}
          programIds={programIds}
          name={name}
          continued={continued ? stretchName(continued, name) : null}
          note={everyNote}
          onNote={setEveryNote}
          onProgram={(program) => {
            const note = everyProgramNote(stretches.map((s) => s.program), program, name);
            onChange(setEveryProgram(draft, program));
            setEveryNote(note);
          }}
          onStatus={(status) => {
            const note = everyStatusNote(stretches.filter((s) => s.id !== continued?.id).map((s) => s.status), status);
            onChange(setEveryStatus(draft, status, continued ? continued.id : null));
            setEveryNote(note);
          }}
        />
      ) : null}

      <View style={{ gap: 12 }} accessibilityLabel="Macrocycles">
        {stretches.map((s, i) => {
          const label = stretchName(s, name);
          const settled = isSettled(s, overlapping, draft, res);
          const outside = outsideLifts(s, res);
          const expanded = !settled || open.has(s.id);
          const span = `${fmtDay(startOf(s))} to ${fmtDay(endOf(s))}`;
          const workouts = `${s.sessions.length}${s.source?.expectedWorkouts ? ` of ${s.source.expectedWorkouts}` : ''} workouts`;
          const placement = storedPlacement(s);
          const note = placement && storedNote(placement, name);
          const placed = s.source === null || startOf(s) !== s.source.startDate;
          const own = draft.stretches.find((x) => x.id === s.id)?.sessions.length ?? 0;
          return (
            <View key={s.id} style={{ gap: 8 }} testID="assign-stretch">
              {i > 0 && !res.exported ? (
                <View style={{ gap: 8 }}>
                  <Hint>{placed || !s.source ? 'New macrocycle: you placed this boundary' : startWhy(s.source.reasons.start, name)}</Hint>
                  <View style={{ flexDirection: 'row', flexWrap: 'wrap', gap: 8 }}>
                    {(['earlier', 'later'] as const)
                      .filter((direction) => canMoveStart(draft, s.id, direction))
                      .map((direction) => (
                        <Button
                          key={direction}
                          label={direction === 'earlier' ? '← Start earlier' : 'Start later →'}
                          variant="secondary"
                          accessibilityLabel={`Start ${label} one workout ${direction}`}
                          onPress={() => {
                            onChange(moveStart(draft, s.id, direction));
                            setMoved(s.id);
                          }}
                        />
                      ))}
                    <Button
                      label="Join"
                      variant="secondary"
                      accessibilityLabel={`Join ${label} with the macrocycle before it`}
                      onPress={() => {
                        const kept = previousStretchId(draft, s.id);
                        if (kept !== null) editStretch(kept, joinWithPrevious(draft, s.id));
                      }}
                    />
                  </View>
                </View>
              ) : null}
              {/* A settled stretch's row opens and closes it. */}
              {settled ? (
                <Pressable
                  testID="assign-settled"
                  accessibilityRole="button"
                  accessibilityState={{ expanded }}
                  accessibilityLabel={`${name(s.program)}, ${span}, ${s.sessions.length} workouts, ${statusText(s.status)}${note ? `. ${note}` : ''}`}
                  onPress={() => toggle(s.id, !expanded)}
                  style={({ pressed }) => ({
                    minHeight: 48,
                    padding: 12,
                    gap: 4,
                    borderRadius: 8,
                    borderWidth: 1,
                    borderColor: theme.colorBorder,
                    backgroundColor: pressed ? theme.colorSurfaceAlt : theme.colorSurface,
                  })}
                >
                  <Text style={{ fontSize: 15, color: theme.colorText }}>{`${expanded ? '▾' : '▸'} ${name(s.program)} · ${span} · ${s.sessions.length} workouts`}</Text>
                  {note ? <Hint>{note}</Hint> : null}
                  <Badge status={s.status} />
                </Pressable>
              ) : null}
              {expanded ? (
                <View
                  testID="assign-card"
                  accessibilityLabel={label}
                  style={{ gap: 10, padding: 12, borderRadius: 8, borderWidth: 1, borderColor: theme.colorBorderStrong, backgroundColor: theme.colorSurface }}
                >
                  <Text accessibilityRole="header" style={{ fontSize: 17, fontWeight: '700', color: theme.colorTextHeading }}>
                    {`${name(s.program)} · ${span}`}
                  </Text>
                  <Badge status={s.status} />
                  {note ? <Hint>{note}</Hint> : null}
                  {placement === null ? <Hint>You changed this stretch, so where it meets stored macrocycles is known once you preview.</Hint> : null}
                  <Hint>{`${workouts}.${s.source && !s.statusChosen && s.status === s.source.status ? ` ${statusWhy(s.source.reasons.status)}` : ''}`}</Hint>
                  {outside.length > 0 ? (
                    <View style={{ gap: 8 }}>
                      <Hint>
                        {`${outside.map((l) => l.name).join(', ')} ${outside.length === 1 ? 'isn’t' : 'aren’t'} in ${name(s.program)}, so no program row says how ${
                          outside.length === 1 ? 'it progresses' : 'they progress'
                        }. Confirm each progression or change it. A change is saved to the lift.`}
                      </Hint>
                      {outside.map((lift) => {
                        const confirmed = isConfirmed(draft, lift.name);
                        // While a change saves, its picker shows the new value; a failed save puts the old one back and says so.
                        const saving = liftSaves.get(lift.name);
                        return (
                          <View key={lift.name} style={{ gap: 8 }}>
                            <ChoiceSheet
                              label={`${lift.name} progression`}
                              options={LIFT_PROGRESSION_TYPES.map((type) => ({ value: type, label: PROGRESSION_LABELS[type] }))}
                              value={saving ?? liftProgression(draft, lift)}
                              onChange={(v) => {
                                // One save at a time, so they can't land out of order.
                                const value = LIFT_PROGRESSION_TYPES.find((type) => type === v);
                                if (!value || saving !== undefined) return;
                                toggle(s.id, true);
                                onSaveLift(lift, value);
                              }}
                            />
                            <Button
                              label={confirmed ? 'Confirmed' : saving !== undefined ? 'Saving…' : 'Confirm'}
                              variant={confirmed ? 'secondary' : 'primary'}
                              disabled={saving !== undefined || confirmed}
                              accessibilityLabel={`Confirm the progression for ${lift.name} in ${label}`}
                              onPress={() => {
                                toggle(s.id, true);
                                onConfirmLift(lift.name, lift.progression);
                              }}
                            />
                            {failedLiftSaves.has(lift.name) ? (
                              <Note tone="error" alert>
                                <NoteText tone="error">{`Couldn’t save the progression for ${lift.name}. Try again.`}</NoteText>
                              </Note>
                            ) : null}
                          </View>
                        );
                      })}
                    </View>
                  ) : null}
                  {s.source && !s.source.matched && s.program === s.source.program ? (
                    <Hint>{`These workouts fit no program you have. They’ll be stored under ${name(s.program)} and flagged as unmatched.`}</Hint>
                  ) : null}
                  <ChoiceSheet label="Program" options={programOptions} value={s.program} onChange={(v) => editStretch(s.id, setProgram(draft, s.id, v))} />
                  {s.id === continued?.id ? (
                    <Hint>{`Status: ${STATUS_LABEL['in-progress']}. It continues as your current macrocycle, so it’s in progress.`}</Hint>
                  ) : (
                    <ChoiceSheet
                      label="Status"
                      options={[...(s.status === null ? [{ value: '', label: 'Choose a status' }] : []), ...MACROCYCLE_STATUSES.map((st) => ({ value: st, label: STATUS_LABEL[st] }))]}
                      value={s.status ?? ''}
                      onChange={(v) => {
                        const value = MACROCYCLE_STATUSES.find((st) => st === v);
                        if (value) editStretch(s.id, setStatus(draft, s.id, value));
                      }}
                    />
                  )}
                  {/* Filed lone sessions stay where they were filed, so only the stretch's own sessions split. */}
                  {!res.exported && own > 1 ? (
                    <Button
                      label="Split at largest gap"
                      variant="secondary"
                      accessibilityLabel={`Split at largest gap: ${label}`}
                      onPress={() => editStretch(s.id, splitAtLargestGap(draft, s.id))}
                    />
                  ) : null}
                </View>
              ) : null}
            </View>
          );
        })}
      </View>

      <OverwritePanel draft={draft} onChange={onChange} counts={overwriteCounts} />

      <View accessibilityLiveRegion="polite" testID="assign-moved">
        {movedText ? <Hint>{movedText}</Hint> : null}
      </View>
      <View accessibilityLiveRegion="polite">
        <Body testID="assign-decisions">{decisionsLeftText(left)}</Body>
      </View>
    </View>
  );
}
