import type { ImportDelta, ImportPreviewResponse } from '@lifting-logbook/types';
import { columnModel } from './importColumns';
import {
  buildLiftLookup,
  goalRowSpellings,
  mapMaxLifts,
  mapUnknownLifts,
  pendingUnknownLifts,
  rememberableLifts,
  resolveLiftValue,
  reviewCounts,
  rowLiftText,
  visibleDeltas,
} from './importReview';
import { ImportStep, importStepCount, kindsForTarget, visibleImportSteps, type ImportTarget } from './importSteps';
import type { ImportWizardState, QueuedTab } from './importWizardState';
import { suggestedLiftNames } from './liftSuggestions';
import { trainingMaxCommitRows } from './trainingMaxCommit';

/**
 * Remembers the last value `compute` returned and gives it back while every input is the same
 * (`Object.is`), as React's `useMemo` does for one call site. The model below is rebuilt on every
 * render, and each Review scan can walk up to MAX_IMPORT_ROWS rows, so each value is recomputed
 * only when what it reads changes (#911 review, eighth pass).
 */
function memoOne<D extends readonly unknown[], R>(compute: (...deps: D) => R): (...deps: D) => R {
  let last: { deps: D; value: R } | null = null;
  return (...deps: D): R => {
    if (last && last.deps.length === deps.length && last.deps.every((d, i) => Object.is(d, deps[i]))) {
      return last.value;
    }
    const value = compute(...deps);
    last = { deps, value };
    return value;
  };
}

const NO_DELTAS: ImportDelta[] = [];

/**
 * Makes the function that works out everything the import wizard shows or checks from its state
 * (#991, #3279). Each wizard instance keeps one, so each value is memoized on what it reads: the
 * remap input is controlled, so every keystroke rebuilds the model.
 */
