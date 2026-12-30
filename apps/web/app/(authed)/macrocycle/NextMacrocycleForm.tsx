'use client';

import { useCallback, useEffect, useId, useRef, useState } from 'react';
import Link from 'next/link';
import { ApiClientError } from '@lifting-logbook/api-client';
import {
  formatWeight,
  macrocycleLengthStepWeeks,
  programOwnLengthWeeks,
  withMacrocycleLength,
} from '@lifting-logbook/core';
import type {
  NextMacrocycleMax,
  NextMacrocycleResponse,
  StartNextMacrocycleRequest,
  StartNextMacrocycleResponse,
  UserWorkoutSchedule,
  WeightUnit,
} from '@lifting-logbook/types';
import { PROGRAMS, macrocycleLastDay } from '@lifting-logbook/view-models';
import buttons from '@/components/button.module.css';
import ProgramDetails from '@/components/ProgramDetails';
import ScheduleForm from '@/app/(authed)/settings/schedule/ScheduleForm';
import MacrocycleLengthField, { lengthText, parseLength } from './MacrocycleLengthField';
import {
  fetchCustomPrograms,
  fetchEquipment,
  fetchFocusBlocks,
  fetchLatestBodyWeight,
  fetchPhaseStretches,
  fetchProgramSpec,
  fetchStrengthGoals,
  getNextMacrocycle,
  startNextMacrocycle,
} from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { logClientError } from '@/lib/log-client-error';
import { writeFailureMessage } from '@/lib/macrocycleUrl';
import { formatDay } from '@/lib/formatSchedule';
import { formatSchedule } from '@lifting-logbook/view-models/programBrowse';
import { programChoices, type ProgramChoice } from '@/lib/programChoices';
import { isIsoDay } from '@lifting-logbook/view-models/supplements';
import { useLoaded } from '@/lib/useLoaded';
import { isCustomProgramId } from '@/lib/user-programs';
import FocusStep, { FocusBlockList, type UnconfirmedBlock } from './FocusStep';
import GoalsStep, { GoalList, type StartingMax, type WeighIn } from './GoalsStep';
import PhaseStep, { phaseText, trainingPhaseOn } from './PhaseStep';
import { LoadedStatus, WhenLoaded } from './StepCard';
import styles from './NextMacrocycleForm.module.css';

/** The rows of Review that open a step. */
type Row = 'program' | 'length' | 'maxes' | 'dates' | 'phase' | 'focus' | 'goals';
type Step = 'review' | 'confirm' | Row;

interface Props {
  /** The active program: its current macrocycle, if any, is the one that ends. */
  fromProgram: string;
  /** The macrocycle the page shows as current, which Start ends; null when none is current. */
  endingMacrocycleNum: number | null;
  /** The ending macrocycle's logged and planned workouts, said in the warning. */
  progress?: { completed: number; total: number };
  /**
   * The days the ending macrocycle's workouts were logged on (YYYY-MM-DD), one per workout: those
   * on or after the chosen start date are counted in a notice (#2807).
   */
  loggedDates?: string[];
  /**
   * The programs the page could name: the catalog's, and the active one unless it is a custom
   * program the page didn't read. The form adds the lifter's custom programs itself (#2368).
   */
  programs: ProgramChoice[];
  schedule: UserWorkoutSchedule | null;
  /** How the lifter reads weights; maxes are stored and edited in lbs. */
  unit: WeightUnit;
  /** The form's heading: the page's own on the start page, a section's on the dashboard. */
  heading: { text: string; level: 'h1' | 'h2' };
  /** `programName` names the started program, which the page can't for a custom one. */
  onStarted: (
    result: StartNextMacrocycleResponse,
    preview: NextMacrocycleResponse | null,
    programName: string,
  ) => void;
  /** Another tab or device already moved on, so nothing was written. */
  onNotCurrent: () => void;
  /** Shown as Cancel on Review when given, as the dashboard card does. */
  onCancel?: () => void;
  /** Move focus to Review's heading on mount, for a form that replaces the button that opened it. */
  focusOnOpen?: boolean;
  /** A sentence about where the lifter stands, shown under the heading. */
  intro?: string;
}

/** A review row that depends on the start date, while the date is cleared (#2836). */
const DATE_NEEDED = 'Shown once you choose a start date';

/**
 * The form both ways to the next macrocycle share (#2317): the dashboard's Next macrocycle card and
 * the start page. It opens on a Review of everything the next macrocycle starts with, so Start is
 * one click, and each Change opens a step and returns (#2315).
 */
