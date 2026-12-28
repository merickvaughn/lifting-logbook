'use client';

import { Fragment, useEffect, useLayoutEffect, useMemo, useRef, useState } from 'react';
import Link from 'next/link';
import { useRouter } from 'next/navigation';
import { formatWeight, liftIdFor, replacedSides } from '@lifting-logbook/core';
import { DEFAULT_MID_THIGH_DISTANCE_CM, NON_CYCLE_PROGRAM } from '@lifting-logbook/types/values';
import { bodyFatMethodOf } from '@lifting-logbook/view-models/measurements';
import { addedLoadNote, loggedTotalLoad } from '@lifting-logbook/view-models';
import type {
  BodyMeasurementResponse,
  BodyMeasurementValue,
  BodyWeightResponse,
  ImportBatchSummary,
  MacrocycleOrigin,
  MacrocycleSummaryResponse,
  LengthUnit,
  PhaseStretchResponse,
  TrainingMaxHistoryEntryResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import PhaseTag from '@/components/PhaseTag';
import { phaseTag, type PhaseTagText } from '@/lib/phases';
import { fetchBodyWeights, undoImport } from '@/lib/client-api';
import { localToday } from '@/lib/calendarDay';
import { liftListing, type CustomLiftName } from '@/lib/liftNames';
import { undoSummary } from '@lifting-logbook/view-models/trainingMaxes';
import { logClientError } from '@/lib/log-client-error';
import { formatDay, supplementsOnHref } from '@/lib/supplementHistory';
import { STATUS_LABEL } from '@/lib/macrocycleStatus';
import { complexTag } from '@/lib/complexTag';
import { groupPartners, setStructureTags } from '@/lib/setStructureTags';
import { rovingKeyDown } from '@/lib/rovingKeys';
import { useOutbox, waitingSets } from '@/lib/setOutbox';
import type { EnrichedRecord } from './page';
import BodyWeightTab from './BodyWeightTab';
import MeasurementsTab from './MeasurementsTab';
import EditSetForm from './EditSetForm';
import styles from './history.module.css';
import { historyTabHref, type HistoryTab as Tab } from './historyTab';

const NO_CUSTOM_LIFTS: CustomLiftName[] = [];
const NO_BODY_WEIGHTS: BodyWeightResponse[] = [];
const NO_MEASUREMENTS: BodyMeasurementResponse[] = [];
const NO_PHASE_STRETCHES: PhaseStretchResponse[] = [];

const BODY_FORM_ID = 'measurements-heading';

/** The body form's place on screen if the lifter is in one of its controls, or the page is scrolled to it or past it, as a link to it does; else null. */
function topIfAtBodyForm(): number | null {
  const form = document.getElementById(BODY_FORM_ID);
  if (!form) return null;
  const { top } = form.getBoundingClientRect();
  const inControl = document.activeElement !== form && form.closest('section')?.contains(document.activeElement);
  // A link lands the form its scroll margin below the page's scroll padding, the room kept for the
  // sticky header (#2692). A link followed before the page script ran used the stylesheet's 5rem,
  // which the script then replaces with the header's measured height plus 8 px: up to a few pixels
  // apart, so allow 1rem.
  const landed =
    parseFloat(getComputedStyle(form).scrollMarginTop) +
    (parseFloat(getComputedStyle(document.documentElement).scrollPaddingTop) || 0);
  return inControl || top <= landed + 16 ? top : null;
}

export default function HistoryTabs({
  records,
  tmEntries,
  macrocycles,
  imports = [],
  customLifts = NO_CUSTOM_LIFTS,
  measurements = NO_MEASUREMENTS,
  measurementsFailed = false,
  lengthUnit = 'in',
  midThighDistanceCm = DEFAULT_MID_THIGH_DISTANCE_CM[lengthUnit],
  phaseStretches = NO_PHASE_STRETCHES,
  unit,
  initialTab = 'history',
}: {
  records: EnrichedRecord[];
  tmEntries: TrainingMaxHistoryEntryResponse[];
  macrocycles: MacrocycleSummaryResponse[];
  /** The imports that touched these macrocycles, newest first, each undoable (#1257). */
  imports?: ImportBatchSummary[];
  /** The lifter's custom lifts, to name sets stored under a custom lift's id (#1503). */
  customLifts?: CustomLiftName[];
  /** The lifter's other body measurements, any order (#1866). */
  measurements?: BodyMeasurementResponse[];
  /** The page couldn't read the measurements, which the Measurements tab says. */
  measurementsFailed?: boolean;
  lengthUnit?: LengthUnit;
  /** Where mid-thigh is measured, in cm (#2272); the default for the length unit when not given. */
  midThighDistanceCm?: number;
  /** The lifter's diet and training phases, for each Lift History row's tag (#1564). */
  phaseStretches?: readonly PhaseStretchResponse[];
  unit: WeightUnit;
  /** The tab shown first, from the address: `/history?tab=measurements` opens Measurements (#2276, #2987). */
  initialTab?: Tab;
}) {
  const [tab, setTab] = useState<Tab>(initialTab);
  // The address names the tab (#2987), so a reload, Back or a link opens it. Replacing the entry,
  // not adding one, keeps Back leaving the page, as the workout timer's tabs do (#2399). The native
  // call, which Next.js keeps its router in step with.
  const chooseTab = (next: Tab) => {
    setTab(next);
    window.history.replaceState(window.history.state, '', historyTabHref(window.location.href, next));
  };
  // The weigh-ins read here, each time the Measurements tab opens rather than with the page (#1681),
  // so one an import's Undo removed is gone the next time. The last list stays shown while a read
  // runs; a read cut short by leaving the tab is dropped.
  const [readWeighIns, setReadWeighIns] = useState<{ entries: BodyWeightResponse[]; failed: boolean } | null>(null);
  // The lifter's weigh-ins, whichever program is shown (#1629), read by the tab, not the page, so
  // the page doesn't wait on a list that grows by a weigh-in a day.
  const readingWeighIns = tab === 'measurements';
  // Counts the saves made while the list hadn't loaded: each reads it again, so the saved weigh-ins
  // aren't shown as the whole history (#2861).
  const [rereads, setRereads] = useState(0);
  // Where the body form was when a list of weigh-ins arrived, if the lifter was at it; see below.
  const bodyFormTop = useRef<number | null>(null);
  useEffect(() => {
    if (!readingWeighIns) return;
    let live = true;
    fetchBodyWeights().then(
      (entries) => {
        if (!live) return;
        bodyFormTop.current = topIfAtBodyForm();
        setReadWeighIns({ entries, failed: false });
      },
      (err: unknown) => {
        logClientError('fetchBodyWeights', err);
        if (live) setReadWeighIns((last) => ({ entries: last?.entries ?? [], failed: true }));
      },
    );
    return () => {
      live = false;
    };
  }, [readingWeighIns, rereads]);
  const bodyWeights = readWeighIns?.entries ?? NO_BODY_WEIGHTS;
  const weighInsLoading = readWeighIns === null;
  const weighInsFailed = readWeighIns?.failed ?? false;
  // A link can open the tab at the body form (#2277). The weigh-ins arrive later, above it, and would
  // push it, and a field the lifter is typing in, off screen, so scroll by as much as they add.
  useLayoutEffect(() => {
    const before = bodyFormTop.current;
    bodyFormTop.current = null;
    const form = document.getElementById(BODY_FORM_ID);
    if (before !== null && form) window.scrollBy(0, form.getBoundingClientRect().top - before);
  }, [readWeighIns]);
  // The lifter's saved changes by date (null for a delete), held here, not in the tab, which
  // unmounts on a tab switch, and laid over the page's list. A refresh of the page can have read its
  // list before a save (the time zone cookie's first-visit refresh, #1732), so a change stays until a
  // list shows it; a list that does is newer than the change, and is taken as it is (an import's Undo).
  const [changes, setChanges] = useState<ReadonlyMap<string, BodyWeightResponse | null>>(new Map());
  const [loadedWeighIns, setLoadedWeighIns] = useState(bodyWeights);
  if (loadedWeighIns !== bodyWeights) {
    setLoadedWeighIns(bodyWeights);
    setChanges((held) => withoutShown(held, bodyWeights));
  }
  const weighIns = useMemo(() => {
    if (changes.size === 0) return bodyWeights;
    const saved = [...changes.values()].filter((e): e is BodyWeightResponse => e !== null);
    return [...bodyWeights.filter((e) => !changes.has(e.date)), ...saved];
  }, [bodyWeights, changes]);
  const onSaved = (saved: BodyWeightResponse[]) => {
    setChanges((held) => new Map([...held, ...saved.map((e) => [e.date, e] as const)]));
    if (weighInsFailed) setRereads((n) => n + 1);
  };
  const onDeleted = (date: string) => setChanges((held) => new Map([...held, [date, null]]));

  // The recorded measurements, held the same way: by date, kind and side (null for one the API
  // replaced), each until a list from the page shows it.
  const [recorded, setRecorded] = useState<ReadonlyMap<string, BodyMeasurementResponse | null>>(new Map());
  const [loadedMeasurements, setLoadedMeasurements] = useState(measurements);
  if (loadedMeasurements !== measurements) {
    setLoadedMeasurements(measurements);
    setRecorded((held) => measurementsNotShown(held, measurements));
  }
  const shownMeasurements = useMemo(() => {
    if (recorded.size === 0) return measurements;
    const saved = [...recorded.values()].filter((e): e is BodyMeasurementResponse => e !== null);
    return [...measurements.filter((e) => !recorded.has(measurementKey(e))), ...saved];
  }, [measurements, recorded]);
  const [lengthPick, setLengthPick] = useState({ from: lengthUnit, unit: lengthUnit });
  const shownLengthUnit = lengthPick.from === lengthUnit ? lengthPick.unit : lengthUnit;
  const onRecorded = (date: string, values: BodyMeasurementValue[]) => {
    // What the API replaced: each value's own date, kind and side, and a limb's other form.
    const gone = values.flatMap((v) => {
      const side = v.side ?? 'none';
      return replacedSides(v.kind, side).map((s) => measurementKey({ date, kind: v.kind, side: s }));
    });
    const added = values.map(
      (v): BodyMeasurementResponse => ({
        date,
        kind: v.kind,
        side: v.side ?? 'none',
        value: v.value,
        unit: v.unit,
        ...(v.method && { method: v.method }),
      }),
    );
    setRecorded(
      (held) =>
        new Map([
          ...held,
          ...gone.map((key) => [key, null] as const),
          ...added.map((e) => [measurementKey(e), e] as const),
        ]),
    );
  };
  /** A deleted value leaves the list now; the next read no longer has it either (#1999). */
  const onMeasurementDeleted = (deleted: BodyMeasurementResponse) =>
    setRecorded((held) => new Map([...held, [measurementKey(deleted), null]]));

  return (
    <div>
      <div className={styles.tabs} role="tablist" aria-label="History views" onKeyDown={(e) => rovingKeyDown(e, 'tab')}>
        <button
          type="button"
          role="tab"
          className={`${styles.tab} ${tab === 'history' ? styles.tabActive : ''}`}
          onClick={() => chooseTab('history')}
          aria-selected={tab === 'history'}
          tabIndex={tab === 'history' ? 0 : -1}
        >
          Lift History
        </button>
        <button
          type="button"
          role="tab"
          className={`${styles.tab} ${tab === 'timeline' ? styles.tabActive : ''}`}
          onClick={() => chooseTab('timeline')}
          aria-selected={tab === 'timeline'}
          tabIndex={tab === 'timeline' ? 0 : -1}
        >
          TM Timeline
        </button>
        <button
          type="button"
          role="tab"
          className={`${styles.tab} ${tab === 'macrocycles' ? styles.tabActive : ''}`}
          onClick={() => chooseTab('macrocycles')}
          aria-selected={tab === 'macrocycles'}
          tabIndex={tab === 'macrocycles' ? 0 : -1}
        >
          Macrocycles
        </button>
        <button
          type="button"
          role="tab"
          className={`${styles.tab} ${tab === 'measurements' ? styles.tabActive : ''}`}
          onClick={() => chooseTab('measurements')}
          aria-selected={tab === 'measurements'}
          tabIndex={tab === 'measurements' ? 0 : -1}
        >
          Measurements
        </button>
      </div>

      <div role="tabpanel">
        {tab === 'history' && <WaitingSetsNote />}
        {tab === 'history' && (
          <LiftHistoryTab
            records={records}
            macrocycles={macrocycles}
            customLifts={customLifts}
            phaseStretches={phaseStretches}
            unit={unit}
          />
        )}
        {tab === 'timeline' && <TmTimelineTab entries={tmEntries} customLifts={customLifts} unit={unit} />}
        {tab === 'macrocycles' && <MacrocyclesTab macrocycles={macrocycles} imports={imports} />}
        {tab === 'measurements' && (
          <MeasurementsTab
            weight={
              <BodyWeightTab
                entries={weighIns}
                onSaved={onSaved}
                onDeleted={onDeleted}
                unit={unit}
                loading={weighInsLoading}
                loadFailed={weighInsFailed}
                onlySavedShown={weighInsFailed && bodyWeights.length === 0 && weighIns.length > 0}
              />
            }
            measurements={shownMeasurements}
            onRecorded={onRecorded}
            onDeleted={onMeasurementDeleted}
            lengthUnit={shownLengthUnit}
            midThighDistanceCm={midThighDistanceCm}
            onLengthUnitChange={(next) => setLengthPick({ from: lengthUnit, unit: next })}
            loadFailed={measurementsFailed}
          />
        )}
      </div>
    </div>
  );
}

/**
 * History lists the sets the server has, so a set waiting on this device isn't in it (#2891): says
 * how many aren't listed, and where they're named, rather than leave the lifter to think them lost.
 */
function WaitingSetsNote() {
  const queue = useOutbox();
  const waiting = waitingSets(queue).length;
  // A set sent while History is open is read again, so the list shows it rather than the note just
  // going (the #2891 tester thought the sent sets lost). Only once an entry leaves the queue: a set
  // deleted offline stops waiting with nothing sent, and a refresh with no connection would fail.
  const unsent = queue.filter((q) => q.refused === undefined).length;
  const router = useRouter();
  const before = useRef(unsent);
  useEffect(() => {
    if (unsent < before.current) router.refresh();
    before.current = unsent;
  }, [unsent, router]);
  if (waiting === 0) return null;
  return (
    <p className={styles.waitingNote}>
      {waiting === 1
        ? '1 set waiting to send isn’t listed here yet. The notice at the top of the page names it.'
        : `${waiting} sets waiting to send aren’t listed here yet. The notice at the top of the page names them.`}
    </p>
  );
}

/** The changes `list` doesn't show yet: a saved weigh-in it lacks, or a deleted one it still has. */
function withoutShown(
  changes: ReadonlyMap<string, BodyWeightResponse | null>,
  list: BodyWeightResponse[],
): ReadonlyMap<string, BodyWeightResponse | null> {
  const byDate = new Map(list.map((e) => [e.date, e]));
  const held = new Map(changes);
  for (const [date, change] of changes) {
    const listed = byDate.get(date);
    const shown =
      change === null ? listed === undefined : listed?.weight === change.weight && listed.unit === change.unit;
    if (shown) held.delete(date);
  }
  return held.size === changes.size ? changes : held;
}

/** A stored value's identity: its date, kind and side, and for body fat its method (#2072). */
const measurementKey = (e: Pick<BodyMeasurementResponse, 'date' | 'kind' | 'side' | 'method'>) =>
  `${e.date}|${e.kind}|${e.side}|${bodyFatMethodOf(e) ?? ''}`;

/** The recorded measurements `list` doesn't show yet: a saved value it lacks, or a replaced one it still has. */
function measurementsNotShown(
  recorded: ReadonlyMap<string, BodyMeasurementResponse | null>,
  list: BodyMeasurementResponse[],
): ReadonlyMap<string, BodyMeasurementResponse | null> {
  const byKey = new Map(list.map((e) => [measurementKey(e), e]));
  const held = new Map(recorded);
  for (const [key, change] of recorded) {
    const listed = byKey.get(key);
    const shown = change === null ? listed === undefined : listed?.value === change.value && listed.unit === change.unit;
    if (shown) held.delete(key);
  }
  return held.size === recorded.size ? recorded : held;
}

const ORIGIN_LABEL: Record<MacrocycleOrigin, string> = {
  imported: 'Imported',
  live: 'Logged here',
  legacy: 'Earlier records',
  'non-cycle': 'Outside a macrocycle',
};

/**
 * Every macrocycle of the program, newest first (ADR-042), each with an Undo for the newest import
 * that touched it (#1257). An import is undone as a whole, so it asks first, and one undo runs at a
 * time: an import shows its Undo on every macrocycle it touched.
 */
function MacrocyclesTab({
  macrocycles,
  imports,
}: {
  macrocycles: MacrocycleSummaryResponse[];
  imports: ImportBatchSummary[];
}) {
  const router = useRouter();
  /** The macrocycle whose Undo is asking to confirm. */
  const [confirming, setConfirming] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<{ row: string; message: string } | null>(null);
  /** The last undo's outcome, kept across the refresh that removes its rows. */
  const [result, setResult] = useState<string | null>(null);
  const [focusTarget, setFocusTarget] = useState<{ kind: 'confirm' | 'trigger'; id: string } | 'result' | null>(null);
  const triggers = useRef(new Map<string, HTMLButtonElement>());
  const confirmButton = useRef<HTMLButtonElement>(null);
  const resultRef = useRef<HTMLParagraphElement>(null);

  // Focus follows the control that replaced the one focused: the confirm button when it opens, the
  // Undo button again on Cancel, and the outcome once the undone rows are gone.
  useEffect(() => {
    if (focusTarget === null) return;
    if (focusTarget === 'result') resultRef.current?.focus();
    else if (focusTarget.kind === 'confirm') confirmButton.current?.focus();
    else triggers.current.get(focusTarget.id)?.focus();
    setFocusTarget(null);
  }, [focusTarget]);

  const importOf = useMemo(() => {
    const byMacrocycle = new Map<string, ImportBatchSummary>();
    for (const batch of imports) {
      for (const id of batch.macrocycleIds) if (!byMacrocycle.has(id)) byMacrocycle.set(id, batch);
    }
    return byMacrocycle;
  }, [imports]);
  // Imports with no macrocycle in the table, such as one that replaced stored history with only
  // non-cycle sets (#1182). Undoing one puts back what it replaced, so it gets its own Undo.
  const withoutMacrocycle = useMemo(() => imports.filter((b) => b.macrocycleIds.length === 0), [imports]);

  async function handleUndo(batch: ImportBatchSummary, row: string) {
    setBusy(true);
    setError(null);
    try {
      const undone = await undoImport(batch.program, batch.id, localToday());
      setConfirming(null);
      setResult(undoSummary(undone));
      setFocusTarget('result');
      router.refresh();
    } catch (e) {
      logClientError('undoImport', e, { programId: batch.program, batchId: batch.id });
      setError({ row, message: e instanceof Error ? e.message : 'Undo failed' });
      // The confirm button was disabled while the undo ran, which drops its focus: hand it back.
      setFocusTarget({ kind: 'confirm', id: row });
    } finally {
      setBusy(false);
    }
  }

  /** An import's Undo, asking first. `key` names the row it's on: a macrocycle id, or the batch's. */
  function undoControl(key: string, batch: ImportBatchSummary, triggerLabel: string) {
    const question = `undo-question-${key}`;
    return (
      <div className={styles.undoImport}>
        {confirming === key ? (
          <>
            <span id={question}>
              Undo this import? Every set it added goes, from every program and macrocycle it wrote to.
            </span>
            <button
              ref={confirmButton}
              type="button"
              className={styles.undoButton}
              aria-describedby={question}
              onClick={() => handleUndo(batch, key)}
              disabled={busy}
            >
              {busy ? 'Undoing…' : 'Undo import'}
            </button>
            <button
              type="button"
              className={styles.undoButton}
              onClick={() => {
                setConfirming(null);
                setFocusTarget({ kind: 'trigger', id: key });
              }}
              disabled={busy}
            >
              Cancel
            </button>
          </>
        ) : (
          <button
            ref={(el) => {
              if (el) triggers.current.set(key, el);
              else triggers.current.delete(key);
            }}
            type="button"
            className={styles.undoButton}
            aria-label={triggerLabel}
            onClick={() => {
              setConfirming(key);
              setError(null);
              setResult(null);
              setFocusTarget({ kind: 'confirm', id: key });
            }}
            disabled={busy}
          >
            Undo import
          </button>
        )}
        {error?.row === key && (
          <p role="alert" className={styles.undoError}>
            {error.message}
          </p>
        )}
      </div>
    );
  }

  const otherImports =
    withoutMacrocycle.length > 0 ? (
      <ul className={styles.otherImports} aria-label="Imports with no macrocycle here">
        {withoutMacrocycle.map((batch) => {
          const day = batch.createdAt.slice(0, 10);
          return (
            <li key={batch.id}>
              Import of {day}, which replaced stored history and added no macrocycle here
              {undoControl(`batch-${batch.id}`, batch, `Undo import of ${day}`)}
            </li>
          );
        })}
      </ul>
    ) : null;

  // Both branches render the outcome as the first child of a `div`, so undoing the last import
  // keeps the same element, with its focus and announcement, when the table gives way.
  if (macrocycles.length === 0) {
    return (
      <div>
        <UndoResult result={result} resultRef={resultRef} />
        {otherImports}
        <p className={styles.empty}>No macrocycles yet.</p>
      </div>
    );
  }
  return (
    <div>
      <UndoResult result={result} resultRef={resultRef} />
      {otherImports}
      <div className={styles.tableWrapper}>
        <table className={styles.table}>
          <thead>
            <tr>
              <th>Macrocycle</th>
              <th>Start</th>
              <th>End</th>
              <th>Status</th>
              <th>Source</th>
              <th>
                <span className={styles.srOnly}>Actions</span>
              </th>
            </tr>
          </thead>
          <tbody>
            {macrocycles
              .slice()
              .reverse()
              .map((m) => {
                const batch = importOf.get(m.id);
                return (
                  <tr key={m.id}>
                    <td>
                      {m.macrocycleNum}
                      {m.current && ' (current)'}
                    </td>
                    <td>{m.startDate}</td>
                    <td>{m.endDate ?? '—'}</td>
                    <td>{STATUS_LABEL[m.status]}</td>
                    <td>{ORIGIN_LABEL[m.origin]}</td>
                    <td>
                      {batch && undoControl(m.id, batch, `Undo import of macrocycle ${m.macrocycleNum}`)}
                    </td>
                  </tr>
                );
              })}
          </tbody>
        </table>
      </div>
    </div>
  );
}

/** The last undo's outcome, in a live region that's always mounted so the outcome is announced. */
function UndoResult({
  result,
  resultRef,
}: {
  result: string | null;
  resultRef: React.RefObject<HTMLParagraphElement | null>;
}) {
  return (
    <div role="status">
      {result && (
        <p ref={resultRef} tabIndex={-1} className={styles.undoResult}>
          {result}
        </p>
      )}
    </div>
  );
}

/**
 * Lift History with no rows to show: names the search and lift filter that hid them, and offers to
 * clear both (#2281).
 */
function NoMatches({ search, lift, onClear }: { search: string; lift: string; onClear: () => void }) {
  if (!search && !lift) return <p className={styles.empty}>No records match the current filters.</p>;
  // A search of spaces alone still filters (it is matched as typed), so it is named too.
  const term = search.trim() ? `“${search.trim()}”` : 'the search';
  const message = search ? `No ${lift ? `${lift} ` : ''}records match ${term}.` : `No ${lift} records.`;
  const clear = search && lift ? 'Clear search and lift filter' : search ? 'Clear search' : 'Clear lift filter';
  return (
    <div className={styles.noMatches}>
      <p className={styles.empty}>{message}</p>
      <button type="button" className={styles.inlineButton} onClick={onClear}>
        {clear}
      </button>
    </div>
  );
}

/** The Lift History table's column count: the edit form's row spans them all. Keep in step with its `<th>`s. */
const LIFT_HISTORY_COLUMNS = 8;

function LiftHistoryTab({
  records,
  macrocycles,
  customLifts,
  phaseStretches,
  unit,
}: {
  records: EnrichedRecord[];
  /** The shown program's macrocycles: a set in a `live` or `legacy` one can be edited here (#1995). */
  macrocycles: readonly MacrocycleSummaryResponse[];
  customLifts: readonly CustomLiftName[];
  phaseStretches: readonly PhaseStretchResponse[];
  unit: WeightUnit;
}) {
  const [search, setSearch] = useState('');
  const [liftFilter, setLiftFilter] = useState('');
  /** The set whose edit form is open (#1995). */
  const [editing, setEditing] = useState<string | null>(null);
  const editButtons = useRef(new Map<string, HTMLButtonElement>());

  // The macrocycle id each editable set's write names. Non-cycle sets are edited on their own
  // page, and an imported macrocycle can't be changed (ADR-042), so neither is here.
  const editableIn = useMemo(
    () => new Map(macrocycles.filter((m) => m.origin !== 'imported').map((m) => [m.macrocycleNum, m.id])),
    [macrocycles],
  );
  const macrocycleIdOf = (r: EnrichedRecord) =>
    r.program === NON_CYCLE_PROGRAM ? undefined : editableIn.get(r.macrocycleNum);

  /** True while a save or delete is in flight: no other row's form opens until it settles. */
  const [saving, setSaving] = useState(false);
  /**
   * Sets deleted here (#2158), left out of the list at once rather than when the refresh lands.
   */
  const [deleted, setDeleted] = useState<ReadonlySet<string>>(new Set());
  // Once the refreshed records no longer hold a deleted set, its id is let go: an id is built from
  // the set's place in the program, so the same set logged again later comes back with it.
  useEffect(() => {
    setDeleted((ids) => {
      const held = new Set(records.map((r) => r.id));
      const kept = [...ids].filter((id) => held.has(id));
      return kept.length === ids.size ? ids : new Set(kept);
    });
  }, [records]);
  /** Says a save or delete went through, for screen readers and for a row the search now hides. */
  const [savedNote, setSavedNote] = useState<string | null>(null);
  const searchInput = useRef<HTMLInputElement>(null);

  /** The set whose Edit button takes focus back once its form has closed. */
  const [refocus, setRefocus] = useState<string | null>(null);
  useEffect(() => {
    if (refocus === null) return;
    editButtons.current.get(refocus)?.focus();
    setRefocus(null);
  }, [refocus]);
  /**
   * The set last saved or deleted: a changed note can drop it out of the search once the page
   * refreshes, and a deleted one leaves the list.
   */
  const [lastSaved, setLastSaved] = useState<string | null>(null);
  const closeEdit = (id: string, saved: boolean) => {
    setSaving(false);
    setEditing((open) => (open === id ? null : open));
    setRefocus(id);
    setSavedNote(saved ? 'Set saved.' : null);
    setLastSaved(saved ? id : null);
  };
  // Focus goes to the next set's Edit (else the one before), where the deleted row was; with
  // neither, the effect below hands it to the search box.
  const removeDeleted = (id: string) => {
    const at = visible.findIndex((r) => r.id === id);
    const neighbour = [...visible.slice(at + 1), ...visible.slice(0, at).reverse()].find(
      (r) => r.id !== id && editButtons.current.has(r.id),
    );
    if (neighbour) setRefocus(neighbour.id);
    setSaving(false);
    setEditing((open) => (open === id ? null : open));
    setDeleted((ids) => new Set(ids).add(id));
    setSavedNote('Set deleted.');
    setLastSaved(id);
  };

  const listing = useMemo(() => liftListing(records.map((r) => r.lift), customLifts), [records, customLifts]);
  const lifts = useMemo(
    () => Array.from(new Set(records.map((r) => listing(r.lift)))).sort(),
    [records, listing],
  );
  // From every record, so a filter that hides a partner's sets still names it.
  const partners = useMemo(() => groupPartners(records, listing), [records, listing]);

  const visible = useMemo(() => {
    const q = search.toLowerCase();
    return records.filter((r) => {
      if (deleted.has(r.id)) return false;
      if (liftFilter && listing(r.lift) !== liftFilter) return false;
      if (q) {
        const matchesLift = [r.lift, listing(r.lift), liftIdFor(r.lift)].some((name) =>
          name.toLowerCase().includes(q),
        );
        const matchesDate = r.date.includes(q);
        const matchesNotes = r.notes.toLowerCase().includes(q);
        const matchesComplex = r.complex?.toLowerCase().includes(q) ?? false;
        if (!matchesLift && !matchesDate && !matchesNotes && !matchesComplex) return false;
      }
      return true;
    });
  }, [records, deleted, search, liftFilter, listing]);

  // When the rows no longer hold the saved or deleted set, its Edit button took focus with it:
  // hand focus to the search box, which is what hid the set, or, for a deleted set with no other
  // Edit to go to, the top of the list.
  useEffect(() => {
    if (lastSaved === null || editButtons.current.has(lastSaved)) return;
    if (document.activeElement === document.body) searchInput.current?.focus();
    setLastSaved(null);
  }, [visible, lastSaved]);

  // The phase tag of each date that has one (#1564), worked out once per date rather than per row
  // on every keystroke.
  const tagsByDate = useMemo(() => {
    const tags = new Map<string, PhaseTagText>();
    for (const date of new Set(records.map((r) => r.date))) {
      const tag = phaseTag(phaseStretches, date);
      if (tag) tags.set(date, tag);
    }
    return tags;
  }, [records, phaseStretches]);

  return (
    <div>
      <div className={styles.filters}>
        <input
          ref={searchInput}
          type="text"
          placeholder="Search lift, date, complex, or notes…"
          value={search}
          onChange={(e) => setSearch(e.target.value)}
          className={styles.searchInput}
          aria-label="Search records"
        />
        <select
          value={liftFilter}
          onChange={(e) => setLiftFilter(e.target.value)}
          className={styles.select}
          aria-label="Filter by lift"
        >
          <option value="">All Lifts</option>
          {lifts.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </div>
      <p role="status" className={styles.editSetHint}>
        {savedNote}
      </p>

      {visible.length === 0 ? (
        <NoMatches
          search={search}
          lift={liftFilter}
          onClear={() => {
            setSearch('');
            setLiftFilter('');
            searchInput.current?.focus();
          }}
        />
      ) : (
        <div className={styles.tableWrapper}>
          <table className={`${styles.table} ${styles.setsTable}`}>
            <thead>
              <tr>
                <th>Date</th>
                <th>Lift</th>
                <th>Weight × Reps</th>
                <th>TM</th>
                <th>% of TM</th>
                <th>Context</th>
                <th>Notes</th>
                {/* Holds the record badge, supplements link and phase tag (#2229). */}
                <th><span className={styles.srOnly}>Details</span></th>
              </tr>
            </thead>
            <tbody>
              {visible.map((r) => {
                const macrocycleId = macrocycleIdOf(r);
                return (
                <Fragment key={r.id}>
                <tr>
                  <td>{r.date}</td>
                  <td>
                    {listing(r.lift)}
                    {/* In the Lift column, which stays on screen while a phone scrolls the table. */}
                    {macrocycleId !== undefined && editing !== r.id && (
                      <div>
                        <button
                          ref={(el) => {
                            if (el) editButtons.current.set(r.id, el);
                            else editButtons.current.delete(r.id);
                          }}
                          type="button"
                          className={styles.inlineButton}
                          aria-label={`Edit ${listing(r.lift)} set of ${r.date}`}
                          disabled={saving}
                          onClick={() => {
                            setSavedNote(null);
                            setEditing(r.id);
                          }}
                        >
                          Edit
                        </button>
                      </div>
                    )}
                  </td>
                  <td>
                    {formatWeight(loggedTotalLoad(r), 'lbs', unit)} × {r.reps}
                    {/* A bodyweight lift's set shows its total; the load added to body weight is its note (#2976). */}
                    {r.loggedBodyWeight !== undefined && (
                      <div className={styles.loadNote}>{addedLoadNote(r.weight, unit)}</div>
                    )}
                  </td>
                  <td>
                    {r.tmAtTime !== null
                      ? formatWeight(r.tmAtTime, r.tmUnit ?? 'lbs', unit)
                      : '—'}
                  </td>
                  <td>{r.tmPercent !== null ? `${r.tmPercent}%` : '—'}</td>
                  <td>
                    {r.program === NON_CYCLE_PROGRAM ? (
                      <Link href={`/non-cycle/${r.workoutNum}`}>Non-cycle workout {r.workoutNum}</Link>
                    ) : (
                      <>
                        Macrocycle {r.macrocycleNum}, Workout {r.workoutNum}
                      </>
                    )}
                    {complexTag(r) && <div className={styles.complexTag}>{complexTag(r)}</div>}
                    {setStructureTags(r, partners[r.id] ?? [], unit).map((tag) => (
                      <div key={tag} className={styles.complexTag}>{tag}</div>
                    ))}
                  </td>
                  <td>{r.notes || '—'}</td>
                  <td>
                    {r.isPR && <span className={styles.prBadge}>PR</span>}
                    <SupplementsLink date={r.date} />
                    {/* On its own line, so the cell grows down rather than widening the table. */}
                    {tagsByDate.has(r.date) && (
                      <div>
                        <PhaseTag tag={tagsByDate.get(r.date)} />
                      </div>
                    )}
                  </td>
                </tr>
                {macrocycleId !== undefined && editing === r.id && (
                  <tr>
                    <td colSpan={LIFT_HISTORY_COLUMNS}>
                      <EditSetForm
                        record={r}
                        liftName={listing(r.lift)}
                        macrocycleId={macrocycleId}
                        unit={unit}
                        onDone={(saved) => closeEdit(r.id, saved)}
                        onDeleted={() => removeDeleted(r.id)}
                        onSaving={setSaving}
                      />
                    </td>
                  </tr>
                )}
                </Fragment>
                );
              })}
            </tbody>
          </table>
        </div>
      )}
    </div>
  );
}

/** The stack the lifter was on that day (#1378). Nothing for a date that isn't `YYYY-MM-DD`. */
function SupplementsLink({ date }: { date: string }) {
  const href = supplementsOnHref(date);
  return href ? (
    <Link href={href} aria-label={`Supplements on ${formatDay(date)}`} className={styles.supplementsLink}>
      Supplements
    </Link>
  ) : null;
}

function TmTimelineTab({
  entries,
  customLifts,
  unit,
}: {
  entries: TrainingMaxHistoryEntryResponse[];
  customLifts: readonly CustomLiftName[];
  unit: WeightUnit;
}) {
  const [liftFilter, setLiftFilter] = useState('');

  const listing = useMemo(() => liftListing(entries.map((e) => e.lift), customLifts), [entries, customLifts]);
  const lifts = useMemo(
    () => Array.from(new Set(entries.map((e) => listing(e.lift)))).sort(),
    [entries, listing],
  );

  const byLift = useMemo(() => {
    const filtered = liftFilter
      ? entries.filter((e) => listing(e.lift) === liftFilter)
      : entries;
    const groups = new Map<string, TrainingMaxHistoryEntryResponse[]>();
    for (const e of filtered) {
      const lift = listing(e.lift);
      const group = groups.get(lift) ?? [];
      group.push(e);
      groups.set(lift, group);
    }
    return Array.from(groups.entries())
      .sort(([a], [b]) => a.localeCompare(b))
      .map(([lift, es]) => ({
        lift,
        entries: es.slice().sort((a, b) => b.date.localeCompare(a.date)),
      }));
  }, [entries, liftFilter, listing]);

  return (
    <div>
      <div className={styles.filters}>
        <select
          value={liftFilter}
          onChange={(e) => setLiftFilter(e.target.value)}
          className={styles.select}
          aria-label="Filter by lift"
        >
          <option value="">All Lifts</option>
          {lifts.map((l) => (
            <option key={l} value={l}>{l}</option>
          ))}
        </select>
      </div>

      {byLift.length === 0 ? (
        <p className={styles.empty}>No TM history recorded yet.</p>
      ) : (
        byLift.map(({ lift, entries: liftEntries }) => (
          <section key={lift} className={styles.liftGroup}>
            <h2 className={styles.liftGroupHeading}>{lift}</h2>
            <div className={styles.tableWrapper}>
              <table className={styles.table}>
                <thead>
                  <tr>
                    <th>Date</th>
                    <th>Weight</th>
                    <th>Source</th>
                    <th><span className={styles.srOnly}>Record</span></th>
                  </tr>
                </thead>
                <tbody>
                  {liftEntries.map((e) => (
                    <tr key={e.id}>
                      <td>{e.date}</td>
                      <td>
                        {formatWeight(e.weight, e.unit, unit)}
                      </td>
                      <td>
                        {e.source === 'test' ? 'Test Week' : 'Program'}
                      </td>
                      <td>
                        {e.isPR && (
                          <>
                            <span className={styles.prBadge}>PR</span>
                            <SupplementsLink date={e.date} />
                          </>
                        )}
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </section>
        ))
      )}
    </div>
  );
}
