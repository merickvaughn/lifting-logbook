'use client';

import { useEffect, useId, useState, type ComponentProps } from 'react';
import { LIFT_PROGRESSION_TYPES, MACROCYCLE_STATUSES } from '@lifting-logbook/types/values';
import type {
  AssignContinueMax,
  AssignContinueOffer,
  AssignLift,
  AssignStartReason,
  AssignStatusReason,
  AssignStoredPlacement,
  ImportAssignResponse,
  ImportOverwriteCounts,
  LiftProgressionType,
  MacrocycleStatus,
} from '@lifting-logbook/types';
import { PROGRAMS, PROGRESSION_LABELS } from '@lifting-logbook/view-models';
import { STATUS_LABEL, STATUS_MARK } from '@/lib/macrocycleStatus';
import {
  canFile,
  canMoveStart,
  confirmOverwrite,
  choicesFor,
  continueTarget,
  continuing,
  effectiveStretches,
  endOf,
  fileAllWithEarlier,
  fileSession,
  fmtDay,
  isConfirmed,
  isSettled,
  joinWithPrevious,
  liftProgression,
  maxChoice,
  moveStart,
  openContinueDecisions,
  openDecisions,
  outsideLifts,
  overlaps,
  pendingSessions,
  previousStretchId,
  rangeReady,
  setContinuing,
  setEndLive,
  setEveryProgram,
  setEveryStatus,
  setMaxChoice,
  setOverwriteKind,
  setOverwriteRange,
  setProgram,
  setReplacing,
  setStatus,
  splitAtLargestGap,
  startOf,
  storedPlacement,
  stretchName,
  withMember,
  withoutWithdrawnContinue,
  type AssignDraft,
  type ContinueMaxChoice,
  type CountsRead,
  type OverwriteDraft,
  type SessionChoice,
} from '@lifting-logbook/view-models/import';
import AssignSuggestions from './AssignSuggestions';
import styles from './AssignStep.module.css';

/** A program's display name: a custom program's own, or the built-in catalog's. */
function programNamer(res: ImportAssignResponse): (id: string) => string {
  const custom = new Map(res.programs.map((p) => [p.id, p.name]));
  return (id) => custom.get(id) ?? PROGRAMS.find((p) => p.id === id)?.name ?? id;
}

function startWhy(reason: AssignStartReason, name: (id: string) => string): string {
  switch (reason.kind) {
    case 'first-session':
      return 'The first workout in the file';
    case 'gap':
      return `New macrocycle: a ${reason.days}-day break`;
    case 'previous-run-finished':
      return 'New macrocycle: the run before it was finished';
    case 'program-column-changed':
      return `New macrocycle: the file’s Program column changes to ${name(reason.to)}`;
    case 'lift-outside-program':
      return `New macrocycle: ${reason.lifts.join(', ')} isn’t in the program before it`;
    case 'set-order-changed':
      return 'New macrocycle: the order of sets changes';
    case 'previous-fits-no-program':
      return 'New macrocycle: the workouts before it fit no program';
    case 'workout-number-fell-back':
      return `New macrocycle: the workout number drops from ${reason.from} to ${reason.to}`;
    case 'file-macrocycle':
      return `Your file’s macrocycle ${reason.macrocycleNum}`;
  }
}

function statusWhy(reason: AssignStatusReason): string {
  switch (reason.kind) {
    case 'all-workouts-done':
      return 'Every workout of the program was done.';
    case 'next-is-restart':
      return 'The program starts again after it.';
    case 'next-is-different-program':
      return 'A different program follows it.';
    case 'next-is-unmatched':
      return 'Workouts that fit no program follow it.';
    case 'last-session-stale':
      return `The last workout was ${reason.daysBeforeImport} days before this import.`;
    case 'past-expected-length':
      return `${reason.weeksSinceStart} weeks since it started, past the program’s length.`;
    case 'inside-expected-length':
      return `${reason.weeksSinceStart} weeks since it started, inside the program’s length.`;
    case 'open-ended':
      return 'A custom program has no set length, so choose a status.';
    case 'unmatched':
      return 'These workouts fit no program you have, so choose a status.';
  }
}

const statusClass = (status: MacrocycleStatus | null) => styles[`status-${status ?? 'unset'}`];
const statusText = (status: MacrocycleStatus | null) => (status ? STATUS_LABEL[status] : 'Status needed');

/**
 * How a stretch, as the server suggested it, meets stored macrocycles (#1294, decision 14). Null
 * when it forms a macrocycle of its own.
 */
function storedNote(stored: AssignStoredPlacement, name: (id: string) => string): string | null {
  switch (stored.kind) {
    case 'new':
      return null;
    case 'already-imported':
      return 'Already imported: every row is already stored, so this writes nothing.';
    case 'joins': {
      const n = stored.newWorkouts;
      return `${n} new workout${n === 1 ? '' : 's'} join${n === 1 ? 's' : ''} macrocycle ${stored.macrocycleNum}.`;
    }
    case 'overlaps':
      return `Overlaps stored macrocycles it can’t join: ${stored.macrocycles
        .map((m) => `${name(m.program)} macrocycle ${m.macrocycleNum}`)
        .join(', ')}. It forms its own.`;
  }
}

