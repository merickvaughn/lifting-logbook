import { ApiClientError, type ApiClient } from '@lifting-logbook/api-client';
import { defaultFocusPool, focusSettingsFor, keepsFocusMode, localToday, rangeLabel } from '@lifting-logbook/core';
import type {
  CreateFocusBlockRequest,
  EquipmentItem,
  FocusBlock,
  FocusBudget,
  FocusDayPlanResponse,
  FocusTarget,
  LiftMetadataResponse,
  PhaseStretchResponse,
  StoredFocusBlock,
  UpdateFocusBlockRequest,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  DEFAULT_WEIGHT_INCREMENT,
  DEFAULT_WEIGHT_UNIT,
  FOCUS_BLOCK_STALE_CODE,
  resolvePhaseSuggestionDays,
} from '@lifting-logbook/types/values';
import {
  activeBlocks,
  anchoredPatch,
  autoRollSuccessor,
  currentWeek,
  editVersion,
  focusEditChange,
  focusProgramContext,
  focusSaveFailureMessage,
  followOnBlock,
  newFocusBlock,
  poolChange,
  prefilledFocusBlock,
  reorderedIds,
  settingsChangedLift,
  shortDate,
  upNext,
  withPriorities,
  type FocusChange,
  type FocusProgramContext,
  type OwnLift,
  type PhaseFocusSuggestion,
} from '@lifting-logbook/view-models/focus';
import { isCustomProgramId, userPrograms } from '@lifting-logbook/view-models/userPrograms';
import { useCallback, useEffect, useRef, useState } from 'react';

import { useApiClient } from '../api';
import { readLetItEnd, writeLetItEnd } from './focusLetItEnd';
import { FOCUS_BLOCK_CREATE, forgetIdempotencyKey, forgetIdempotencyKeysOf, idempotencyKeyFor } from './idempotencyKeys';
import { programOf } from './program';
import { useLatestRequest } from './useLatestRequest';

/** What the Focus work screen plans against, read once when it opens (#3377). */
export type FocusScreenContext = FocusProgramContext & {
  program: string;
  /** The program's name, as Workout and History show it; undefined when a custom program's read failed. */
  programName: string | undefined;
  macrocycleNum: number | null;
  unit: WeightUnit;
  /** Days before a phase starts that it is suggested a block (#2478), from Settings → Phases. */
  phaseSuggestionDays: number;
  /** The lifter's equipment, which new pools are picked from (#2289); undefined with no saved list, or when it can't be read. */
  owned: readonly EquipmentItem[] | undefined;
  /** The lifter's own lifts, offered last when adding to a pool (#2702). */
  customLifts: readonly OwnLift[];
  /** The lifter's muscles for the lifts they changed (#2702); undefined when they can't be read, which judges lifts by the catalog's. */
  muscleOverrides: readonly LiftMetadataResponse[] | undefined;
};

export type FocusContextState =
  | { status: 'loading' }
  | { status: 'error' }
  | { status: 'loaded'; context: FocusScreenContext };

/**
 * Reads the program context the web's focus page loads on its server: the lifter's settings, the
 * active program's spec and current macrocycle, their custom lifts, their equipment and their
 * muscles. Equipment and muscles are niceties, so a failed read picks pools from every lift and
 * judges them by the catalog's muscles, as the web's does; the rest are needed.
 */
export function useFocusContext(): FocusContextState & { reload: () => void } {
  const client = useApiClient();
  const requests = useLatestRequest();
  const [state, setState] = useState<FocusContextState>({ status: 'loading' });

  const reload = useCallback(() => {
    const id = requests.begin();
    setState({ status: 'loading' });
    void readContext(client).then(
      (context) => requests.isLatest(id) && setState({ status: 'loaded', context }),
      () => requests.isLatest(id) && setState({ status: 'error' }),
    );
  }, [client, requests]);

  useEffect(() => {
    reload();
  }, [reload]);

  return { ...state, reload };
}