export function createImportWizardModeler() {
  const deltasOf = memoOne((previewBody: ImportPreviewResponse['preview'] | null) => previewBody?.deltas ?? NO_DELTAS);
  const goalSpellingsOf = memoOne(goalRowSpellings);
  const flagsOf = memoOne((deltas: ImportDelta[]) => ({
    hasIncomplete: deltas.some((d) => d.status === 'incomplete'),
    hasAmbiguous: deltas.some((d) => d.status === 'ambiguous'),
  }));
  const shownOf = memoOne(visibleDeltas);
  const liftsOf = memoOne(buildLiftLookup);
  const resolverOf = memoOne((lifts: ReturnType<typeof buildLiftLookup>) => (raw: string) => resolveLiftValue(lifts, raw));
  const textOfOf = memoOne(
    (liftOverrides: ReadonlyMap<number, string>) => (d: ImportDelta) => rowLiftText(liftOverrides, d),
  );
  const suggestedOf = memoOne(suggestedLiftNames);
  const countsOf = memoOne(reviewCounts);
  const maxesOf = memoOne(mapMaxLifts);
  const pendingUnknownOf = memoOne(pendingUnknownLifts);
  const unknownOf = memoOne(mapUnknownLifts);
  const rememberOf = memoOne(
    (
      destination: ImportPreviewResponse['destination'] | null,
      mappedMaxLifts: ReturnType<typeof mapMaxLifts>['mappedMaxLifts'],
      mappedUnknownLifts: ReturnType<typeof mapUnknownLifts>['mappedUnknownLifts'],
      deltas: ImportDelta[],
      excludedKeys: ReadonlySet<string>,
      lifts: ReturnType<typeof buildLiftLookup>,
      textOf: (d: ImportDelta) => string,
      resolve: (raw: string) => string | undefined,
    ) =>
      rememberableLifts({
        destination,
        mappedMaxLifts,
        mappedUnknownLifts,
        deltas,
        excludedKeys,
        exactKnownLiftKeys: lifts.exact,
        textOf,
        resolve,
      }),
  );
  // The names rows are creating right now. Keyed by the name submitted, not the row's file text:
  // a second click on a different row creating the same name would otherwise fire a second POST
  // before the first resolves, while two rows sharing file text can be retyped to different names
  // (#911 review, fourth pass).
  const busyNamesOf = memoOne((createDrafts: ImportWizardState<unknown, unknown>['createDrafts']) => {
    const set = new Set<string>();
    for (const draft of createDrafts.values()) {
      if (draft.busy && draft.name) set.add(draft.name);
    }
    return set;
  });

  /**
   * The model for `state`, given where this user can import to and their local day
   * (`YYYY-MM-DD`), which bounds the training-max rows a commit would send.
   */
  return function importWizardModel<F, O>(
    state: ImportWizardState<F, O>,
    programs: readonly ImportTarget[],
    today: string,
  ) {
    const { preview, programId, excludedKeys, liftOverrides, customLifts, reviewMaxes, step } = state;
    const destination = preview?.destination ?? null;
    const selectedProgram = programs.find((p) => p.id === programId);
    const availableKinds = kindsForTarget(selectedProgram);
    const destinationUnavailable = destination !== null && !availableKinds.includes(destination);
    // Lift records go through the Assign step once the server has it on (IMPORT_ASSIGN_ENABLED).
    const assignActive = preview?.assignEnabled === true && destination === 'lift-records';
    const steps = visibleImportSteps(assignActive, state.sourceMode === 'sheet');
    const previewBody = preview?.preview ?? null;
    const deltas = deltasOf(previewBody);

    const columns = columnModel(destination, preview?.columnMappings ?? null, state.columnOverrides);

    const goalSpellings = goalSpellingsOf(previewBody);

    // Only show the incomplete/ambiguous filter chips when such rows exist.
    const { hasIncomplete, hasAmbiguous } = flagsOf(deltas);
    const shownDeltas = shownOf(deltas, state.reviewFilter, state.needsLiftSnapshot);

    const lifts = liftsOf(customLifts);
    const resolve = resolverOf(lifts);
    const textOf = textOfOf(liftOverrides);

    // The lift Review pre-filled for each unknown name, so a box still holding it says so (#1573).
    const suggestedNames = suggestedOf(deltas, destination, lifts.exact, previewBody?.unknownLifts);

    const counts = countsOf(deltas, excludedKeys, textOf, resolve);
    const needsLiftCount = counts.needsLiftKeys.size;
    const unresolvedCount = needsLiftCount + counts.incomplete;
    // Skipped rows that differ from their stored set, from the dry run like Preview's other counts,
    // so it follows Review's excludes and edits (#1223).
    const changedCount = state.plannedCommit?.counts.changed ?? state.plannedCommit?.counts.assigned?.changed ?? 0;
    // How many rows a training-max commit would send. Review lists only creates and updates, so an
    // empty list can still send unchanged rows, for the server to report as skipped (#1128).
    const trainingMaxRowsToSend =
      destination === 'training-maxes' && reviewMaxes !== null
        ? trainingMaxCommitRows(reviewMaxes, deltas, excludedKeys, today).length
        : null;

    const maxes = maxesOf(reviewMaxes, state.maxLiftText, excludedKeys, deltas, resolve);
    const pendingUnknown = pendingUnknownOf(previewBody?.unknownLifts, excludedKeys);
    const unknown = unknownOf(pendingUnknown, state.unknownLiftText, resolve);
    const remember = rememberOf(
      destination,
      maxes.mappedMaxLifts,
      unknown.mappedUnknownLifts,
      deltas,
      excludedKeys,
      lifts,
      textOf,
      resolve,
    );

    const busyLiftNames = busyNamesOf(state.createDrafts);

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
      stepCount: importStepCount(steps, step),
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
  };
}

/** What the import wizard shows or checks, from {@link createImportWizardModeler}. */
export type ImportWizardModel = ReturnType<ReturnType<typeof createImportWizardModeler>>;