function Badge({ status }: { status: MacrocycleStatus | null }) {
  return (
    <span className={styles.badge}>
      <span className={styles.mark} aria-hidden="true">
        {STATUS_MARK[status ?? 'unset']}
      </span>
      {statusText(status)}
    </span>
  );
}

/** Each control's name holds its visible label, so a voice command naming the label finds it. */
const CHOICES: Record<SessionChoice, { label: string; name: (day: string) => string }> = {
  earlier: { label: 'With the earlier macrocycle', name: (d) => `File the ${d} workout with the earlier macrocycle` },
  later: { label: 'With the later macrocycle', name: (d) => `File the ${d} workout with the later macrocycle` },
  'non-cycle': { label: 'As a non-cycle workout', name: (d) => `Store the ${d} workout as a non-cycle workout` },
  exclude: { label: 'Leave out', name: (d) => `Leave out the ${d} workout` },
};

/** A stretch's card, which focus moves to after an edit removes the control that made it. */
const cardId = (id: string) => `assign-card-${id}`;
const DECISIONS_ID = 'assign-decisions';
const HEADING_ID = 'assign-heading';
/** Marks a control that is an open decision, which "Go to the first decision" focuses (#1870). */
const OPEN_DECISION = 'data-open-decision';
const openDecision = (open: boolean) => (open ? { [OPEN_DECISION]: '' } : {});
const CONTINUE_ID = 'assign-continue';
const CONTINUE_LOCK_ID = 'assign-continue-lock';

const weightText = (weight: number | null) => (weight === null ? 'none' : `${weight}`);

/**
 * The offer to continue the file's last run as the current macrocycle (#1180, decisions 2 and
 * 10). Continuing ends the program's live macrocycle, or removes it when it holds no sets (#1354),
 * which needs the lifter's agreement, and
 * sets each lift's training max as the lifter chooses: keep the current one (the default), take
 * the value the run's sets compute, or enter one. A lift with no max needs a value.
 */
function ContinuePanel({
  offer,
  label,
  draft,
  onChange,
}: {
  offer: AssignContinueOffer;
  label: string;
  draft: AssignDraft;
  onChange: (next: AssignDraft) => void;
}) {
  const on = draft.continued !== null;
  const live = offer.live;
  return (
    <section className={styles.decide} aria-labelledby={CONTINUE_ID}>
      <p className={styles.eyebrow} id={CONTINUE_ID}>
        YOUR CURRENT MACROCYCLE
      </p>
      <p className={styles.reason}>
        {label} has workouts left and its last workout was recent. You can continue it in the app as your current
        macrocycle, or keep it as history.
      </p>
      <label className={styles.fields}>
        <input type="checkbox" checked={on} onChange={(e) => onChange(setContinuing(draft, e.target.checked))} />
        Continue {label} as my current macrocycle
      </label>
      {on && live && (
        <label className={styles.fields}>
          <input
            type="checkbox"
            checked={draft.continued?.endLive ?? false}
            onChange={(e) => onChange(setEndLive(draft, e.target.checked))}
          />
          {live.sets === 0 ? (
            <>
              Remove macrocycle {live.macrocycleNum}, your current one in this program, which holds no sets. Undoing the
              import brings it back.
            </>
          ) : (
            <>
              End macrocycle {live.macrocycleNum}, your current one in this program, which holds {live.sets} set
              {live.sets === 1 ? '' : 's'}. Its sets stay in its history.
            </>
          )}
        </label>
      )}
      {on && (
        <fieldset className={styles.lifts}>
          <legend className={styles.reason}>Training maxes</legend>
          <ul className={styles.list}>
            {offer.maxes.map((max) => (
              <ContinueMaxRow key={max.lift} max={max} draft={draft} onChange={onChange} />
            ))}
          </ul>
        </fieldset>
      )}
    </section>
  );
}

function ContinueMaxRow({
  max,
  draft,
  onChange,
}: {
  max: AssignContinueMax;
  draft: AssignDraft;
  onChange: (next: AssignDraft) => void;
}) {
  const choice = maxChoice(draft, max);
  const groupName = `continue-max-${max.lift}`;
  const noteId = useId();
  const missing = choice.kind === 'value' && (choice.weight === null || choice.weight <= 0);
  const radio = (kind: ContinueMaxChoice['kind'], text: string, disabled: boolean) => (
    <label>
      <input
        type="radio"
        name={groupName}
        checked={choice.kind === kind}
        disabled={disabled}
        onChange={() =>
          onChange(setMaxChoice(draft, max.lift, kind === 'value' ? { kind, weight: null } : { kind }))
        }
      />
      {text}
    </label>
  );
  return (
    <li>
      <div className={styles.fields} role="radiogroup" aria-label={`Training max for ${max.name}`}>
        <span>{max.name}</span>
        {radio('keep', `Keep current (${weightText(max.current)})`, max.current === null)}
        {radio('computed', `Use computed (${max.computed === null ? 'no change' : max.computed})`, max.computed === null)}
        {radio('value', 'Enter a value', false)}
        {choice.kind === 'value' && (
          <input
            type="number"
            min={0.01}
            step="any"
            inputMode="decimal"
            required
            aria-label={`New training max for ${max.name}`}
            aria-invalid={missing}
            aria-describedby={missing ? noteId : undefined}
            value={choice.weight ?? ''}
            onChange={(e) => {
              const weight = e.target.value === '' ? null : Number(e.target.value);
              onChange(setMaxChoice(draft, max.lift, { kind: 'value', weight: Number.isFinite(weight) ? weight : null }));
            }}
          />
        )}
        {missing && (
          <span className={styles.reason} id={noteId}>
            Enter a training max above 0.
          </span>
        )}
      </div>
    </li>
  );
}