async function readContext(client: ApiClient): Promise<FocusScreenContext> {
  const settings = await client.fetchUserSettings();
  const program = programOf(settings);
  const [dashboard, programSpecs, customLifts, owned, muscleOverrides, programName] = await Promise.all([
    client.fetchMacrocycleDashboard(program),
    client.fetchProgramSpec(program),
    client.fetchCustomLifts(),
    // fallback-covered-by: apps/mobile/focus.test.tsx
    client.fetchEquipment().then(
      (response) => response.equipment ?? undefined,
      () => undefined,
    ),
    // fallback-covered-by: apps/mobile/focus.test.tsx
    client.fetchAllLiftMetadata().catch(() => undefined),
    // The program's name, as Workout shows it, not its id (#3517). Only a custom program's needs a
    // read; a failed one shows no name rather than an id.
    // fallback-covered-by: apps/mobile/focus.test.tsx
    (isCustomProgramId(program) ? client.fetchCustomPrograms() : Promise.resolve([])).then(
      (custom) => userPrograms(custom, program).find((p) => p.id === program)?.name,
      () => undefined,
    ),
  ]);
  return {
    ...focusProgramContext({
      program,
      programSpecs,
      dashboard,
      customLifts,
      defaultIncrement: settings.defaultWeightIncrement ?? DEFAULT_WEIGHT_INCREMENT,
    }),
    program,
    programName,
    macrocycleNum: dashboard ? dashboard.macrocycleNum : null,
    unit: settings.unit ?? DEFAULT_WEIGHT_UNIT,
    phaseSuggestionDays: resolvePhaseSuggestionDays(settings.phaseSuggestionDays),
    owned,
    customLifts,
    muscleOverrides,
  };
}

export type WeekPlans = { status: 'loading' } | { status: 'error' } | { status: 'ready'; plans: FocusDayPlanResponse[] };

/** What a save can change, and so what to re-read once the saves are done. */
interface Reread {
  blocks: boolean;
  week: boolean;
  guide: boolean;
}
const NOTHING: Reread = { blocks: false, week: false, guide: false };
const EVERYTHING: Reread = { blocks: true, week: true, guide: true };
const BLOCKS_AND_WEEK: Reread = { blocks: true, week: true, guide: false };

/** How a create went, for the caller that asked for it. */
type CreateOutcome = { saved: (created: StoredFocusBlock) => void; failed?: () => void };

/**
 * The focus blocks, this week's plans, the daily guide and the phases, and every change to them,
 * as the web's `FocusSetup` keeps them (#1057, #3377). Every edit shows at once and saves in the
 * background. Saves run one at a time, in the order made, and once the last one finishes the
 * screen re-reads what they can have changed, so it ends up showing what the API stored,
 * including what the API does on its own, like creating an auto-roll successor.
 */