export default function NextMacrocycleForm({
  fromProgram,
  endingMacrocycleNum,
  progress,
  loggedDates = [],
  programs: knownPrograms,
  schedule: initialSchedule,
  unit,
  heading,
  onStarted,
  onNotCurrent,
  onCancel,
  focusOnOpen = false,
  intro,
}: Props) {
  const [step, setStep] = useState<Step>('review');
  const [program, setProgram] = useState(fromProgram);
  const [programs, setPrograms] = useState(knownPrograms);
  // The lifter's calendar day comes from the browser's clock, which the server can't see.
  const [startDate, setStartDate] = useState('');
  const [today, setToday] = useState<string | null>(null);
  const [schedule, setSchedule] = useState(initialSchedule);
  const [preview, setPreview] = useState<NextMacrocycleResponse | null>(null);
  const [previewError, setPreviewError] = useState(false);
  const [previewAttempt, setPreviewAttempt] = useState(0);
  // Typed weights, by the lift as the program stores it; a lift with none keeps its suggestion.
  const [edits, setEdits] = useState<Record<string, string>>({});
  // The length typed in the Length step, in the program's units (#2675), for the program it was
  // typed for: another program starts at its own length again.
  const [lengthEdit, setLengthEdit] = useState<{ program: string; value: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [starting, setStarting] = useState(false);

  // Training phase, focus blocks and strength goals (#2318), read here rather than by the page: the
  // dashboard is opened far more often than this form. The program's own are read once the lifter
  // is back on Review, so arrowing through the list of programs reads nothing.
  const [reviewed, setReviewed] = useState(fromProgram);
  const phases = useLoaded('fetchPhaseStretches', 'all', fetchPhaseStretches);
  const focusBlocks = useLoaded('fetchFocusBlocks', today, fetchFocusBlocks);
  // A new focus block's lifts are picked from it (#2289).
  const equipment = useLoaded('fetchEquipment', 'owned', fetchEquipment);
  const spec = useLoaded('fetchProgramSpec', reviewed, fetchProgramSpec);
  const goals = useLoaded('fetchStrengthGoals', reviewed, fetchStrengthGoals);
  const weighIn = useLoaded<WeighIn>('fetchLatestBodyWeight', 'latest', async () => ({
    latest: await fetchLatestBodyWeight(),
  }));
  const [unconfirmedBlock, setUnconfirmedBlock] = useState<UnconfirmedBlock | null>(null);

  const reviewHeading = useRef<HTMLHeadingElement>(null);
  const stepHeading = useRef<HTMLHeadingElement>(null);
  const startButton = useRef<HTMLButtonElement>(null);
  const changeButtons = useRef<Partial<Record<Row, HTMLButtonElement | null>>>({});
  // Where focus goes back to on Review: the Change button that opened a step, or Start after the
  // switch confirmation.
  const returnTo = useRef<Row | 'start' | null>(null);
  const opened = useRef(false);
  const ids = useId();

  useEffect(() => {
    setToday(localToday());
    setStartDate((current) => current || localToday());
  }, []);

  // The custom programs load when the Program step first opens, or at once when the active program
  // is a custom one the page couldn't name. A failed load is tried again when the step next opens.
  const needCustomPrograms =
    step === 'program' || (isCustomProgramId(fromProgram) && !knownPrograms.some((p) => p.id === fromProgram));
  const askedCustomPrograms = useRef(false);
  const [customRead, setCustomRead] = useState<'loading' | 'failed' | 'done'>('loading');
  const loadCustomPrograms = useCallback(() => {
    if (askedCustomPrograms.current) return;
    askedCustomPrograms.current = true;
    setCustomRead('loading');
    fetchCustomPrograms()
      .then((custom) => {
        setPrograms(programChoices(custom, fromProgram));
        setCustomRead('done');
      })
      .catch((err: unknown) => {
        // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.test.tsx
        logClientError('fetchCustomPrograms', err);
        askedCustomPrograms.current = false;
        setCustomRead('failed');
      });
  }, [fromProgram]);
  useEffect(() => {
    if (needCustomPrograms) loadCustomPrograms();
  }, [needCustomPrograms, step, loadCustomPrograms]);

  const loadedOnce = useRef(false);
  useEffect(() => {
    let cancelled = false;
    setPreview(null);
    setPreviewError(false);
    // Arrowing through the program radios changes the choice on every key press, so a later
    // load waits a moment and only the program the lifter stops on is read.
    const delay = loadedOnce.current ? 250 : 0;
    loadedOnce.current = true;
    const timer = setTimeout(() => {
      getNextMacrocycle(program, fromProgram)
        .then((next) => {
          if (!cancelled) setPreview(next);
        })
        .catch((err: unknown) => {
          if (cancelled) return;
          // fallback-covered-by: apps/web/app/(authed)/macrocycle/NextMacrocycleForm.test.tsx
          logClientError('getNextMacrocycle', err, { program });
          setPreviewError(true);
        });
    }, delay);
    return () => {
      cancelled = true;
      clearTimeout(timer);
    };
  }, [program, fromProgram, previewAttempt]);

  // A step's heading takes focus when it opens; back on Review, the button that opened it. Opened
  // from the dashboard's button, which it replaces, Review's heading takes focus.
  useEffect(() => {
    if (step === 'review') {
      if (returnTo.current === 'start') startButton.current?.focus();
      else if (returnTo.current) changeButtons.current[returnTo.current]?.focus();
      else if (!opened.current && focusOnOpen) reviewHeading.current?.focus();
      returnTo.current = null;
    } else {
      // The phase, focus and goals steps focus their own heading as they open.
      stepHeading.current?.focus();
    }
    opened.current = true;
  }, [step, focusOnOpen]);

  // A custom program not read yet isn't shown by its id, which means nothing to the lifter.
  const nameOf = (id: string) =>
    programs.find((p) => p.id === id)?.name ?? (isCustomProgramId(id) ? 'Custom program' : id);
  const programName = nameOf(program);
  const switching = program !== fromProgram;
  const ending = preview?.ending ?? null;
  const alsoEnding = preview?.alsoEnding ?? null;
  const Heading = heading.level;
  const SubHeading = heading.level === 'h1' ? 'h2' : 'h3';
  // The Program step's preview sits under the step's heading, and the program's details under it.
  const AboutHeading = heading.level === 'h1' ? 'h3' : 'h4';

  function open(row: Row) {
    returnTo.current = row;
    setError(null);
    setStep(row);
  }

  function backToReview() {
    setReviewed(program);
    setStep('review');
  }

  /** The max the lifter will start from, in lbs: what they typed, else the suggestion. */
  function chosen(max: NextMacrocycleMax): number | null {
    const typed = edits[max.lift];
    if (typed !== undefined && typed.trim() !== '') {
      const n = Number(typed);
      return Number.isFinite(n) && n > 0 ? n : null;
    }
    return max.suggested?.weight ?? null;
  }

  // The macrocycle's length (#2675): the program's own unless the lifter changed it, in whole
  // mesocycles for a program built from them and in weeks for a repeating one.
  const ownWeeks = spec.data ? programOwnLengthWeeks(reviewed, spec.data) : null;
  const stepWeeks = spec.data ? macrocycleLengthStepWeeks(reviewed, spec.data) : null;
  const typedLength = lengthEdit?.program === reviewed ? lengthEdit.value : null;
  const parsedLength = parseLength(typedLength, stepWeeks ?? 0);
  const lengthInvalid = parsedLength.invalid;
  const lengthWeeks = parsedLength.weeks ?? ownWeeks;
  const changedLength = lengthWeeks !== null && ownWeeks !== null && lengthWeeks !== ownWeeks;
  const lengthUnit = parsedLength.unit;
  const lengthRefusal = parsedLength.refusal;
  const runSpec = spec.data && withMacrocycleLength(spec.data, changedLength ? lengthWeeks : null);

  // Typing a year passes through "0002", which isn't a day anything can be dated from.
  const startDay = isIsoDay(startDate) ? startDate : '';
  // The lifter cleared the start date; before the browser's day is known it is empty too (#2759).
  const dateMissing = !startDate && today !== null;
  const lastDay = runSpec && startDay ? macrocycleLastDay(reviewed, runSpec, schedule, startDay) : null;
  // The ending macrocycle's workouts on or after a past start date stay in it unless moved (#2807).
  const overlapping =
    endingMacrocycleNum !== null && startDay ? loggedDates.filter((d) => d.slice(0, 10) >= startDay).length : 0;
  const overlapText =
    overlapping === 0
      ? ''
      : `${overlapping === 1 ? '1 workout' : `${overlapping} workouts`} of Macrocycle ${endingMacrocycleNum} ${
          overlapping === 1 ? 'is' : 'are'
        } on or after this date. ${overlapping === 1 ? 'It stays' : 'They stay'} in Macrocycle ${endingMacrocycleNum} unless you move ${
          overlapping === 1 ? 'it' : 'them'
        }: after you start, open a workout with nothing logged and choose “Use a workout you already logged”.`;
  // The blocks to list depend on the program's plan too, so the two reads stand or fall together.
  const focusRead = {
    data: spec.data && focusBlocks.data,
    failed: spec.failed || focusBlocks.failed,
    retry: () => {
      if (spec.failed) spec.retry();
      if (focusBlocks.failed) focusBlocks.retry();
    },
    setData: focusBlocks.setData,
    reread: focusBlocks.reread,
    rereads: focusBlocks.rereads,
  };
  const startingMaxes: StartingMax[] | null =
    preview?.maxes.map((m) => ({ lift: m.lift, name: m.name, weight: chosen(m) })) ?? null;

  const invalidLifts = (preview?.maxes ?? []).filter((m) => {
    const typed = edits[m.lift];
    return typed !== undefined && typed.trim() !== '' && chosen(m) === null;
  });

  /**
   * What the start stores for a lift on its own, with no `trainingMaxes`: on the same program, the
   * recalculation where the end moves the max, else the program's own stored max. A suggestion
   * from another program, newer than this one's, is not stored unless it is sent. Another
   * program's start stores only what it is sent.
   */
  function storedWithoutSending(m: NextMacrocycleMax): number | null {
    if (switching) return null;
    return m.suggested?.source.kind === 'recalculated' ? m.suggested.weight : m.stored;
  }

  /** What Start sends as `trainingMaxes`: every chosen max the start wouldn't store anyway. */
  function maxesToSend(): StartNextMacrocycleRequest['trainingMaxes'] {
    const send = preview
      ? preview.maxes.flatMap((m) => {
          const weight = chosen(m);
          if (weight === null || weight === storedWithoutSending(m)) return [];
          return [{ lift: m.lift, weight, unit: 'lbs' as const }];
        })
      : // A reload of the preview failed after maxes were typed: the typed ones still go.
        Object.entries(edits).flatMap(([lift, typed]) => {
          const weight = Number(typed);
          return typed.trim() !== '' && Number.isFinite(weight) && weight > 0
            ? [{ lift, weight, unit: 'lbs' as const }]
            : [];
        });
    return send.length > 0 ? send : undefined;
  }

  /**
   * After a switch is refused as stale, whether the refusal was about the macrocycle this ends
   * ('from') or the chosen program's own ('target'). The answer carries no program, so this reads
   * the ending program again.
   */
  async function whichIsStale(): Promise<'from' | 'target' | 'unknown'> {
    try {
      const now = await getNextMacrocycle(fromProgram, fromProgram);
      return (now.ending?.macrocycleNum ?? null) === endingMacrocycleNum ? 'target' : 'from';
    } catch (err) {
      logClientError('getNextMacrocycle', err, { program: fromProgram, after: 'stale-start' });
      return 'unknown';
    }
  }

  // Start stays focusable while it can't start (#2833), so a press is refused here instead.
  const startBlocked =
    starting || !startDate || invalidLifts.length > 0 || lengthInvalid || (switching && !preview);

  async function start() {
    if (startBlocked) return;
    setStarting(true);
    setError(null);
    let result: StartNextMacrocycleResponse;
    try {
      const trainingMaxes = maxesToSend();
      result = await startNextMacrocycle({
        fromProgram,
        program,
        macrocycleDate: startDate,
        ...(endingMacrocycleNum !== null && { expectedMacrocycleNum: endingMacrocycleNum }),
        // The preview said which of the chosen program's own macrocycles this ends, if any.
        ...(switching && alsoEnding && { expectedTargetMacrocycleNum: alsoEnding.macrocycleNum }),
        ...(trainingMaxes && { trainingMaxes }),
        // Only a changed length is sent, so the program's own still applies otherwise.
        ...(changedLength && lengthWeeks !== null && { lengthWeeks }),
      });
    } catch (err) {
      if (err instanceof ApiClientError && err.code === 'macrocycle-not-current') {
        // On a switch the refusal can be about the chosen program's own macrocycle, which leaves
        // this one as it was: reload what the switch would end and ask again.
        if (switching && (await whichIsStale()) === 'target') {
          setError(
            `${nameOf(program)} started or ended a macrocycle since this page loaded. Check the review and start again.`,
          );
          setPreviewAttempt((n) => n + 1);
          setStarting(false);
          if (step === 'confirm') setStep('review');
          return;
        }
        onNotCurrent();
        return;
      }
      logClientError('startNextMacrocycle', err, { program, fromProgram });
      setError(writeFailureMessage(err, 'Failed to start the next macrocycle. Please try again.'));
      setStarting(false);
      if (step === 'confirm') setStep('review');
      return;
    }
    // Outside the try: the start succeeded, so a failure in what the page does next must not
    // offer to start again.
    onStarted(result, preview, nameOf(result.activeProgram));
  }

  function handleStart() {
    if (startBlocked) return;
    if (switching) {
      returnTo.current = 'start';
      setStep('confirm');
      return;
    }
    void start();
  }

  const show = (lbs: number) => formatWeight(lbs, 'lbs', unit);

  function sourceText(max: NextMacrocycleMax): string {
    const source = max.suggested?.source;
    if (!source) return 'No training max yet: enter one';
    if (source.kind === 'recalculated') {
      const which = `Macrocycle ${source.macrocycleNum}`;
      return source.program === program
        ? `Recalculated from your sets in ${which}`
        : `Recalculated from your sets in ${nameOf(source.program)} ${which}`;
    }
    const when = formatDay(source.date);
    return source.program === program ? `Your max here, set ${when}` : `From ${nameOf(source.program)}, set ${when}`;
  }

  const endingText =
    ending && endingMacrocycleNum !== null
      ? `This ends Macrocycle ${ending.macrocycleNum}${
          progress ? `, with ${progress.completed} of ${progress.total} workouts logged,` : ''
        } and recalculates your training maxes from the sets you logged in it. A max that would go down stays as it is. You can’t undo this in the app.`
      : null;

  const startLabel = starting
    ? 'Starting…'
    : endingMacrocycleNum !== null && !switching
      ? `End Macrocycle ${endingMacrocycleNum} and start the next`
      : `Start ${programName} macrocycle`;

  // ---- Steps -------------------------------------------------------------------------------

  if (step === 'program') {
    const catalog = PROGRAMS.find((p) => p.id === program);
    return (
      <section className={styles.card} aria-labelledby={`${ids}-step`}>
        <SubHeading id={`${ids}-step`} className={styles.heading} ref={stepHeading} tabIndex={-1}>
          Program
        </SubHeading>
        <fieldset className={styles.fieldset}>
          <legend className={styles.legend}>Choose the program for the next macrocycle</legend>
          {programs.map((p) => (
            <label key={p.id} className={styles.choice}>
              <input
                type="radio"
                name={`${ids}-program`}
                value={p.id}
                checked={p.id === program}
                onChange={() => setProgram(p.id)}
              />
              <span>
                {p.name}
                {p.id === fromProgram && <span className={styles.muted}> (your active program)</span>}
              </span>
            </label>
          ))}
          <div role="status" className={styles.text}>
            {customRead === 'loading' && 'Loading your custom programs…'}
          </div>
          {customRead === 'failed' && (
            <span className={styles.errorInline} role="alert">
              Your custom programs couldn’t be loaded, so they aren’t listed.{' '}
              <button type="button" className={styles.linkButton} onClick={loadCustomPrograms}>
                Try again
              </button>
            </span>
          )}
        </fieldset>
        <div className={styles.preview} aria-live="polite">
          <AboutHeading className={styles.subheading}>About {programName}</AboutHeading>
          {catalog ? (
            <ProgramDetails program={catalog} headingLevel={heading.level === 'h1' ? 'h4' : 'h5'} />
          ) : (
            <p className={styles.text}>
              {preview
                ? `Lifts: ${preview.maxes.map((m) => m.name).join(', ') || 'none planned yet'}.`
                : 'Loading its lifts…'}{' '}
              <Link href="/programs">See it on Programs</Link>
            </p>
          )}
        </div>
        <button type="button" className={buttons.primary} onClick={backToReview}>
          Back to review
        </button>
      </section>
    );
  }

  if (step === 'length') {
    const inputId = `${ids}-length`;
    return (
      <section className={styles.card} aria-labelledby={`${ids}-step`}>
        <SubHeading id={`${ids}-step`} className={styles.heading} ref={stepHeading} tabIndex={-1}>
          Length of the macrocycle
        </SubHeading>
        {spec.failed && (
          <span className={styles.errorInline} role="alert">
            {programName}’s plan couldn’t be loaded, so its length can’t be changed.{' '}
            <button type="button" className={styles.linkButton} onClick={spec.retry}>
              Try again
            </button>
          </span>
        )}
        {!spec.data && !spec.failed && <p className={styles.text}>Loading {programName}’s plan…</p>}
        {spec.data && ownWeeks !== null && stepWeeks !== null && stepWeeks > 0 && (
          <>
            <p className={styles.text}>
              {programName} runs {lengthText(ownWeeks, stepWeeks)}. Change it for this macrocycle only;
              your next one starts at {programName}’s own length again.
            </p>
            <MacrocycleLengthField
              id={inputId}
              stepWeeks={stepWeeks}
              // A custom program's own length needn't be whole blocks: then the field starts
              // empty, which keeps that length, rather than showing a fraction.
              value={typedLength ?? (ownWeeks % stepWeeks === 0 ? String(ownWeeks / stepWeeks) : '')}
              onChange={(value) => setLengthEdit({ program: reviewed, value })}
              hint={
                lengthWeeks === null
                  ? null
                  : `${lengthWeeks} week${lengthWeeks === 1 ? '' : 's'}${
                      lastDay ? `, last workout ${formatDay(lastDay)}` : ''
                    }${changedLength ? '' : ` (${programName}’s own length)`}`
              }
            />
          </>
        )}
        <button type="button" className={buttons.primary} onClick={backToReview}>
          Back to review
        </button>
      </section>
    );
  }

  if (step === 'maxes') {
    return (
      <section className={styles.card} aria-labelledby={`${ids}-step`}>
        <SubHeading id={`${ids}-step`} className={styles.heading} ref={stepHeading} tabIndex={-1}>
          Training maxes for {programName}
        </SubHeading>
        <p className={styles.text}>
          Each lift starts from its newest training max in any program. Change any of them; weights
          are in lbs.
        </p>
        {previewError && <PreviewError switching={switching} onRetry={() => setPreviewAttempt((n) => n + 1)} />}
        {!preview && !previewError && <p className={styles.text}>Loading training maxes…</p>}
        {preview && (
          <table className={styles.table}>
            <caption className={styles.srOnly}>Training maxes for {programName}</caption>
            <thead>
              <tr>
                <th scope="col">Lift</th>
                <th scope="col">Training max (lbs)</th>
              </tr>
            </thead>
            <tbody>
              {preview.maxes.map((m) => {
                const inputId = `${ids}-max-${m.lift}`;
                const hintId = `${inputId}-hint`;
                const typed = edits[m.lift];
                const invalid = invalidLifts.includes(m);
                const value = chosen(m);
                return (
                  <tr key={m.lift}>
                    <th scope="row">
                      <label htmlFor={inputId}>{m.name}</label>
                    </th>
                    <td>
                      <input
                        id={inputId}
                        className={styles.input}
                        inputMode="decimal"
                        value={typed ?? (m.suggested ? String(m.suggested.weight) : '')}
                        aria-describedby={hintId}
                        aria-invalid={invalid || undefined}
                        onChange={(e) => setEdits((prev) => ({ ...prev, [m.lift]: e.target.value }))}
                      />
                      <span id={hintId} className={invalid ? `${styles.hint} ${styles.hintError}` : styles.hint}>
                        {/* Live, like the Length step's hint, so the error is heard as it appears (#2836).
                            The conversion stays outside: it changes on every keystroke. */}
                        <span aria-live="polite">{invalid ? 'Enter a positive number' : sourceText(m)}</span>
                        {!invalid && value !== null && unit !== 'lbs' && ` · ≈ ${show(value)}`}
                      </span>
                    </td>
                  </tr>
                );
              })}
            </tbody>
          </table>
        )}
        <button type="button" className={buttons.primary} onClick={backToReview}>
          Back to review
        </button>
      </section>
    );
  }

  if (step === 'dates') {
    return (
      <section className={styles.card} aria-labelledby={`${ids}-step`}>
        <SubHeading id={`${ids}-step`} className={styles.heading} ref={stepHeading} tabIndex={-1}>
          Start date and training days
        </SubHeading>
        <div className={styles.field}>
          <label className={styles.label} htmlFor={`${ids}-date`}>
            Start date
          </label>
          <input
            id={`${ids}-date`}
            type="date"
            className={styles.input}
            value={startDate}
            aria-describedby={overlapText ? `${ids}-date-hint ${ids}-date-overlap` : `${ids}-date-hint`}
            aria-invalid={dateMissing || undefined}
            onChange={(e) => setStartDate(e.target.value)}
          />
          {/* A cleared date is flagged here, not only back on Review (#2836). */}
          <span
            id={`${ids}-date-hint`}
            className={dateMissing ? `${styles.hint} ${styles.hintError}` : styles.hint}
            aria-live="polite"
          >
            {dateMissing
              ? 'Choose a start date. The macrocycle’s workouts are dated from it.'
              : 'Today unless you change it. It can be in the past or the future; the macrocycle’s workouts are dated from it.'}
          </span>
          {/* Always rendered, so the live region is in place before its text arrives (#2807). */}
          <span id={`${ids}-date-overlap`} className={styles.notice} aria-live="polite">
            {overlapText}
          </span>
        </div>
        <p className={styles.text}>
          Your training days apply to every program, as on Settings → Schedule. Save them here and
          the next macrocycle’s workouts are dated by them.
        </p>
        <ScheduleForm
          initialSchedule={schedule}
          activeProgram={null}
          headingLevel={heading.level === 'h1' ? 'h3' : 'h4'}
          onSaved={setSchedule}
        />
        <button type="button" className={buttons.primary} onClick={backToReview}>
          Back to review
        </button>
      </section>
    );
  }

  const stepLevel = SubHeading;
  if (step === 'phase') {
    return <PhaseStep read={phases} startDate={startDay} headingLevel={stepLevel} onBack={backToReview} />;
  }

  if (step === 'focus' && today !== null) {
    return (
      <FocusStep
        read={focusRead}
        equipment={equipment}
        today={today}
        startDate={startDay}
        lastDay={lastDay}
        unconfirmed={unconfirmedBlock}
        onUnconfirmed={setUnconfirmedBlock}
        headingLevel={stepLevel}
        onBack={backToReview}
      />
    );
  }

  if (step === 'goals') {
    return (
      <GoalsStep
        program={program}
        programName={programName}
        read={goals}
        weighIn={weighIn}
        maxes={startingMaxes}
        unit={unit}
        headingLevel={stepLevel}
        onBack={backToReview}
      />
    );
  }

  if (step === 'confirm') {
    return (
      <section className={styles.card} aria-labelledby={`${ids}-step`}>
        <SubHeading id={`${ids}-step`} className={styles.heading} ref={stepHeading} tabIndex={-1}>
          Switch to {programName}?
        </SubHeading>
        <p className={styles.text}>
          {programName} becomes your active program, and its macrocycle starts on {formatDay(startDate)}{' '}
          from the training maxes you reviewed.
        </p>
        {ending ? (
          <p className={styles.text}>
            This ends Macrocycle {ending.macrocycleNum} of {nameOf(fromProgram)}
            {progress ? `, with ${progress.completed} of ${progress.total} workouts logged,` : ''} and
            recalculates its training maxes. {nameOf(fromProgram)} then has no macrocycle in progress,
            and you can start one there later. You can’t undo this in the app.
          </p>
        ) : (
          <p className={styles.text}>{nameOf(fromProgram)} has no macrocycle in progress, so nothing ends.</p>
        )}
        {alsoEnding && (
          <p className={styles.text}>
            {programName} still has Macrocycle {alsoEnding.macrocycleNum} in progress from when you last trained
            it. That ends too, and the new one follows it.
          </p>
        )}
        <div className={styles.actions}>
          <button type="button" className={buttons.primary} onClick={() => void start()} disabled={starting}>
            {starting ? 'Starting…' : `Switch and start ${programName}`}
          </button>
          <button type="button" className={buttons.button} onClick={backToReview} disabled={starting}>
            Back to review
          </button>
        </div>
      </section>
    );
  }

  // ---- Review ------------------------------------------------------------------------------

  const changeButton = (row: Row, what: string) => (
    <button
      type="button"
      className={`${buttons.button} ${styles.change}`}
      ref={(el) => {
        changeButtons.current[row] = el;
      }}
      onClick={() => open(row)}
      aria-label={`Change ${what}`}
    >
      Change
    </button>
  );

  return (
    <section className={styles.card} aria-labelledby={`${ids}-heading`}>
      <Heading id={`${ids}-heading`} className={styles.heading} ref={reviewHeading} tabIndex={-1}>
        {heading.text}
      </Heading>
      <p className={styles.text}>
        A <Link href="/glossary#macrocycle">macrocycle</Link> is one run through a program. Check
        what the next one starts with, change anything, then start it.
      </p>
      {intro && <p className={styles.text}>{intro}</p>}
      <LoadedStatus
        reads={[
          ['training maxes', { data: preview, failed: previewError }],
          ['training phase', phases],
          ['focus blocks', focusRead],
          ['strength goals', goals],
        ]}
      />
      <dl className={styles.rows}>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Program</dt>
            <dd className={styles.rowValue}>
              {programName}
              {switching && <span className={styles.muted}> (instead of {nameOf(fromProgram)})</span>}
            </dd>
          </div>
          {changeButton('program', 'program')}
        </div>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Length</dt>
            <dd className={styles.rowValue}>
              {spec.failed ? (
                `${programName}’s own length`
              ) : !spec.data || lengthWeeks === null ? (
                'Loading…'
              ) : !stepWeeks ? (
                'No workouts to schedule'
              ) : lengthInvalid ? (
                // The typed length, not the last valid one, so the review doesn't contradict the field.
                <span className={styles.hintError}>
                  {typedLength?.trim()} {lengthUnit} isn’t a length {programName} can run. {lengthRefusal}
                </span>
              ) : (
                <>
                  {lengthText(lengthWeeks, stepWeeks)}
                  {lastDay && `, last workout ${formatDay(lastDay)}`}
                  <span className={styles.muted}>
                    {changedLength && ownWeeks !== null
                      ? `; ${programName}’s own is ${lengthText(ownWeeks, stepWeeks)}`
                      : ` (${programName}’s own)`}
                  </span>
                </>
              )}
            </dd>
          </div>
          {changeButton('length', 'length')}
        </div>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Training maxes</dt>
            <dd className={styles.rowValue}>
              {previewError ? (
                <PreviewError switching={switching} onRetry={() => setPreviewAttempt((n) => n + 1)} />
              ) : !preview ? (
                'Loading…'
              ) : preview.maxes.length === 0 ? (
                'This program plans no lifts yet.'
              ) : (
                <ul className={styles.maxList}>
                  {preview.maxes.map((m) => {
                    const value = chosen(m);
                    const changed = value !== null && m.stored !== null && value !== m.stored;
                    // Say why it moved, so the lifter needn't open the step to find out (#2317 usability).
                    const typed = edits[m.lift] !== undefined && value !== m.suggested?.weight;
                    const source = sourceText(m);
                    const why = typed ? 'your change' : source.charAt(0).toLowerCase() + source.slice(1);
                    if (invalidLifts.includes(m)) {
                      // The typed entry, not "no max yet", so the review doesn't hide what to fix (#2834).
                      return (
                        <li key={m.lift}>
                          {m.name}:{' '}
                          <span className={styles.hintError}>
                            “{edits[m.lift]?.trim()}” isn’t a positive number to start from
                          </span>
                        </li>
                      );
                    }
                    return (
                      <li key={m.lift}>
                        {m.name}: {value === null ? 'no max yet' : show(value)}
                        {changed && m.stored !== null && (
                          <span className={styles.muted}>
                            {' '}
                            (now {show(m.stored)}; {why})
                          </span>
                        )}
                      </li>
                    );
                  })}
                </ul>
              )}
            </dd>
          </div>
          {changeButton('maxes', 'training maxes')}
        </div>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Start date and training days</dt>
            <dd className={styles.rowValue}>
              {/* "…" only until today is known; a cleared date says so (#2836). */}
              {startDate ? formatDay(startDate) : dateMissing ? 'No start date chosen' : '…'} · {schedule ? formatSchedule(schedule) : 'No set training days'}
              {overlapText && <span className={styles.notice}>{overlapText}</span>}
            </dd>
          </div>
          {changeButton('dates', 'start date and training days')}
        </div>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Training phase</dt>
            <dd className={styles.rowValue}>
              {startDay === '' ? (
                dateMissing ? DATE_NEEDED : '…'
              ) : (
                <WhenLoaded read={phases} what="Your training phases">
                  {(stretches) => {
                    const current = trainingPhaseOn(stretches, startDay);
                    return current ? phaseText(current) : 'None set';
                  }}
                </WhenLoaded>
              )}
            </dd>
          </div>
          {changeButton('phase', 'training phase')}
        </div>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Focus blocks</dt>
            <dd className={styles.rowValue}>
              {startDay === '' ? (
                dateMissing ? DATE_NEEDED : '…'
              ) : (
                <WhenLoaded read={focusRead} what="Your focus blocks">
                  {(blocks) => <FocusBlockList blocks={blocks} startDate={startDay} lastDay={lastDay} />}
                </WhenLoaded>
              )}
            </dd>
          </div>
          {changeButton('focus', 'focus blocks')}
        </div>
        <div className={styles.row}>
          <div>
            <dt className={styles.rowLabel}>Strength goals</dt>
            <dd className={styles.rowValue}>
              <WhenLoaded read={goals} what="Your strength goals">
                {(stored) =>
                  startingMaxes ? (
                    <GoalList goals={stored} maxes={startingMaxes} unit={unit} />
                  ) : previewError ? (
                    'Shown once your training maxes load.'
                  ) : (
                    'Loading…'
                  )
                }
              </WhenLoaded>
            </dd>
          </div>
          {changeButton('goals', 'strength goals')}
        </div>
      </dl>
      <p className={styles.text}>
        Training days, training phase, focus blocks and strength goals are saved in their own step,
        so they stay changed even if you don’t start the macrocycle.
      </p>
      {endingText && !switching && <p className={styles.text}>{endingText}</p>}
      {/* Empty until the browser's day is known; after that, only a date the lifter cleared. */}
      {dateMissing && (
        <p id={`${ids}-fix-date`} className={styles.error} role="alert">
          Choose a start date before you start.
        </p>
      )}
      {lengthInvalid && (
        <p id={`${ids}-fix-length`} className={styles.error} role="alert">
          Fix the length before you start.
        </p>
      )}
      {invalidLifts.length > 0 && (
        <p id={`${ids}-fix-maxes`} className={styles.error} role="alert">
          Fix the training max for {invalidLifts.map((m) => m.name).join(', ')} before you start.
        </p>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
      <div className={styles.actions}>
        <button
          type="button"
          ref={startButton}
          className={buttons.primary}
          onClick={handleStart}
          // A screen reader that reaches the unavailable button hears why (#2759).
          aria-describedby={
            [
              dateMissing && `${ids}-fix-date`,
              lengthInvalid && `${ids}-fix-length`,
              invalidLifts.length > 0 && `${ids}-fix-maxes`,
            ]
              .filter(Boolean)
              .join(' ') || undefined
          }
          // aria-disabled, not disabled, so Tab still reaches it and hears why (#2833); another
          // program starts from the maxes the lifter reviewed, so they must have loaded.
          aria-disabled={startBlocked || undefined}
        >
          {startLabel}
        </button>
        {onCancel && (
          <button type="button" className={buttons.button} onClick={onCancel} disabled={starting}>
            Cancel
          </button>
        )}
      </div>
    </section>
  );
}

function PreviewError({ switching, onRetry }: { switching: boolean; onRetry: () => void }) {
  return (
    <span className={styles.errorInline} role="alert">
      {switching
        ? 'Your training maxes couldn’t be loaded. Load them to start this program.'
        : 'Your training maxes couldn’t be loaded. Starting still uses them.'}{' '}
      <button type="button" className={styles.linkButton} onClick={onRetry}>
        Try again
      </button>
    </span>
  );
}
