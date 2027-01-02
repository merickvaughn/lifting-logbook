import type { ImportPreviewResponse } from '@lifting-logbook/types';
import {
  confirmLift,
  initialDraft,
  withChangedCounts,
  withMember,
  withRangeCounts,
  withScopeCounts,
} from './assignDraft';
import { NO_COLUMN_OVERRIDES } from './importReview';
import {
  applyResolvedLift,
  chooseColumnFor,
  initialReviewMaxes,
  keepCollisionRow,
  mapColumn,
  prefillSuggestedLifts,
  toggleSelection,
} from './importReviewEdits';
import { ImportStep, previousImportStep } from './importSteps';
import type { ImportWizardAction } from './importWizardActions';
import type { CreateLiftDraft, ImportWizardState } from './importWizardState';

export type { ImportWizardAction } from './importWizardActions';

type S<F, O> = ImportWizardState<F, O>;

function withSuggestionsReset<F, O>(state: S<F, O>): S<F, O> {
  return { ...state, suggestState: { phase: 'unasked' }, suggestAnswers: {}, suggestFocus: false };
}

// A fresh grouping asks again (the hook aborts a request still out and clears its cache).
function withAssignCleared<F, O>(state: S<F, O>): S<F, O> {
  return withSuggestionsReset({
    ...state,
    assignRes: null,
    assignDraft: null,
    failedLiftSaves: new Set(),
    assignKey: null,
    assignNotice: null,
    rangeRead: null,
    scopesRead: null,
  });
}

/**
 * Every piece of state keyed to the previous preview's rows, cleared when a new preview replaces
 * them. liftOverrides and createDrafts are keyed by rowIndex, and excludedKeys and selectedKeys by
 * delta.key, both of which collide across previews (ambiguous rows always key as
 * `__ambiguous_<rowIndex>`), so a stale entry would act on an unrelated row of the new preview. A
 * commit failure, or rows the Assign step refused, from the previous preview mustn't still show
 * either (#911, #1402 review).
 */
function withPreviewRowsCleared<F, O>(state: S<F, O>): S<F, O> {
  return withAssignCleared({
    ...state,
    liftOverrides: new Map(),
    createDrafts: new Map(),
    excludedKeys: new Set(),
    selectedKeys: new Set(),
    lastSelectedKey: null,
    reviewMaxes: null,
    maxLiftText: new Map(),
    unknownLiftText: new Map(),
    reviewEdited: false,
    forgottenLifts: new Set(),
    keptSpellings: new Set(),
    plannedCommit: null,
    commitErrors: null,
    assignErrors: null,
  });
}

/** Everything tied to one file: shared by the full reset and by moving to the next queued tab. */
function withFileReset<F, O>(state: S<F, O>): S<F, O> {
  return withAssignCleared<F, O>({
    ...state,
    file: null,
    preview: null,
    commitResult: null,
    commitErrors: null,
    assignErrors: null,
    error: null,
    reviewMaxes: null,
    maxLiftText: new Map(),
    unknownLiftText: new Map(),
    reviewEdited: false,
    forgottenLifts: new Set(),
    keptSpellings: new Set(),
    plannedCommit: null,
    excludedKeys: new Set(),
    liftOverrides: new Map(),
    // customLifts is intentionally kept: a lift created this session is real, persisted data.
    createDrafts: new Map(),
    reviewFilter: 'all',
    selectedKeys: new Set(),
    lastSelectedKey: null,
    columnOverrides: new Map(),
    batchId: null,
    undoResult: null,
  });
}

// A preview the lifter's changes produced keeps what Classify and Map columns show: the column
// overrides are keyed to the file's own headers, and the commit applies them to the original file.
function keepClassification(prev: ImportPreviewResponse | null, res: ImportPreviewResponse) {
  return prev && { ...res, classification: prev.classification, columnMappings: prev.columnMappings };
}

function withDraft<F, O>(state: S<F, O>, rowIndex: number, draft: CreateLiftDraft): S<F, O> {
  return { ...state, createDrafts: new Map(state.createDrafts).set(rowIndex, draft) };
}