const plural = (n: number, word: string) => `${n} ${word}${n === 1 ? '' : 's'}`;

/** What a replace removes and shortens, in a sentence. */
export function overwriteSummary(c: ImportOverwriteCounts): string {
  if (c.sets === 0 && c.macrocycles === 0 && c.shortened === 0) return 'Nothing stored is in this scope.';
  const current = c.current > 0 ? `, ${c.current === 1 ? 'one of them your current macrocycle' : `${c.current} of them current`}` : '';
  const removes = `Removes ${plural(c.sets, 'set')} and ${plural(c.macrocycles, 'macrocycle')}${current}.`;
  return c.shortened > 0 ? `${removes} Shortens ${plural(c.shortened, 'macrocycle')} at the range’s edges.` : removes;
}

const EVERY_ID = 'assign-every';

/**
 * Sets every macrocycle's program or status at once (#1492), collapsed cards included. A choice
 * applies only on its button, so browsing a select by keyboard rewrites nothing.
 */
function EveryPanel({
  count,
  programIds,
  name,
  continued,
  note,
  onNote,
  onProgram,
  onStatus,
}: {
  count: number;
  programIds: readonly string[];
  name: (id: string) => string;
  /** The name of the run continued as the current macrocycle, which keeps its status. */
  continued: string | null;
  /** What the last change did. */
  note: string;
  /** Says why a button did nothing. */
  onNote: (note: string) => void;
  onProgram: (program: string) => void;
  onStatus: (status: MacrocycleStatus) => void;
}) {
  const [program, setProgramChoice] = useState('');
  const [status, setStatusChoice] = useState<MacrocycleStatus | ''>('');
  return (
    <section className={styles.decide} aria-labelledby={EVERY_ID}>
      <p className={styles.eyebrow} id={EVERY_ID}>
        EVERY MACROCYCLE
      </p>
      <p className={styles.reason}>
        Set all {count} at once. This replaces each one’s own program or status, including ones you changed. You
        can change each one again below.
      </p>
      <div className={styles.fields}>
        <label>
          Program
          <select
            aria-label="Program for every macrocycle"
            value={program}
            onChange={(e) => setProgramChoice(e.target.value)}
          >
            <option value="">Choose a program</option>
            {programIds.map((id) => (
              <option key={id} value={id}>
                {name(id)}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={styles.btn}
          aria-disabled={!program || undefined}
          onClick={() => {
            if (!program) return onNote('Choose a program first.');
            onProgram(program);
            // Back to "Choose…", so the select doesn't suggest every macrocycle still has it after a card changes.
            setProgramChoice('');
          }}
        >
          Apply program to all
        </button>
      </div>
      <div className={styles.fields}>
        <label>
          Status
          <select
            aria-label="Status for every macrocycle"
            value={status}
            onChange={(e) => setStatusChoice(MACROCYCLE_STATUSES.find((s) => s === e.target.value) ?? '')}
          >
            <option value="">Choose a status</option>
            {MACROCYCLE_STATUSES.map((s) => (
              <option key={s} value={s}>
                {STATUS_LABEL[s]}
              </option>
            ))}
          </select>
        </label>
        <button
          type="button"
          className={styles.btn}
          aria-disabled={!status || undefined}
          onClick={() => {
            if (!status) return onNote('Choose a status first.');
            onStatus(status);
            setStatusChoice('');
          }}
        >
          Apply status to all
        </button>
      </div>
      {continued && (
        <p className={styles.reason}>
          {continued} continues as your current macrocycle, so its status stays In progress.
        </p>
      )}
      <p className={styles.summary} role="status" data-testid="assign-every-note">
        {note}
      </p>
    </section>
  );
}

const OVERWRITE_ID = 'assign-overwrite';

const SCOPES: Array<{ kind: OverwriteDraft['kind']; label: string; detail: string }> = [
  {
    kind: 'all',
    label: 'All history',
    detail: 'Every macrocycle and set in every program, current macrocycles and non-cycle workouts included.',
  },
  {
    kind: 'imported',
    label: 'All imported history',
    detail: 'Keeps the macrocycles you started in the app and the workouts you recorded by hand.',
  },
  {
    kind: 'range',
    label: 'A date range',
    detail: 'The sets between two days. A macrocycle that runs past either day is shortened, not removed.',
  },
];

/** Reading what the scopes hold from the server, which the wizard does. */
export interface OverwriteCountsLoader {
  /** Reads what all and all imported history hold. */
  loadScopes: () => void;
  loadRange: (from: string, to: string) => void;
  scopes: CountsRead;
  range: CountsRead;
}

/**
 * How long a range's days must stay put before it's counted, so typing a year into a date field
 * reads the history once rather than once per valid date along the way.
 */
export const RANGE_COUNT_DELAY_MS = 400;

/**
 * Adding this import to stored history, the default, or replacing some of it (#1182, decision 19):
 * all of it, all imported history, or a date range. The lifter sees what the scope removes and
 * confirms it before Preview. A backup of what's replaced is kept, and undoing the import puts it back.
 */
function OverwritePanel({
  draft,
  onChange,
  counts,
}: {
  draft: AssignDraft;
  onChange: (next: AssignDraft) => void;
  counts: OverwriteCountsLoader;
}) {
  const overwrite = draft.overwrite;
  const summaryId = useId();
  const ready = overwrite?.kind === 'range' && rangeReady(overwrite);
  const { loadScopes, loadRange } = counts;
  const from = overwrite?.from ?? '';
  const to = overwrite?.to ?? '';
  const uncounted = ready && overwrite.counts === null;
  const unread = !!overwrite && overwrite.scopes === null;
  // The scopes are counted once Replace is picked, and again after a commit found newer counts.
  // A failure waits for the lifter's retry.
  useEffect(() => {
    if (unread) loadScopes();
  }, [unread, loadScopes]);
  // A range is counted once both days are entered and have stayed put a moment.
  useEffect(() => {
    if (!uncounted) return;
    const timer = setTimeout(() => loadRange(from, to), RANGE_COUNT_DELAY_MS);
    return () => clearTimeout(timer);
  }, [uncounted, from, to, loadRange]);
  const retry =
    counts.scopes === 'failed'
      ? loadScopes
      : uncounted && counts.range === 'failed'
        ? () => loadRange(from, to)
        : null;

  return (
    <section className={styles.decide} aria-labelledby={OVERWRITE_ID}>
      <p className={styles.eyebrow} id={OVERWRITE_ID}>
        YOUR STORED HISTORY
      </p>
      <div className={styles.fields} role="radiogroup" aria-label="Add to or replace your stored history">
        <label>
          <input type="radio" name="overwrite" checked={!overwrite} onChange={() => onChange(setReplacing(draft, false))} />
          Add this import to my stored history
        </label>
        <label>
          <input type="radio" name="overwrite" checked={!!overwrite} onChange={() => onChange(setReplacing(draft, true))} />
          Replace stored history with this import
        </label>
      </div>
      {overwrite && (
        <>
          <p className={styles.reason}>
            A backup of what’s replaced is kept for 30 days. Undoing this import removes it and puts the backup back.
          </p>
          <fieldset className={styles.lifts}>
            <legend className={styles.reason}>What to replace</legend>
            <ul className={styles.list}>
              {SCOPES.map((scope) => (
                <li key={scope.kind}>
                  <label className={styles.fields}>
                    <input
                      type="radio"
                      name="overwrite-scope"
                      checked={overwrite.kind === scope.kind}
                      onChange={() => onChange(setOverwriteKind(draft, scope.kind))}
                    />
                    {scope.label}
                    {scope.kind !== 'range' && overwrite.scopes && `: ${overwriteSummary(overwrite.scopes[scope.kind])}`}
                  </label>
                  <p className={styles.reason}>{scope.detail}</p>
                </li>
              ))}
            </ul>
          </fieldset>
          {overwrite.kind === 'range' && (
            <div className={styles.fields}>
              <label>
                From
                <input
                  type="date"
                  value={overwrite.from}
                  max={overwrite.to || undefined}
                  onChange={(e) => onChange(setOverwriteRange(draft, e.target.value, overwrite.to))}
                />
              </label>
              <label>
                To
                <input
                  type="date"
                  value={overwrite.to}
                  min={overwrite.from || undefined}
                  onChange={(e) => onChange(setOverwriteRange(draft, overwrite.from, e.target.value))}
                />
              </label>
            </div>
          )}
          <p className={styles.summary} role="status" id={summaryId} data-testid="overwrite-counts">
            {overwrite.counts
              ? overwriteSummary(overwrite.counts)
              : overwrite.kind !== 'range'
                ? counts.scopes === 'failed'
                  ? 'We couldn’t count what your stored history holds.'
                  : 'Counting what your stored history holds…'
                : !rangeReady(overwrite)
                  ? 'Enter the first and last day to replace.'
                  : counts.range === 'failed'
                    ? 'We couldn’t count what this range holds.'
                    : 'Counting what this range holds…'}
          </p>
          {retry && (
            <button type="button" className={styles.btn} onClick={retry}>
              Count again
            </button>
          )}
          {overwrite.counts && (
            <label className={styles.fields}>
              <input
                type="checkbox"
                checked={overwrite.confirmed}
                aria-describedby={summaryId}
                onChange={(e) => onChange(confirmOverwrite(draft, e.target.checked))}
              />
              Replace this stored history
            </label>
          )}
        </>
      )}
    </section>
  );
}

/**
 * The Assign step (#1256): the rules' grouping of a lift-records file into macrocycles, for the
 * lifter to edit before the dry run. The wizard owns the draft; this renders it and reports edits.
 */
export default function AssignStep({
  res,
  draft,
  onChange: reportChange,
  onConfirmLift,
  liftSaves,
  failedLiftSaves,
  onSaveLift,
  focusHeading = false,
  suggestions,
  overwriteCounts,
  targets = [],
}: {
  res: ImportAssignResponse;
  draft: AssignDraft;
  onChange: (next: AssignDraft) => void;
  /**
   * Records a lift's progression as confirmed (#1212). Separate from `onChange` because a change
   * is saved first, and the draft may have moved on by the time the save returns.
   */
  onConfirmLift: (name: string, progression: LiftProgressionType) => void;
  /**
   * Changed progressions being saved, by lift name. The wizard holds the saves so Back and Next
   * wait for them, and a failure is still shown if this step remounts.
   */
  liftSaves: ReadonlyMap<string, LiftProgressionType>;
  /** Lifts whose last save failed. */
  failedLiftSaves: ReadonlySet<string>;
  /** Saves a changed progression to the lift, then confirms it. */
  onSaveLift: (lift: AssignLift, progression: LiftProgressionType) => void;
  /** Focus the heading when shown: the control the lifter last used is gone (#1256). */
  focusHeading?: boolean;
  /** The LLM suggestions' state and handlers (#1174), which the wizard owns. */
  suggestions?: Omit<ComponentProps<typeof AssignSuggestions>, 'res' | 'draft' | 'onChange' | 'programName'>;
  /** Reads what replacing would remove (#1182). The wizard owns the requests. */
  overwriteCounts: OverwriteCountsLoader;
  /** The programs the lifter can import to. A template among them is the one they're on, so it isn't warned about. */
  targets?: readonly string[];
}) {
  const [open, setOpen] = useState<ReadonlySet<string>>(new Set());
  // The stretch whose start the lifter last moved, which is announced as it now reads (#1870).
  const [moved, setMoved] = useState<string | null>(null);
  // What the last "every macrocycle" change did, announced until the next edit (#1492).
  const [everyNote, setEveryNote] = useState('');
  // An edit that withdraws the continue offer drops the lifter's choices for it (#1180). Any edit
  // ends the moved and every-macrocycle announcements; their own edits set them again after this.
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
  const stretches = effective.map((s) =>
    s.id === continued?.id ? { ...s, status: 'in-progress' as const, statusChosen: false } : s,
  );
  const pairs = overlaps(stretches);
  const overlapping = new Set(res.exported ? [] : pairs.flatMap(([a, b]) => [a.id, b.id]));
  const pending = pendingSessions(res);
  const left = openDecisions(draft, res);
  const lone = pending.filter((p) => !p.unnumbered && draft.filed[p.session.date] === undefined);
  const programIds = [...new Set([...res.programs.map((p) => p.id), ...stretches.map((s) => s.program)])];
  // Templates the Programs page doesn't offer, so the lifter can't make them active (#1454),
  // unless they're on it already.
  const unpickable = [...new Set(stretches.map((s) => s.program))].filter(
    (id) => PROGRAMS.find((p) => p.id === id)?.available === false && !targets.includes(id),
  );
  const toggle = (id: string, on: boolean) => setOpen((prev) => withMember(prev, id, on));
  // A stretch the lifter is editing stays open, so settling it doesn't collapse it under their focus.
  const editStretch = (id: string, next: AssignDraft) => {
    toggle(id, true);
    onChange(next);
  };
  // An edit that removes the control that made it (Join, Split, Keep every break) moves focus to
  // what it changed, rather than letting it fall to the page.
  const [focusTarget, setFocusTarget] = useState<string | null>(null);
  useEffect(() => {
    if (focusTarget === null) return;
    document.getElementById(focusTarget)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);
  useEffect(() => {
    if (focusHeading) setFocusTarget(HEADING_ID);
  }, [focusHeading]);
  const movedStretch = stretches.find((s) => s.id === moved);
  const movedNote = movedStretch && storedPlacement(movedStretch);
  const movedText = movedStretch
    ? [
        `${stretchName(movedStretch, name)} now runs to ${fmtDay(endOf(movedStretch))}, ${movedStretch.sessions.length} workouts.`,
        movedStretch.status && `${STATUS_LABEL[movedStretch.status]}.`,
        movedNote === null
          ? 'Where it meets stored macrocycles is known once you preview.'
          : movedNote && storedNote(movedNote, name),
      ]
        .filter(Boolean)
        .join(' ')
    : '';
  // Moves focus to the first control still waiting on the lifter, in page order (#1870). A decision
  // counted but not marked falls back to the count line, so the button never does nothing.
  const goToDecision = () =>
    (
      document.querySelector<HTMLElement>(`[${OPEN_DECISION}]`) ?? document.getElementById(DECISIONS_ID)
    )?.focus();

  return (
    <div className={styles.step}>
      <h2 className={styles.heading} id={HEADING_ID} tabIndex={-1}>
        Assign your history to macrocycles
      </h2>
      <p className={styles.reason}>
        We grouped your workouts using their dates. These are suggestions: change anything before you
        continue. Macrocycles are numbered by date, so yours may be renumbered.
      </p>

      {suggestions && (
        <AssignSuggestions res={res} draft={draft} onChange={onChange} programName={name} {...suggestions} />
      )}

      <p className={styles.summary} data-testid="assign-summary">
        {res.sessions} workout{res.sessions === 1 ? '' : 's'} in {stretches.length} macrocycle
        {stretches.length === 1 ? '' : 's'}.
      </p>
      {res.undatedRows > 0 && (
        <p className={styles.panel} data-testid="assign-undated">
          {res.undatedRows} row{res.undatedRows === 1 ? ' has' : 's have'} no date. They can’t be placed in a
          macrocycle, so they won’t be imported.
        </p>
      )}
      {res.nonCycle.length > 0 && (
        <p className={styles.panel}>
          {res.nonCycle.length} workout{res.nonCycle.length === 1 ? ' is' : 's are'} marked non-cycle in the file
          and will be stored outside any macrocycle.
        </p>
      )}
      {unpickable.map((id) => (
        <p key={id} className={styles.panel} data-testid="assign-unpickable">
          {name(id)} isn’t offered on the Programs page, so it can’t become your active program. Its macrocycles
          are still listed under it in History, where this import can be undone.
        </p>
      ))}
      {res.split && (
        <p className={styles.panel} data-testid="assign-split">
          {res.split.changes} one-rep-max row{res.split.changes === 1 ? '' : 's'} would change a training max.
          {res.split.olderThanCurrent > 0 &&
            ` ${res.split.olderThanCurrent} ${res.split.olderThanCurrent === 1 ? 'is' : 'are'} older than that program’s current max and won’t.`}
        </p>
      )}

      {res.conflicts.map((c) =>
        c.kind === 'gap-inside-number' ? (
          <p key={`gap-${c.stretch}`} className={styles.panel}>
            Your file numbers the workouts on both sides of a {c.days}-day break ({fmtDay(c.from)} to{' '}
            {fmtDay(c.to)}) as one macrocycle. We kept your numbering.
          </p>
        ) : null,
      )}

      {pairs.length > 0 &&
        (res.exported ? (
          <p className={styles.panel}>
            Some macrocycles in this export share dates. They’re kept as the export has them.
          </p>
        ) : (
          <section className={styles.decide} aria-labelledby="assign-overlaps" tabIndex={-1} {...openDecision(true)}>
            <p className={styles.eyebrow} id="assign-overlaps">
              MACROCYCLES SHARE DATES
            </p>
            <ul className={styles.list}>
              {pairs.map(([a, b]) => (
                <li key={`${a.id}-${b.id}`}>
                  {stretchName(a, name)} and {stretchName(b, name)} overlap. Join them, or move a boundary so
                  they don’t.
                </li>
              ))}
            </ul>
          </section>
        ))}

      {pending.length > 0 && (
        <section className={styles.decide} aria-labelledby="assign-pending">
          <p className={styles.eyebrow} id="assign-pending">
            YOUR CALL
          </p>
          {lone.length > 1 && (
            <div className={styles.options}>
              <button
                type="button"
                className={styles.btn}
                onClick={() => {
                  onChange(fileAllWithEarlier(draft, res));
                  setFocusTarget(DECISIONS_ID);
                }}
              >
                Keep every break: file the {lone.length} one-lift workouts with the macrocycle before each
              </button>
            </div>
          )}
          <ul className={styles.list}>
            {pending.map((p) => {
              const day = fmtDay(p.session.date);
              const chosen = draft.filed[p.session.date];
              const headingId = `assign-pending-${p.session.date}`;
              return (
                <li key={p.session.date} className={styles.panel}>
                  <h3 className={styles.heading} id={headingId}>
                    {p.unnumbered
                      ? `Workout on ${day} has no macrocycle number`
                      : `One-lift workout on ${day}, in a break`}
                  </h3>
                  <p className={styles.reason}>
                    {p.session.lifts.join(', ')}
                    {p.daysAfterPrevious !== null && `, ${p.daysAfterPrevious} days after the workout before it`}
                    {p.daysBeforeNext !== null && `, ${p.daysBeforeNext} days before the next`}.
                  </p>
                  {/* One choice per session: the group says which session its buttons file. */}
                  <div className={styles.options} role="group" aria-labelledby={headingId}>
                    {choicesFor(p, res).map((choice, index) => {
                      const { label, name: controlName } = CHOICES[choice];
                      const unavailable =
                        (choice === 'earlier' || choice === 'later') && !canFile(draft, p.session.date, choice);
                      return (
                        <button
                          key={choice}
                          type="button"
                          className={styles.btn}
                          aria-pressed={chosen === choice}
                          aria-disabled={unavailable || undefined}
                          aria-label={controlName(day)}
                          {...openDecision(chosen === undefined && index === 0)}
                          onClick={() => {
                            if (!unavailable) onChange(fileSession(draft, p.session.date, choice));
                          }}
                        >
                          {label}
                        </button>
                      );
                    })}
                  </div>
                </li>
              );
            })}
          </ul>
        </section>
      )}

      {offered && res.continue && (
        <div tabIndex={-1} {...openDecision(openContinueDecisions(draft, res, continued) > 0)}>
          <ContinuePanel
            offer={res.continue}
            label={stretchName(offered, name)}
            draft={draft}
            onChange={onChange}
          />
        </div>
      )}

      {stretches.length > 1 && (
        <EveryPanel
          count={stretches.length}
          programIds={programIds}
          name={name}
          continued={continued ? stretchName(continued, name) : null}
          note={everyNote}
          onNote={setEveryNote}
          onProgram={(program) => {
            // The note says how many changed, so applying what they already have isn't reported as a change.
            const total = stretches.length;
            const changed = stretches.filter((s) => s.program !== program).length;
            onChange(setEveryProgram(draft, program));
            setEveryNote(
              changed === 0
                ? `All ${total} macrocycles are already under ${name(program)}.`
                : changed === total
                  ? `Filed all ${total} macrocycles under ${name(program)}.`
                  : `Filed ${changed} of ${total} macrocycles under ${name(program)}; the others already were.`,
            );
          }}
          onStatus={(status) => {
            const others = stretches.filter((s) => s.id !== continued?.id);
            const total = others.length;
            const changed = others.filter((s) => s.status !== status).length;
            const label = STATUS_LABEL[status];
            onChange(setEveryStatus(draft, status, continued ? continued.id : null));
            setEveryNote(
              changed === 0
                ? `${plural(total, 'macrocycle')} already ${total === 1 ? 'has' : 'have'} the status ${label}.`
                : changed === total
                  ? `Gave ${plural(total, 'macrocycle')} the status ${label}.`
                  : `Gave ${changed} of ${total} macrocycles the status ${label}; the others already had it.`,
            );
          }}
        />
      )}

      <ol className={styles.list} aria-label="Macrocycles">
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
          return (
            <li key={s.id} className={styles.step}>
              {i > 0 && !res.exported && (
                <div className={styles.boundary}>
                  <span className={styles.why}>
                    {placed || !s.source ? 'New macrocycle: you placed this boundary' : startWhy(s.source.reasons.start, name)}
                  </span>
                  {(['earlier', 'later'] as const).map((direction) => {
                    const able = canMoveStart(draft, s.id, direction);
                    return (
                      <button
                        key={direction}
                        type="button"
                        className={styles.btn}
                        aria-disabled={!able || undefined}
                        aria-label={`Start ${label} one workout ${direction}`}
                        onClick={() => {
                          if (!able) return;
                          onChange(moveStart(draft, s.id, direction));
                          setMoved(s.id);
                        }}
                      >
                        {direction === 'earlier' ? '← Earlier' : 'Later →'}
                      </button>
                    );
                  })}
                  <button
                    type="button"
                    className={styles.btn}
                    aria-label={`Join ${label} with the macrocycle before it`}
                    onClick={() => {
                      const kept = previousStretchId(draft, s.id);
                      if (kept === null) return;
                      editStretch(kept, joinWithPrevious(draft, s.id));
                      setFocusTarget(cardId(kept));
                    }}
                  >
                    Join
                  </button>
                </div>
              )}
              {/* A settled stretch's row opens and closes it, and stays where it is either way. */}
              {settled && (
                <button
                  type="button"
                  className={`${styles.row} ${statusClass(s.status)}`}
                  aria-expanded={expanded}
                  aria-controls={expanded ? cardId(s.id) : undefined}
                  data-testid="assign-settled"
                  onClick={() => toggle(s.id, !expanded)}
                >
                  <span className={styles.rowText}>
                    {name(s.program)} · {span} · {s.sessions.length} workouts
                    {note && <span className={styles.rowNote}>{note}</span>}
                  </span>
                  <Badge status={s.status} />
                </button>
              )}
              {expanded && (
                <section
                  id={cardId(s.id)}
                  tabIndex={-1}
                  className={`${styles.card} ${statusClass(s.status)}`}
                  aria-label={label}
                >
                  <h3 className={styles.heading}>
                    {name(s.program)} · {span}
                  </h3>
                  <Badge status={s.status} />
                  {note && <p className={styles.reason}>{note}</p>}
                  {placement === null && (
                    <p className={styles.reason}>
                      You changed this stretch, so where it meets stored macrocycles is known once you preview.
                    </p>
                  )}
                  <p className={styles.reason}>
                    {workouts}.
                    {s.source && !s.statusChosen && s.status === s.source.status && ` ${statusWhy(s.source.reasons.status)}`}
                  </p>
                  {outside.length > 0 && (
                    <div className={styles.lifts}>
                      <p className={styles.reason}>
                        {outside.map((l) => l.name).join(', ')} {outside.length === 1 ? 'isn’t' : 'aren’t'} in{' '}
                        {name(s.program)}, so no program row says how {outside.length === 1 ? 'it progresses' : 'they progress'}.
                        Confirm each progression or change it. A change is saved to the lift.
                      </p>
                      <ul className={styles.list}>
                        {outside.map((lift) => {
                          const confirmed = isConfirmed(draft, lift.name);
                          // While a change saves, its picker shows the new value; a failed save
                          // puts the old one back and says so.
                          const pending = liftSaves.get(lift.name);
                          return (
                            <li key={lift.name} className={styles.fields}>
                              <label>
                                {lift.name}
                                <select
                                  aria-label={`Progression for ${lift.name} in ${label}`}
                                  value={pending ?? liftProgression(draft, lift)}
                                  aria-busy={pending !== undefined || undefined}
                                  onChange={(e) => {
                                    // One save at a time, so they can't land out of order. Not
                                    // disabled while saving, which would drop keyboard focus.
                                    const value = LIFT_PROGRESSION_TYPES.find((type) => type === e.target.value);
                                    if (!value || pending !== undefined) return;
                                    toggle(s.id, true);
                                    onSaveLift(lift, value);
                                  }}
                                >
                                  {LIFT_PROGRESSION_TYPES.map((type) => (
                                    <option key={type} value={type}>
                                      {PROGRESSION_LABELS[type]}
                                    </option>
                                  ))}
                                </select>
                              </label>
                              <button
                                type="button"
                                className={styles.btn}
                                aria-pressed={confirmed}
                                aria-disabled={pending !== undefined || undefined}
                                aria-label={`Confirm the progression for ${lift.name} in ${label}`}
                                {...openDecision(!confirmed)}
                                onClick={() => {
                                  if (pending !== undefined || confirmed) return;
                                  toggle(s.id, true);
                                  onConfirmLift(lift.name, lift.progression);
                                }}
                              >
                                {confirmed ? 'Confirmed' : 'Confirm'}
                              </button>
                              {failedLiftSaves.has(lift.name) && (
                                <p className={styles.error} role="alert">
                                  Couldn’t save the progression for {lift.name}. Try again.
                                </p>
                              )}
                            </li>
                          );
                        })}
                      </ul>
                    </div>
                  )}
                  {s.source && !s.source.matched && s.program === s.source.program && (
                    <p className={styles.reason}>
                      These workouts fit no program you have. They’ll be stored under {name(s.program)} and flagged as
                      unmatched.
                    </p>
                  )}
                  <div className={styles.fields}>
                    <label>
                      Program
                      <select
                        aria-label={`Program for ${label}`}
                        value={s.program}
                        onChange={(e) => editStretch(s.id, setProgram(draft, s.id, e.target.value))}
                      >
                        {programIds.map((id) => (
                          <option key={id} value={id}>
                            {name(id)}
                          </option>
                        ))}
                      </select>
                    </label>
                    <label>
                      Status
                      <select
                        aria-label={`Status for ${label}`}
                        aria-describedby={s.id === continued?.id ? CONTINUE_LOCK_ID : undefined}
                        value={s.status ?? ''}
                        disabled={s.id === continued?.id}
                        {...openDecision(
                          s.status === null &&
                            s.id !== continued?.id &&
                            storedPlacement(s)?.kind !== 'already-imported',
                        )}
                        onChange={(e) => {
                          const value = MACROCYCLE_STATUSES.find((status) => status === e.target.value);
                          if (value) editStretch(s.id, setStatus(draft, s.id, value));
                        }}
                      >
                        {s.status === null && <option value="">Choose a status</option>}
                        {MACROCYCLE_STATUSES.map((status) => (
                          <option key={status} value={status}>
                            {STATUS_LABEL[status]}
                          </option>
                        ))}
                      </select>
                    </label>
                    {s.id === continued?.id && (
                      <p className={styles.reason} id={CONTINUE_LOCK_ID}>
                        It continues as your current macrocycle, so it’s in progress.
                      </p>
                    )}
                    {/* Filed lone sessions stay where they were filed, so only the stretch's own sessions split. */}
                    {!res.exported && (draft.stretches.find((x) => x.id === s.id)?.sessions.length ?? 0) > 1 && (
                      <button
                        type="button"
                        className={styles.btn}
                        aria-label={`Split at largest gap: ${label}`}
                        onClick={() => {
                          editStretch(s.id, splitAtLargestGap(draft, s.id));
                          setFocusTarget(cardId(s.id));
                        }}
                      >
                        Split at largest gap
                      </button>
                    )}
                  </div>
                </section>
              )}
            </li>
          );
        })}
      </ol>

      <div
        tabIndex={-1}
        {...openDecision(!!draft.overwrite && !(draft.overwrite.counts && draft.overwrite.confirmed))}
      >
        <OverwritePanel draft={draft} onChange={onChange} counts={overwriteCounts} />
      </div>

      <p className={styles.srOnly} role="status" data-testid="assign-moved">
        {movedText}
      </p>
      <p className={styles.summary} role="status" id={DECISIONS_ID} tabIndex={-1} data-testid="assign-decisions">
        {left === 0
          ? 'Nothing left to decide. Continue to Preview.'
          : `${left} decision${left === 1 ? '' : 's'} left before Preview.`}
      </p>
      {left > 0 && (
        <button type="button" className={styles.btn} onClick={goToDecision}>
          Go to the first decision
        </button>
      )}
    </div>
  );
}
