import { useCallback, useMemo } from 'react';
import type { ImportDelta } from '@lifting-logbook/types';
import {
  ImportStep,
  buildLiftLookup,
  columnModel,
  goalRowSpellings,
  kindsForTarget,
  mapMaxLifts,
  mapUnknownLifts,
  pendingUnknownLifts,
  rememberableLifts,
  resolveLiftValue,
  reviewCounts,
  rowLiftText,
  suggestedLiftNames,
  trainingMaxCommitRows,
  visibleDeltas,
  visibleImportSteps,
  type QueuedTab,
} from '@lifting-logbook/view-models/import';
import { localToday } from '@/lib/calendarDay';
import type { WizardProps, WizardState } from './types';

/**
 * Everything the wizard shows or checks that follows from its state (#991). The Review values are
 * memoized on what they read: the remap input is controlled, so every keystroke re-renders the
 * wizard, and each scan can walk up to MAX_IMPORT_ROWS rows (#911 review, eighth pass).
 */
export function useWizardModel(state: WizardState, props: WizardProps) {
  const { preview, programId, excludedKeys, liftOverrides, customLifts, reviewMaxes, step } = state;
  const destination = preview?.destination ?? null;
  const selectedProgram = props.programs.find((p) => p.id === programId);
  const availableKinds = kindsForTarget(selectedProgram);
  const destinationUnavailable = destination !== null && !availableKinds.includes(destination);
  // Lift records go through the Assign step once the server has it on (IMPORT_ASSIGN_ENABLED).
  const assignActive = preview?.assignEnabled === true && destination === 'lift-records';
  const steps = visibleImportSteps(assignActive);
  const previewBody = preview?.preview ?? null;
  const deltas = useMemo(() => previewBody?.deltas ?? [], [previewBody]);

  const columns = columnModel(destination, preview?.columnMappings ?? null, state.columnOverrides);

  const goalSpellings = useMemo(() => goalRowSpellings(previewBody), [previewBody]);

  // Only show the incomplete/ambiguous filter chips when such rows exist.
  const { hasIncomplete, hasAmbiguous } = useMemo(
    () => ({
      hasIncomplete: deltas.some((d) => d.status === 'incomplete'),
      hasAmbiguous: deltas.some((d) => d.status === 'ambiguous'),
    }),
    [deltas],
  );
  const shownDeltas = useMemo(
    () => visibleDeltas(deltas, state.reviewFilter, state.needsLiftSnapshot),
    [deltas, state.reviewFilter, state.needsLiftSnapshot],
  );

  const lifts = useMemo(() => buildLiftLookup(customLifts), [customLifts]);
  const resolve = useCallback((raw: string) => resolveLiftValue(lifts, raw), [lifts]);
  const textOf = useCallback((d: ImportDelta) => rowLiftText(liftOverrides, d), [liftOverrides]);

  // The lift Review pre-filled for each unknown name, so a box still holding it says so (#1573).
  const suggestedNames = useMemo(
    () => suggestedLiftNames(deltas, destination, lifts.exact, previewBody?.unknownLifts),
    [deltas, previewBody, destination, lifts],
  );

  const counts = useMemo(() => reviewCounts(deltas, excludedKeys, textOf, resolve), [deltas, excludedKeys, textOf, resolve]);
  const needsLiftCount = counts.needsLiftKeys.size;
  const unresolvedCount = needsLiftCount + counts.incomplete;
  // Skipped rows that differ from their stored set, from the dry run like Preview's other counts,
  // so it follows Review's excludes and edits (#1223).
  const changedCount = state.plannedCommit?.counts.changed ?? state.plannedCommit?.counts.assigned?.changed ?? 0;
  // How many rows a training-max commit would send. Review lists only creates and updates, so an
  // empty list can still send unchanged rows, for the server to report as skipped (#1128).
  const trainingMaxRowsToSend =
    destination === 'training-maxes' && reviewMaxes !== null
      ? trainingMaxCommitRows(reviewMaxes, deltas, excludedKeys, localToday()).length
      : null;

  const maxes = useMemo(
    () => mapMaxLifts(reviewMaxes, state.maxLiftText, excludedKeys, deltas, resolve),
    [reviewMaxes, state.maxLiftText, excludedKeys, resolve, deltas],
  );
  const pendingUnknown = useMemo(
    () => pendingUnknownLifts(previewBody?.unknownLifts, excludedKeys),
    [previewBody, excludedKeys],
  );
  const unknown = useMemo(
    () => mapUnknownLifts(pendingUnknown, state.unknownLiftText, resolve),
    [pendingUnknown, state.unknownLiftText, resolve],
  );
  const remember = useMemo(
    () =>
      rememberableLifts({
        destination,
        mappedMaxLifts: maxes.mappedMaxLifts,
        mappedUnknownLifts: unknown.mappedUnknownLifts,
        deltas,
        excludedKeys,
        exactKnownLiftKeys: lifts.exact,
        textOf,
        resolve,
      }),
    [destination, maxes.mappedMaxLifts, unknown.mappedUnknownLifts, deltas, excludedKeys, lifts, resolve, textOf],
  );

  // The names rows are creating right now. Keyed by the name submitted, not the row's file text:
  // a second click on a different row creating the same name would otherwise fire a second POST
  // before the first resolves, while two rows sharing file text can be retyped to different names
  // (#911 review, fourth pass).
  const busyLiftNames = useMemo(() => {
    const set = new Set<string>();
    for (const draft of state.createDrafts.values()) {
      if (draft.busy && draft.name) set.add(draft.name);
    }
    return set;
  }, [state.createDrafts]);

  // Only a Sheets run in progress has a current or next tab; a CSV upload never does.
  const sheetRun = state.sourceMode === 'sheet' && step !== ImportStep.SOURCE;
  // Committed, and not since undone, for this workbook fetch, kind and program.
  const isCompleted = (tab: Pick<QueuedTab, 'name' | 'kind'>) =>
    state.completedTabs.some(
      (t) =>
        t.workbookId === state.workbookId &&
        t.name === tab.name &&
        t.kind === tab.kind &&
        t.programId === programId &&
        !t.undo,
    );
  // Tabs checked in the overview that this run has not committed yet.
  const pendingSheetTabs: QueuedTab[] = (state.sheetTabs ?? []).flatMap((t) => {
    const kind = state.tabChoices[t.name];
    return kind && t.csv !== null && !isCompleted({ name: t.name, kind }) ? [{ name: t.name, csv: t.csv, kind }] : [];
  });

  const shownRange = state.assignDraft?.overwrite
    ? `${state.assignDraft.overwrite.from}|${state.assignDraft.overwrite.to}`
    : null;

  return {
    destination,
    selectedProgram,
    availableKinds,
    destinationUnavailable,
    assignActive,
    steps,
    previewBody,
    columns,
    goalRowSpellings: goalSpellings,
    hasIncomplete,
    hasAmbiguous,
    visibleDeltas: shownDeltas,
    lifts,
    resolveLiftValue: resolve,
    rowLiftText: textOf,
    suggestedNames,
    reviewCounts: counts,
    needsLiftCount,
    unresolvedCount,
    changedCount,
    trainingMaxRowsToSend,
    ...maxes,
    pendingUnknownLifts: pendingUnknown,
    ...unknown,
    ...remember,
    busyLiftNames,
    currentTab: sheetRun ? state.tabQueue[state.tabIndex] : undefined,
    nextTab: sheetRun ? state.tabQueue[state.tabIndex + 1] : undefined,
    pendingSheetTabs,
    shownRangeRead: state.rangeRead && state.rangeRead.key === shownRange ? state.rangeRead.read : null,
  };
}

export type WizardModel = ReturnType<typeof useWizardModel>;