export function importWizardReducer<F, O>(state: S<F, O>, action: ImportWizardAction<F, O>): S<F, O> {
  switch (action.type) {
    // A patch that changes nothing returns the same state, so React skips the render, as it did for
    // the `useState` setters this replaced.
    case 'set': {
      const changed = Object.entries(action.patch).some(
        ([key, value]) => !Object.is(value, state[key as keyof S<F, O>]),
      );
      return changed ? { ...state, ...action.patch } : state;
    }

    case 'stepSet':
      return state.step === action.step ? state : { ...state, step: action.step };
    // A notice says why Assign was reloaded; it's stale once the lifter moves back.
    case 'stepBack':
      return {
        ...state,
        error: null,
        assignNotice: null,
        step: previousImportStep(state.step, action.assignActive, state.sourceMode === 'sheet'),
      };
    case 'requestStarted':
      return { ...state, busy: true, ...(action.clearError ? { error: null } : {}) };
    case 'requestFailed':
      return { ...state, error: action.message };
    case 'requestEnded':
      return state.busy ? { ...state, busy: false } : state;

    // A template can't take a program file, so moving to one unchecks any tab chosen as one.
    case 'programSelected':
      return {
        ...state,
        programId: action.id,
        tabChoices: Object.fromEntries(
          Object.entries(state.tabChoices).filter(([, kind]) => action.kinds.includes(kind)),
        ),
      };
    case 'sourceModeSet':
      return { ...state, sourceMode: action.mode, error: null };
    case 'sheetUrlChanged':
      return { ...state, sheetUrl: action.url, sheetTabs: null, tabPreviews: {} };
    case 'tabChoicesChanged':
      return { ...state, tabChoices: action.choices };
    case 'tabPreviewSet':
      return { ...state, tabPreviews: { ...state.tabPreviews, [action.key]: action.preview } };
    case 'failedTabPreviewsCleared': {
      const tabPreviews = { ...state.tabPreviews };
      for (const key of action.keys) if (tabPreviews[key]?.status === 'error') delete tabPreviews[key];
      return { ...state, tabPreviews };
    }
    // A new workbook starts a new run. Completed tabs are kept so their Undo stays available.
    case 'workbookFetched':
      return {
        ...state,
        sheetTabs: action.tabs,
        tabChoices: action.choices,
        workbookId: state.workbookId + 1,
        tabPreviews: {},
        tabQueue: [],
        tabIndex: 0,
      };
    case 'tabCompleted':
      // A second "Next tab" press before the first re-renders records the same commit again, and
      // its duplicate would keep offering Undo after the first was undone (#3415 review).
      if (action.tab.batchId !== null && state.completedTabs.some((t) => t.batchId === action.tab.batchId)) return state;
      return { ...state, completedTabs: [...state.completedTabs, action.tab] };
    case 'completedTabUndone':
      return {
        ...state,
        completedTabs: state.completedTabs.map((t) => (t === action.entry ? { ...t, undo: action.undo } : t)),
      };

    // The column overrides are keyed by source header, which collides across files the same way
    // delta.key does, so a new file's preview clears them too (#911 review, third pass).
    case 'previewLoaded':
      return {
        ...withPreviewRowsCleared({ ...state, preview: action.res }),
        columnOverrides: new Map(),
        previewedColumnOverrides: NO_COLUMN_OVERRIDES,
      };
    case 'previewRowsCleared':
      return withPreviewRowsCleared(state);
    case 'previewReplaced':
      return { ...state, preview: keepClassification(state.preview, action.res) };
    case 'reviewEntered': {
      const { rows } = action;
      let next = state;
      if (action.destination === 'training-maxes' && rows && (state.reviewMaxes === null || action.rowsReplaced)) {
        next = { ...next, reviewMaxes: initialReviewMaxes(rows) };
      }
      if (rows) next = { ...next, ...prefillSuggestedLifts(next, rows, action.destination, action.suggested, (raw) => action.resolvedSpellings.get(raw)) };
      return {
        ...next,
        reviewEditsDiscarded: action.editsDiscarded,
        reviewFilter: 'all',
        selectedKeys: new Set(),
        lastSelectedKey: null,
        step: ImportStep.REVIEW,
      };
    }
    case 'columnMapped':
      return {
        ...state,
        columnOverrides: mapColumn(state.columnOverrides, action.sourceHeader, action.value, action.originalField),
      };
    case 'columnChosen':
      return { ...state, columnOverrides: chooseColumnFor(state.columnOverrides, action.field, action.header) };

    case 'rowExcluded':
      return { ...state, excludedKeys: new Set([...state.excludedKeys, action.key]) };
    case 'rowIncluded': {
      const excludedKeys = new Set(state.excludedKeys);
      excludedKeys.delete(action.key);
      return { ...state, excludedKeys };
    }
    case 'rowSelectToggled':
      return {
        ...state,
        selectedKeys: toggleSelection(state.selectedKeys, state.lastSelectedKey, action.key, action.shift, action.keys),
        lastSelectedKey: action.key,
      };
    case 'selectedExcluded':
      return { ...state, excludedKeys: new Set([...state.excludedKeys, ...state.selectedKeys]), selectedKeys: new Set() };
    case 'shownSelectionSet':
      return { ...state, selectedKeys: new Set(action.selected ? action.keys : []), lastSelectedKey: null };
    case 'selectionPruned': {
      const shown = new Set(action.keys);
      const kept = [...state.selectedKeys].filter((k) => shown.has(k));
      // Unchanged state, so the effect that prunes on every render doesn't loop.
      if (kept.length === state.selectedKeys.size) return state;
      const last = state.lastSelectedKey;
      return { ...state, selectedKeys: new Set(kept), lastSelectedKey: last !== null && shown.has(last) ? last : null };
    }
    case 'needsLiftShown':
      return { ...state, needsLiftSnapshot: action.keys, reviewFilter: 'needs-lift' };
    // Always set, including '': deleting the entry would fall back to the file's text, so the
    // input could never be cleared (#911 review, second pass). A prior failed create's error is
    // about the old text, so it goes (#911 review, third pass).
    case 'liftTextChanged': {
      const draft = state.createDrafts.get(action.rowIndex);
      return {
        ...state,
        reviewEdited: true,
        liftOverrides: new Map(state.liftOverrides).set(action.rowIndex, action.text),
        createDrafts:
          draft && draft.error !== null
            ? new Map(state.createDrafts).set(action.rowIndex, { ...draft, error: null })
            : state.createDrafts,
      };
    }
    case 'maxLiftTextChanged':
      return { ...state, reviewEdited: true, maxLiftText: new Map(state.maxLiftText).set(action.lift, action.text) };
    case 'unknownLiftTextChanged':
      return {
        ...state,
        reviewEdited: true,
        unknownLiftText: new Map(state.unknownLiftText).set(action.spelling, action.text),
      };
    // An edited max is dated today, not with the file's date.
    case 'maxWeightChanged':
      return {
        ...state,
        reviewEdited: true,
        reviewMaxes:
          state.reviewMaxes &&
          state.reviewMaxes.map((r) => (r.lift === action.lift ? { ...r, weight: action.weight, date: undefined } : r)),
      };
    case 'rememberToggled': {
      const forgottenLifts = new Set(state.forgottenLifts);
      if (action.remember) forgottenLifts.delete(action.spelling);
      else forgottenLifts.add(action.spelling);
      return { ...state, forgottenLifts };
    }

    // Clicking the already-selected chip clears the choice.
    case 'createDraftClassified': {
      const existing = state.createDrafts.get(action.rowIndex) ?? { classification: null, busy: false, error: null, name: null };
      return withDraft(state, action.rowIndex, {
        ...existing,
        classification: existing.classification === action.classification ? null : action.classification,
        error: null,
      });
    }
    case 'createStarted': {
      const existing = state.createDrafts.get(action.rowIndex) ?? {
        classification: action.classification,
        busy: false,
        error: null,
        name: null,
      };
      return withDraft(state, action.rowIndex, {
        ...existing,
        classification: action.classification,
        busy: true,
        error: null,
        name: action.name,
      });
    }
    case 'createDraftFailed': {
      const existing = state.createDrafts.get(action.rowIndex);
      return withDraft(state, action.rowIndex, {
        classification: existing?.classification ?? null,
        busy: false,
        error: action.error,
        name: existing?.name ?? null,
      });
    }
    case 'createDraftCleared': {
      const createDrafts = new Map(state.createDrafts);
      createDrafts.delete(action.rowIndex);
      return { ...state, createDrafts };
    }
    case 'liftResolved':
      return {
        ...state,
        reviewEdited: true,
        liftOverrides: applyResolvedLift(
          state.liftOverrides,
          action.deltas,
          action.excludedKeys,
          action.matchOriginalLift,
          action.liftId,
          action.rowIndex,
        ),
      };
    case 'customLiftAdded':
      return { ...state, customLifts: [...state.customLifts, action.lift] };
    // Merged rather than replaced: the refetch can race a sibling row's create, whose lift the
    // server's snapshot may not hold yet (#921). Only a lift this session created is restored, so
    // one deleted elsewhere isn't resurrected (#921 review).
    case 'customLiftsRefetched': {
      const fetchedIds = new Set(action.fetched.map((l) => l.id));
      const missingButSessionCreated = state.customLifts.filter(
        (p) => !fetchedIds.has(p.id) && action.sessionCreated.has(p.id),
      );
      return { ...state, customLifts: [...action.fetched, ...missingButSessionCreated] };
    }
    // A row holding a dropped lift's id goes back to the lift's name, which it shows and can
    // create again (#1124).
    case 'customLiftsReplaced':
      return {
        ...state,
        customLifts: action.latest,
        liftOverrides: new Map(
          [...state.liftOverrides].map(([row, lift]) => [row, action.droppedNames.get(lift) ?? lift]),
        ),
      };
    case 'collisionRowKept': {
      const kept = keepCollisionRow(state.reviewMaxes, state.keptSpellings, action.collision, action.row, action.lift);
      return { ...state, keptSpellings: kept.keptSpellings, reviewMaxes: kept.maxes, reviewEdited: true };
    }
    // The goal preview renumbers the `#N` keys, so exclusions follow their rows across (#1169).
    case 'goalRowKept': {
      const deltas = action.res.preview?.deltas ?? [];
      return {
        ...state,
        liftOverrides: action.overrides,
        reviewEdited: true,
        preview: keepClassification(state.preview, action.res),
        excludedKeys: new Set(deltas.filter((d) => action.excludedRows.has(d.rowIndex)).map((d) => d.key)),
        selectedKeys: new Set(),
        lastSelectedKey: null,
      };
    }

    case 'assignCleared':
      return withAssignCleared(state);
    case 'assignLoaded':
      return {
        ...withSuggestionsReset(state),
        assignRes: action.res,
        assignDraft: initialDraft(action.res),
        assignLoads: state.assignLoads + 1,
        assignKey: action.key,
        assignNotice: action.notice,
        suggestFocus: action.focusYes,
        step: ImportStep.ASSIGN,
      };
    case 'scopeCountsRead':
      return { ...state, assignDraft: state.assignDraft && withScopeCounts(state.assignDraft, action.scopes), scopesRead: null };
    case 'rangeCountsRead':
      return {
        ...state,
        assignDraft: state.assignDraft && withRangeCounts(state.assignDraft, action.from, action.to, action.range),
        rangeRead: null,
      };
    case 'countsChanged':
      return {
        ...state,
        plannedCommit: null,
        commitErrors: null,
        assignDraft: state.assignDraft && withChangedCounts(state.assignDraft, action.counts),
        assignNotice: action.notice,
        step: ImportStep.ASSIGN,
      };
    case 'liftConfirmed':
      return {
        ...state,
        failedLiftSaves: withMember(state.failedLiftSaves, action.name, false),
        assignDraft: state.assignDraft && confirmLift(state.assignDraft, action.name, action.progression),
      };
    case 'liftSaveStarted':
      return {
        ...state,
        liftSaves: new Map(state.liftSaves).set(action.name, action.progression),
        failedLiftSaves: withMember(state.failedLiftSaves, action.name, false),
      };
    case 'liftSaveFailed':
      return { ...state, failedLiftSaves: withMember(state.failedLiftSaves, action.name, true) };
    case 'liftSaveEnded': {
      const liftSaves = new Map(state.liftSaves);
      liftSaves.delete(action.name);
      return { ...state, liftSaves };
    }
    case 'suggestionAnswered':
      return { ...state, suggestAnswers: { ...state.suggestAnswers, [action.index]: action.answer } };
    // Suggestions were checked against the refused grouping, which a reload can group differently.
    case 'breakdownRefused':
      return { ...withAssignCleared({ ...state, plannedCommit: null, commitErrors: null }), step: ImportStep.ASSIGN };

    // Tab previews taken before this commit no longer match what the server would compute.
    case 'committed':
      return {
        ...state,
        batchId: action.result.batchId,
        commitResult: action.result,
        tabPreviews: {},
        step: ImportStep.DONE,
      };
    case 'fileReset':
      return withFileReset(state);
    case 'wizardReset':
      return {
        ...withFileReset(state),
        step: ImportStep.SOURCE,
        sheetTabs: null,
        tabChoices: {},
        tabPreviews: {},
        tabQueue: [],
        tabIndex: 0,
        completedTabs: [],
      };
  }
}