export function useFocusBlocks(context: FocusScreenContext) {
  const client = useApiClient();
  const { program, workouts, owned } = context;
  // The lifter's calendar day, read once when the screen opens, as the web reads it after mount.
  const [today] = useState(localToday);
  const [blocks, setBlocks] = useState<StoredFocusBlock[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  const [stretches, setStretches] = useState<PhaseStretchResponse[]>([]);
  /** The phase whose dismissal was not stored, by stretch id. */
  const [dismissFailed, setDismissFailed] = useState<string | null>(null);
  const [budget, setBudget] = useState<FocusBudget | null>(null);
  const [guideFailed, setGuideFailed] = useState(false);
  /** What the last saves that failed didn't save, said once the re-read shows what did (#3411). */
  const [saveFailed, setSaveFailed] = useState<string | null>(null);
  const [week, setWeek] = useState<WeekPlans>({ status: 'loading' });
  const [letItEnd, setLetItEnd] = useState<ReadonlySet<string>>(() => new Set());
  /** Creates still in flight: the buttons that create are held until they land. */
  const [creating, setCreating] = useState(0);
  /** Renewal prompts already answered, hidden until the re-read shows what was queued. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());
  /** What the last stored change did, shown on screen and read out (#2776). */
  const [announcement, setAnnouncement] = useState<string | null>(null);
  /** The last stored change to a block's pool, said under that pool too (#2559). */
  const [poolSaved, setPoolSaved] = useState<{ blockId: string; text: string } | null>(null);

  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  /** Bumped by every save, so a re-read that started before it never overwrites its edit. */
  const generation = useRef(0);
  const weekRequest = useRef(0);
  const stale = useRef<Reread>({ ...NOTHING });
  /** The changes whose saves failed since the last re-read, in the order made (#3411). */
  const failedSinceReread = useRef<FocusChange[]>([]);
  const staleSinceReread = useRef(false);
  /** Each block's version from this screen's own checked saves' answers (ADR-039, Amendment 7). */
  const savedVersions = useRef(new Map<string, number>());
  /** Follow-on blocks this screen created, which are never mistaken for auto-roll successors. */
  const queuedHere = useRef(new Set<string>());
  /** The stored "Let it end" answers, once read, and those given on this screen since. */
  const storedLetItEnd = useRef<Promise<ReadonlySet<string>>>(Promise.resolve(new Set()));
  const endedHere = useRef(new Set<string>());
  const mounted = useRef(true);
  useEffect(
    () => () => {
      mounted.current = false;
    },
    [],
  );

  // Each workout's number and date, so its preview plans the blocks running that day (#3446).
  const weekKey = currentWeek(workouts, today)
    .map((workout) => `${workout.workoutNum}@${workout.date}`)
    .join(',');

  const loadWeek = useCallback(
    async (current: () => boolean = () => true) => {
      const request = ++weekRequest.current;
      const week = weekKey ? weekKey.split(',').map((key) => key.split('@') as [string, string]) : [];
      const applies = () => mounted.current && request === weekRequest.current && current();
      if (week.length === 0) {
        setWeek({ status: 'ready', plans: [] });
        return true;
      }
      try {
        const plans = await Promise.all(
          week.map(([num, date]) => client.fetchFocusPlan(program, Number(num), today, undefined, { blocksOn: date })),
        );
        if (applies()) setWeek({ status: 'ready', plans });
        return true;
      } catch {
        if (applies()) setWeek({ status: 'error' });
        return false;
      }
    },
    [client, program, today, weekKey],
  );

  const loadBlocks = useCallback(
    async (current: () => boolean = () => true) => {
      try {
        const loaded = await client.fetchFocusBlocks(today);
        if (mounted.current && current()) {
          setBlocks(loaded);
          setLoadFailed(false);
        }
        return loaded;
      } catch {
        if (mounted.current && current()) setLoadFailed(true);
        return null;
      }
    },
    [client, today],
  );

  const loadGuide = useCallback(
    async (current: () => boolean = () => true) => {
      try {
        const settings = await client.fetchFocusSettings();
        if (mounted.current && current()) {
          setBudget(settings);
          setGuideFailed(false);
        }
        return true;
      } catch {
        if (mounted.current && current()) setGuideFailed(true);
        return false;
      }
    },
    [client],
  );

  useEffect(() => {
    void loadBlocks();
    void loadGuide();
    // The suggestions are an extra, so a failed read leaves them out and the screen works as before.
    // fallback-covered-by: apps/mobile/focus.test.tsx
    client.fetchPhaseStretches().then(
      (read) => mounted.current && setStretches(read),
      () => undefined,
    );
    // Merged with any answered before the file is read, so an early tap isn't lost (#3383 review).
    const read = readLetItEnd();
    storedLetItEnd.current = read;
    void read.then((ids) => mounted.current && setLetItEnd((current) => new Set([...ids, ...current])));
  }, [client, loadBlocks, loadGuide]);

  useEffect(() => {
    void loadWeek();
  }, [loadWeek]);

  /** A retry's answer applies only if no save was queued while it was in flight. */
  function sinceNow(): () => boolean {
    const startedAt = generation.current;
    return () => generation.current === startedAt;
  }

  /**
   * Runs a save after every earlier one. Once none are left, re-reads what the saves can have
   * changed (everything, after a failure), unless another save arrived meanwhile.
   */
  function save(change: FocusChange, task: () => Promise<void>, rereads: Reread) {
    setAnnouncement(null);
    // An earlier save's confirmation would otherwise sit beside this one's failure (#2559).
    setPoolSaved(null);
    generation.current += 1;
    pending.current += 1;
    stale.current = {
      blocks: stale.current.blocks || rereads.blocks,
      week: stale.current.week || rereads.week,
      guide: stale.current.guide || rereads.guide,
    };
    queue.current = queue.current.then(async () => {
      try {
        await task();
      } catch (error) {
        failedSinceReread.current.push(change);
        if (mounted.current) setPoolSaved(null);
        if (error instanceof ApiClientError && error.code === FOCUS_BLOCK_STALE_CODE) staleSinceReread.current = true;
        stale.current = { ...EVERYTHING };
      }
      pending.current -= 1;
      if (pending.current > 0 || !mounted.current) return;

      const needs = stale.current;
      stale.current = { ...NOTHING };
      const current = sinceNow();
      const [blocksRead] = await Promise.all([
        needs.blocks ? loadBlocks(current) : undefined,
        needs.week ? loadWeek(current) : true,
        needs.guide ? loadGuide(current) : true,
      ]);
      if (!current()) {
        stale.current = {
          blocks: stale.current.blocks || needs.blocks,
          week: stale.current.week || needs.week,
          guide: stale.current.guide || needs.guide,
        };
        return;
      }
      if (!mounted.current) return;
      setAnswered(new Set());
      // Claimed only once the blocks on screen really are what the API stored: a failure re-reads
      // every block, so the message can say which of the changed blocks are gone.
      if (failedSinceReread.current.length > 0 && blocksRead) {
        const ids = new Set(blocksRead.map((block) => block.id));
        setSaveFailed(focusSaveFailureMessage(failedSinceReread.current, staleSinceReread.current, ids, 'screen'));
      }
      failedSinceReread.current = [];
      staleSinceReread.current = false;
    });
  }

  const say = (text: string) => mounted.current && setAnnouncement(text);

  /** Resolves once no save is left and the last one's re-read has been answered, either way. */
  async function rereadDone() {
    let last;
    do {
      last = queue.current;
      await last;
    } while (last !== queue.current);
  }

  function patchBlock(id: string, patch: UpdateFocusBlockRequest) {
    const before = blocks?.find((block) => block.id === id);
    if (!blocks || !before) return;
    const full = anchoredPatch(before, patch, today);
    const after = { ...before, ...full };
    const lifts = poolChange(before, patch);
    const settingsOf = settingsChangedLift(before, patch);
    // A new start can move a block between the running list and Up next, either way (#2705).
    const wasActive = activeBlocks(blocks, today).some((block) => block.id === id);
    const listedAfter =
      upNext([after], today).length > 0 ? 'Up next'
      : activeBlocks([after], today).length > 0 ? 'Active focus blocks'
      : null;
    const leaves = listedAfter !== null && wasActive !== (listedAfter === 'Active focus blocks');
    // The API gives an active auto-roll block its successor on the next read, so a new next area
    // goes to that successor too, and going back to prompt removes it. A block this screen queued
    // itself is never treated as one.
    const found = autoRollSuccessor(blocks, before, today);
    const successor = found && !queuedHere.current.has(found.id) ? found : undefined;
    const dropSuccessor = successor && full.onEnd === 'prompt' ? successor : undefined;
    const retarget =
      successor && !dropSuccessor && full.nextArea && full.nextArea !== successor.area ?
        {
          id: successor.id,
          patch: {
            area: full.nextArea,
            ...(full.nextArea === after.area ? { pool: after.pool, selection: after.selection, progression: after.progression }
            : keepsFocusMode(successor.area, full.nextArea) ? { pool: defaultFocusPool(full.nextArea, owned) }
            : focusSettingsFor(full.nextArea, after, owned)),
          },
        }
      : undefined;

    setBlocks(
      (current) =>
        current &&
        current.flatMap((block) => {
          if (block.id === id) return [after];
          if (block.id === dropSuccessor?.id) return [];
          if (block.id === retarget?.id) return [{ ...block, ...retarget.patch }];
          return [block];
        }),
    );
    save(focusEditChange(before, patch), async () => {
      const version = editVersion(before.version, savedVersions.current.get(id));
      const saved = await client.updateFocusBlock(id, version === undefined ? full : { ...full, version }, today);
      if (version !== undefined && Number.isInteger(saved.version)) savedVersions.current.set(id, saved.version);
      // The successor follows only a saved edit; the retarget replaces its area and lifts whatever
      // they hold, so it sends no version.
      if (retarget) await client.updateFocusBlock(retarget.id, retarget.patch, today);
      if (dropSuccessor) await deleteBlock(dropSuccessor.id);
      if (patch.start) {
        say(`Saved. ${after.area} now starts ${shortDate(after.start)}${leaves ? `, and is listed under ${listedAfter}` : ''}.`);
      } else if (lifts || settingsOf) {
        const text = lifts ?? `Saved ${settingsOf}’s settings.`;
        say(text);
        if (mounted.current) setPoolSaved({ blockId: id, text });
      } else {
        say(`Saved the ${after.area} focus block.`);
      }
    }, BLOCKS_AND_WEEK);
  }

  /** Deletes a block, and drops failed creates' keys: one may have stored the block just deleted. */
  async function deleteBlock(id: string) {
    await client.deleteFocusBlock(id);
    forgetIdempotencyKeysOf(FOCUS_BLOCK_CREATE);
  }

  /** Creates a block under one idempotency key per intended block (#2404); `outcome` hears how it went. */
  function createBlock(request: CreateFocusBlockRequest, outcome: CreateOutcome) {
    setCreating((count) => count + 1);
    save({ kind: 'add', area: request.area }, async () => {
      const keyed = [FOCUS_BLOCK_CREATE, request];
      try {
        const created = await client.createFocusBlock(request, today, idempotencyKeyFor(keyed));
        forgetIdempotencyKey(keyed);
        if (request.series) queuedHere.current.add(created.id);
        // A repeat of a create that was stored without an answer returns the block already listed (#2404).
        setBlocks((current) => [...(current ?? []).filter((block) => block.id !== created.id), created]);
        outcome.saved(created);
        setCreating((count) => count - 1);
      } catch (error) {
        if (error instanceof ApiClientError && error.status === 422) forgetIdempotencyKey(keyed);
        outcome.failed?.();
        // Counted until the re-read shows whether it was stored all the same (#2385).
        void rereadDone().then(() => mounted.current && setCreating((count) => count - 1));
        throw error;
      }
    }, BLOCKS_AND_WEEK);
  }

  function addBlock(area: FocusTarget, onAdded: (created: StoredFocusBlock) => void) {
    if (creating > 0 || loadFailed) return;
    const running = blocks ? activeBlocks(blocks, today) : [];
    createBlock(newFocusBlock(area, today, owned), {
      saved: (created) => {
        onAdded(created);
        say(
          `Added the ${created.area} focus block.` +
            (running.some((block) => block.area === created.area) ? ` ${created.area} now has more than one running.` : '') +
            (owned === undefined ? '' : ' Its lifts were picked from the ones your equipment allows.'),
        );
      },
    });
  }

  /** Saves the block a Physique finding filled in; `outcome` hears once the API has answered. */
  function saveDraft(area: FocusTarget, start: string, outcome: CreateOutcome) {
    createBlock(prefilledFocusBlock(area, start, today, owned), outcome);
  }

  function removeBlock({ id, area }: FocusBlock) {
    setBlocks((current) => current && current.filter((block) => block.id !== id));
    save({ kind: 'remove', blockId: id, area }, async () => {
      await deleteBlock(id);
      say(`Removed the ${area} focus block.`);
    }, BLOCKS_AND_WEEK);
  }

  function moveBlock(id: string, delta: -1 | 1) {
    if (!blocks) return;
    const ids = reorderedIds(blocks, today, id, delta);
    if (!ids) return;
    const moved = withPriorities(blocks, ids);
    const rank = activeBlocks(moved, today).findIndex((block) => block.id === id) + 1;
    const area = moved.find((block) => block.id === id)?.area;
    if (!area) return;
    setBlocks(moved);
    // The order is worked out again when the save runs, from the API's own blocks: a save ahead of
    // it in the queue changes which blocks the reorder has to list.
    save({ kind: 'priority', blockId: id, area }, async () => {
      const latest = reorderedIds(await client.fetchFocusBlocks(today), today, id, delta);
      if (!latest) return;
      await client.reorderFocusBlocks(latest, today);
      say(`Moved ${area} to priority ${rank}.`);
    }, BLOCKS_AND_WEEK);
  }

  function setGuide(next: FocusBudget) {
    setBudget(next);
    // The guide only changes this week's totals; the screen already holds what it saved.
    save({ kind: 'guide' }, async () => {
      await client.updateFocusSettings(next);
      say('Saved the daily focus guide.');
    }, { ...NOTHING, week: true });
  }

  /** Queues what follows an ending block: the same area renewed, or another. */
  function queueAfter(block: FocusBlock, area: FocusTarget) {
    if (creating > 0 || loadFailed) return;
    setAnswered((current) => new Set(current).add(block.id));
    createBlock(followOnBlock(block, area, owned), {
      saved: (created) => say(`Queued a focus block: ${created.area}, ${rangeLabel(created)}.`),
    });
  }

  function addSuggested({ block }: PhaseFocusSuggestion) {
    if (creating > 0 || loadFailed) return;
    createBlock(block, {
      saved: (created) => say(`Added the ${created.area} focus block, ${rangeLabel(created)}.`),
    });
  }

  /** Turns a phase's suggestion down for good. It goes at once, and comes back if that wasn't stored. */
  async function dismissSuggestion({ stretch }: PhaseFocusSuggestion) {
    const mark = (dismissed: boolean) =>
      setStretches((current) => current.map((s) => (s.id === stretch.id ? { ...s, focusSuggestionDismissed: dismissed } : s)));
    setDismissFailed(null);
    setAnnouncement(null);
    mark(true);
    try {
      const result = await client.updatePhaseStretch(stretch.id, { ifPhase: stretch.phase, focusSuggestionDismissed: true });
      if (!result.ok) {
        // Given another phase elsewhere: show what that one suggests.
        const read = await client.fetchPhaseStretches();
        if (mounted.current) setStretches(read);
        say('That phase has changed since, so nothing was turned down.');
        return;
      }
      say('This phase’s focus block won’t be suggested again.');
    } catch (error) {
      // Deleted elsewhere: there is nothing left to suggest for.
      if (error instanceof ApiClientError && error.status === 404) return;
      if (!mounted.current) return;
      mark(false);
      setDismissFailed(stretch.id);
    }
  }

  function letBlockEnd(id: string) {
    endedHere.current.add(id);
    setLetItEnd((current) => new Set(current).add(id));
    // Written once the stored answers are read, with them, so an early tap doesn't replace them.
    void storedLetItEnd.current.then((stored) => writeLetItEnd(new Set([...stored, ...endedHere.current])));
  }

  function retryReload() {
    const current = sinceNow();
    void loadBlocks(current);
    void loadWeek(current);
  }

  return {
    today,
    blocks,
    loadFailed,
    stretches,
    dismissFailed,
    budget,
    guideFailed,
    saveFailed,
    week,
    letItEnd,
    answered,
    announcement,
    poolSaved,
    /** A create is unanswered, or the blocks are out of date, so a create now could repeat a stored one. */
    createHeld: creating > 0 || loadFailed,
    dismissSaveFailed: () => setSaveFailed(null),
    retryLoad: () => void loadBlocks(sinceNow()),
    retryReload,
    /** Says `text` in the status line, as a stored change does. */
    announce: say,
    retryGuide: () => void loadGuide(sinceNow()),
    rereadDone,
    patchBlock,
    addBlock,
    saveDraft,
    removeBlock,
    moveBlock,
    setGuide,
    queueAfter,
    addSuggested,
    dismissSuggestion,
    letBlockEnd,
  };
}

export type FocusBlocks = ReturnType<typeof useFocusBlocks>;
