'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState } from 'react';
import { ApiClientError } from '@lifting-logbook/api-client';
import { daysLeft, defaultFocusPool, focusSettingsFor, keepsFocusMode, rangeLabel } from '@lifting-logbook/core';
import type {
  CreateFocusBlockRequest,
  EquipmentItem,
  FocusArea,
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
  FOCUS_AREAS,
  FOCUS_BLOCK_STALE_CODE,
  FOCUS_LIMITS,
} from '@lifting-logbook/types/values';
import { Field } from '@/components/form/Field';
import { Select } from '@/components/form/Select';
import { Stepper } from '@/components/form/Stepper';
import {
  createFocusBlock,
  deleteFocusBlock,
  fetchFocusBlocks,
  fetchFocusPlan,
  fetchFocusSettings,
  fetchPhaseStretches,
  reorderFocusBlocks,
  updateFocusBlock,
  updateFocusSettings,
  updatePhaseStretch,
} from '@/lib/client-api';
import {
  activeBlocks,
  anchoredPatch,
  autoRollSuccessor,
  currentWeek,
  endsIn,
  focusAddLengths,
  followOnBlock,
  lastWorkoutDate,
  newFocusBlock,
  nextMacrocycleStart,
  nextMonthName,
  phaseFocusSuggestions,
  prefilledFocusBlock,
  renewalPrompts,
  reorderedIds,
  shortDate,
  suggestedArea,
  upNext,
  withPriorities,
  type FocusAddLength,
  type FocusWeekWorkout,
  type OwnLift,
  type PhaseFocusSuggestion,
} from '@lifting-logbook/view-models';
import { localToday } from '@/lib/calendarDay';
import { focusTargetOptions } from '@/lib/focusDisplay';
import { logClientError } from '@/lib/log-client-error';
import FocusBlockCard, { AreaDot, focusBlockCardId } from './FocusBlockCard';
import type { WaveIncrements } from './FocusPoolRow';
import NewFocusBlockForm, { type FocusLength } from './NewFocusBlockForm';
import PhaseSuggestion from './PhaseSuggestion';
import styles from './focus.module.css';

/** Blocks the user answered "Let it end" for, kept per browser. */
const DISMISSED_KEY = 'focus-work:let-it-end';

function readDismissed(): Set<string> {
  try {
    const raw = window.localStorage.getItem(DISMISSED_KEY);
    const ids: unknown = raw ? JSON.parse(raw) : [];
    return new Set(Array.isArray(ids) ? ids.filter((id): id is string => typeof id === 'string') : []);
  } catch {
    return new Set();
  }
}

function writeDismissed(ids: ReadonlySet<string>): void {
  try {
    window.localStorage.setItem(DISMISSED_KEY, JSON.stringify([...ids]));
  } catch {
    // Storage can be unavailable (private mode); the prompt just comes back next visit.
  }
}

/**
 * The version an edit was made against: the one the page showed when the edit was made, or
 * its own earlier save's answer when that is later, since versions only go up. None when the
 * API sent none (one from before #1287), so the save isn't checked.
 */
function editVersion(shown: number | undefined, saved: number | undefined): number | undefined {
  const known = [shown, saved].filter((version): version is number => Number.isInteger(version));
  return known.length > 0 ? Math.max(...known) : undefined;
}

type WeekPlans = { status: 'loading' } | { status: 'error' } | { status: 'ready'; plans: FocusDayPlanResponse[] };

/** What a save can change, and so what to re-read once the saves are done. */
interface Reread {
  blocks: boolean;
  week: boolean;
  guide: boolean;
}
const NOTHING: Reread = { blocks: false, week: false, guide: false };
const EVERYTHING: Reread = { blocks: true, week: true, guide: true };
const BLOCKS_AND_WEEK: Reread = { blocks: true, week: true, guide: false };

/**
 * What an edit did to a block's lifts, for its announcement; null when it added or removed none.
 * A new area replaces them all, which its own control already says.
 */
function poolChange(before: FocusBlock, patch: UpdateFocusBlockRequest): string | null {
  if (!patch.pool || patch.area) return null;
  const had = before.pool.map((entry) => entry.lift);
  const has = patch.pool.map((entry) => entry.lift);
  const added = has.find((lift) => !had.includes(lift));
  if (added) return `Added ${added} to the ${before.area} pool.`;
  const removed = had.find((lift) => !has.includes(lift));
  return removed ? `Removed ${removed} from the ${before.area} pool.` : null;
}

/**
 * The lift whose settings an edit changed, for the block's saved confirmation (#2559); undefined
 * when it changed no lift's settings, or added or removed one, which `poolChange` announces.
 */
function settingsChangedLift(before: FocusBlock, patch: UpdateFocusBlockRequest): string | undefined {
  if (!patch.pool || patch.area || patch.pool.length !== before.pool.length) return undefined;
  const pool = patch.pool;
  const changed = before.pool.find((entry, i) => entry.lift === pool[i]?.lift && JSON.stringify(entry) !== JSON.stringify(pool[i]));
  return changed?.lift;
}

/** Why the last saves failed: `stale` when one was refused because its block changed after the page read it. */
type SaveFailure = 'failed' | 'stale';

interface Props {
  program: string;
  macrocycleNum: number | null;
  /** The program's lifts, by name. */
  programLifts: string[];
  /** Every workout of the current macrocycle; empty without one. */
  workouts: FocusWeekWorkout[];
  /** The current macrocycle's start date, which a block lasting for it is stored with (#2814); absent without one. */
  macrocycleStart?: string;
  unit: WeightUnit;
  waveIncrements: WaveIncrements;
  /** Days before a phase starts that it is suggested a block (#2478), from Settings → Phases; the default when absent. */
  phaseSuggestionDays?: number;
  /** The focus block named by `?block=`, opened once the blocks load (#1078). */
  requestedBlock?: string;
  /** The area named by `?area=`: a new block for it, filled in and not saved (#2276). */
  prefillArea?: FocusArea;
  /** The lifter's equipment, which new pools are picked from (#2289); undefined with no saved list. */
  owned?: readonly EquipmentItem[];
  /** The lifter's own lifts, which "+ Add lift…" offers after the catalog's (#2702); archived ones aren't. */
  customLifts?: readonly OwnLift[];
  /** The lifter's muscles for the lifts they changed, so the pool judges a lift as the workout does (#2702). */
  muscleOverrides?: readonly LiftMetadataResponse[];
}

/**
 * The focus work setup page (#1057), after the prototype's `focus-setup.jsx`.
 *
 * Every edit shows at once and saves in the background. Saves run one at a time, in the
 * order made, and once the last one finishes the page re-reads the focus blocks and this
 * week's plans, so it ends up showing what the API stored — including what the API does
 * on its own, like creating an auto-roll successor or declining one when it is removed.
 */
export default function FocusSetup({
  program,
  macrocycleNum,
  programLifts,
  workouts,
  macrocycleStart,
  unit,
  waveIncrements,
  phaseSuggestionDays,
  requestedBlock,
  prefillArea,
  owned,
  customLifts,
  muscleOverrides,
}: Props) {
  const [today, setToday] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<StoredFocusBlock[] | null>(null);
  const [loadFailed, setLoadFailed] = useState(false);
  /** The lifter's phases, for the blocks they suggest (#2478). Empty until read, and when they can't be. */
  const [stretches, setStretches] = useState<PhaseStretchResponse[]>([]);
  /** The phase whose dismissal was not stored, by stretch id. */
  const [dismissFailed, setDismissFailed] = useState<string | null>(null);
  const [budget, setBudget] = useState<FocusBudget | null>(null);
  const [guideFailed, setGuideFailed] = useState(false);
  const [saveFailed, setSaveFailed] = useState<SaveFailure | null>(null);
  const [week, setWeek] = useState<WeekPlans>({ status: 'loading' });
  const [openId, setOpenId] = useState<string | null>(null);
  const [newArea, setNewArea] = useState<FocusTarget | null>(null);
  /** The length "+ Add focus block" makes a block run for (#2814). */
  const [newLength, setNewLength] = useState<FocusAddLength['key']>('month');
  const [dismissed, setDismissed] = useState<Set<string>>(() => new Set());
  /** Creates still in flight: the buttons that create are held until they land. */
  const [creating, setCreating] = useState(0);
  /**
   * A create is unanswered, or the blocks are out of date, so a create now could repeat a stored one.
   * Its buttons are `aria-disabled`, not `disabled`, which would drop keyboard focus from the one
   * just pressed to the top of the page (#2518).
   */
  const createHeld = creating > 0 || loadFailed;
  /** Renewal prompts already answered, hidden until the re-read shows what was queued. */
  const [answered, setAnswered] = useState<ReadonlySet<string>>(() => new Set());

  const queue = useRef<Promise<void>>(Promise.resolve());
  const pending = useRef(0);
  /** Bumped by every save, so a re-read that started before it never overwrites its edit. */
  const generation = useRef(0);
  const weekRequest = useRef(0);
  /** What the saves since the last re-read can have changed. */
  const stale = useRef<Reread>({ ...NOTHING });
  const failedSinceReread = useRef(false);
  const staleSinceReread = useRef(false);
  /**
   * Each block's version from this page's own checked saves' answers. An edit sends the
   * version it was made against (`editVersion`), so the API refuses one made to a block that
   * changed since, such as a training max carried into it (ADR-039, Amendment 7). An
   * unchecked save's answer isn't kept: its version covers writes the page never showed.
   */
  const savedVersions = useRef(new Map<string, number>());
  /** Follow-on blocks this page created, which are never mistaken for auto-roll successors. */
  const queuedHere = useRef(new Set<string>());
  /** The `?block=` focus block, until the first load of the blocks has opened it. */
  const arrival = useRef(requestedBlock);
  /** The new block a physique finding asked for, until it is saved or cancelled (#2276). */
  const [draftArea, setDraftArea] = useState<FocusTarget | null>(prefillArea ?? null);
  const [draftSaved, setDraftSaved] = useState<string | null>(null);
  const [draftFailed, setDraftFailed] = useState(false);
  const draftSavedRef = useRef<HTMLDivElement>(null);
  /** What the last add, queue, move, removal, new start date or change of lifts did, for a screen reader; the page itself shows it (#2337). */
  const [announcement, setAnnouncement] = useState<string | null>(null);
  /** A stored change to a pool lift's settings, shown and announced in its block (#2559). */
  const [poolSaved, setPoolSaved] = useState<{ blockId: string; text: string } | null>(null);
  const activeHeading = useRef<HTMLHeadingElement>(null);
  const queuedHeading = useRef<HTMLHeadingElement>(null);
  const draftBox = useRef<HTMLDivElement>(null);
  /** A block whose new start date moved it to the other list, until its card there has been shown. */
  const movedList = useRef<string | null>(null);
  /** The draft's last save failed and the blocks are being re-read, to see whether it was stored. */
  const [draftChecking, setDraftChecking] = useState(false);
  // The saved block opens expanded below, which on a phone pushes the confirmation off screen;
  // bring it back into view (#2276 usability re-run).
  useEffect(() => {
    if (draftSaved) draftSavedRef.current?.scrollIntoView?.({ block: 'nearest' });
  }, [draftSaved]);
  /** The block + Add focus block just stored, until its open card has been shown. */
  const [added, setAdded] = useState<string | null>(null);
  // The new block opens above + Add focus block, taller than a phone's screen, and pushes the button
  // and its focus out of view. Its header comes into view with focus instead, as a `?block=` link's
  // does, so its first settings and the line saying they save are on screen (#2629 usability test),
  // and Shift+Tab goes straight back to the prompts above (#2526).
  useEffect(() => {
    const card = added && document.getElementById(focusBlockCardId(added));
    if (!card) return;
    setAdded(null);
    card.scrollIntoView?.({ block: 'start' });
    card.querySelector<HTMLElement>('[aria-controls]')?.focus({ preventScroll: true });
  }, [added, blocks]);

  const weekWorkouts = today ? currentWeek(workouts, today) : [];
  const weekKey = weekWorkouts.map((workout) => workout.workoutNum).join(',');
  const weekNums = useCallback(() => (weekKey ? weekKey.split(',').map(Number) : []), [weekKey]);

  /** Reads this week's plans. Only the latest request's answer is shown. */
  const loadWeek = useCallback(
    async (day: string, current: () => boolean = () => true) => {
      const request = ++weekRequest.current;
      const nums = weekNums();
      const applies = () => request === weekRequest.current && current();
      if (nums.length === 0) {
        setWeek({ status: 'ready', plans: [] });
        return true;
      }
      try {
        const plans = await Promise.all(nums.map((num) => fetchFocusPlan(program, num, day)));
        if (applies()) setWeek({ status: 'ready', plans });
        return true;
      } catch (error) {
        logClientError('fetchFocusPlan', error, { program, workoutNums: nums });
        if (applies()) setWeek({ status: 'error' });
        return false;
      }
    },
    [program, weekNums],
  );

  /** Reads the focus blocks; true when they loaded. Applied only while `current()` holds. */
  const loadBlocks = useCallback(async (day: string, current: () => boolean = () => true) => {
    try {
      const loaded = await fetchFocusBlocks(day);
      if (current()) {
        setBlocks(loaded);
        setLoadFailed(false);
      }
      return true;
    } catch (error) {
      logClientError('fetchFocusBlocks', error);
      if (current()) setLoadFailed(true);
      return false;
    }
  }, []);

  /** Reads the daily focus guide. A failure here only affects the guide's own card. */
  const loadGuide = useCallback(async (current: () => boolean = () => true) => {
    try {
      const settings = await fetchFocusSettings();
      if (current()) {
        setBudget(settings);
        setGuideFailed(false);
      }
      return true;
    } catch (error) {
      logClientError('fetchFocusSettings', error);
      if (current()) setGuideFailed(true);
      return false;
    }
  }, []);

  // The calendar day is the browser's, so it is read after mount, never on the server.
  useEffect(() => {
    setToday(localToday());
    setDismissed(readDismissed());
  }, []);

  useEffect(() => {
    if (!today) return;
    void loadBlocks(today);
    void loadGuide();
    // The suggestions are an extra, so a failed read leaves them out and the page works as before.
    // fallback-covered-by: apps/web/app/(authed)/programs/focus/FocusSetup.test.tsx
    fetchPhaseStretches().then(setStretches, (error: unknown) => logClientError('fetchPhaseStretches', error));
  }, [today, loadBlocks, loadGuide]);

  useEffect(() => {
    if (today) void loadWeek(today);
  }, [today, loadWeek]);

  // Opens the focus block a link named (the calendar's "Edit in Programs", a physique finding), once.
  // An active block's card opens; a queued block's card under Up next is brought into view, closed
  // (#2276). An unknown or ended id leaves the page as it is.
  useEffect(() => {
    const id = arrival.current;
    if (!id || !blocks || !today) return;
    arrival.current = undefined;
    if (!activeBlocks(blocks, today).some((block) => block.id === id)) {
      const card = upNext(blocks, today).some(({ block }) => block.id === id) ? document.getElementById(focusBlockCardId(id)) : null;
      card?.scrollIntoView({ block: 'start' });
      card?.querySelector<HTMLElement>('[aria-controls]')?.focus({ preventScroll: true });
      return;
    }
    setOpenId(id);
    const card = document.getElementById(focusBlockCardId(id));
    card?.scrollIntoView({ block: 'start' });
    // Focus moves with it, as a fragment link's would, so the next Tab starts at the card.
    card?.querySelector<HTMLElement>('[aria-controls]')?.focus({ preventScroll: true });
  }, [blocks, today]);

  // A start date that moves a block to the other list takes its card away, so its card there comes
  // into view, and focus to its toggle unless the lifter has gone on to something else (#2337, #2705).
  useEffect(() => {
    const card = movedList.current && document.getElementById(focusBlockCardId(movedList.current));
    if (!card) return;
    movedList.current = null;
    // The header, not the card: an open card is taller than a phone's screen, and bringing all of
    // it "nearest" lands on its bottom, away from the name and list it moved to (#2705).
    const toggle = card.querySelector<HTMLElement>('[aria-controls]');
    toggle?.scrollIntoView?.({ block: 'nearest' });
    if (document.activeElement === document.body) toggle?.focus({ preventScroll: true });
  }, [blocks]);

  /**
   * Runs a save after every earlier one. Once none are left, re-reads what the saves can
   * have changed (everything, after a failure), unless another save arrived meanwhile:
   * that one re-reads when it finishes, and an older answer would undo its edit.
   */
  function save(operation: string, task: (day: string) => Promise<void>, rereads: Reread, context?: Record<string, unknown>) {
    if (!today) return;
    const day = today;
    // Cleared first, so doing the same thing twice is announced twice.
    setAnnouncement(null);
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
        await task(day);
      } catch (error) {
        logClientError(operation, error, context);
        // An earlier save's confirmation would sit beside the alert that this one failed (#2559).
        setPoolSaved(null);
        failedSinceReread.current = true;
        if (error instanceof ApiClientError && error.code === FOCUS_BLOCK_STALE_CODE) staleSinceReread.current = true;
        stale.current = { ...EVERYTHING };
      }
      pending.current -= 1;
      if (pending.current > 0) return;

      const needs = stale.current;
      stale.current = { ...NOTHING };
      const startedAt = generation.current;
      const current = () => generation.current === startedAt;
      const [blocksRead] = await Promise.all([
        needs.blocks ? loadBlocks(day, current) : true,
        needs.week ? loadWeek(day, current) : true,
        needs.guide ? loadGuide(current) : true,
      ]);
      if (!current()) {
        // Discarded for a newer save: hand what this re-read was for to that save's.
        stale.current = {
          blocks: stale.current.blocks || needs.blocks,
          week: stale.current.week || needs.week,
          guide: stale.current.guide || needs.guide,
        };
        return;
      }
      setAnswered(new Set());
      // Claimed only once the blocks on screen really are what the API stored. A failed
      // blocks re-read shows its own alert; a failed week or guide re-read shows in its
      // own section.
      if (failedSinceReread.current && blocksRead) setSaveFailed(staleSinceReread.current ? 'stale' : 'failed');
      failedSinceReread.current = false;
      staleSinceReread.current = false;
    });
  }

  /** Announces a stored change. The draft's own message is about an earlier one, so it goes. */
  function announce(text: string) {
    setDraftSaved(null);
    setAnnouncement(text);
  }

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
    if (!blocks || !before || !today) return;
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
    if (leaves) movedList.current = id;
    // A date edit needs no save of its own for the block that follows: the API moves the
    // queued follow-on to start the day after the block's new range, and the re-read after the
    // save shows it (ADR-039, Amendment 6).
    // The API gives an active auto-roll block its successor on the next read, so a new
    // next area goes to that successor too, and going back to prompt removes it.
    // A block this page queued itself (a renewal, or a queued area) is never treated as one.
    const found = autoRollSuccessor(blocks, before, today);
    const successor = found && !queuedHere.current.has(found.id) ? found : undefined;
    const dropSuccessor = successor && full.onEnd === 'prompt' ? successor : undefined;
    const retarget =
      successor && !dropSuccessor && full.nextArea && full.nextArea !== successor.area ?
        {
          id: successor.id,
          patch: {
            area: full.nextArea,
            // Back to the block's own target, it copies the block's lifts and how they run, as
            // the API's rollover does (#2580). Between two areas the successor keeps its own
            // selection and progression.
            ...(full.nextArea === after.area ? { pool: after.pool, selection: after.selection, progression: after.progression }
            : keepsFocusMode(successor.area, full.nextArea) ?
              { pool: defaultFocusPool(full.nextArea, owned) }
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
    save(
      'updateFocusBlock',
      async (day) => {
        // The version shown is taken with the edit; this page's own saves ahead of it are
        // read when the save runs.
        const version = editVersion(before.version, savedVersions.current.get(id));
        const saved = await updateFocusBlock(id, version === undefined ? full : { ...full, version }, day);
        if (version !== undefined && Number.isInteger(saved.version)) savedVersions.current.set(id, saved.version);
        // The successor follows only a saved edit: one refused leaves the block's next area
        // as it was. The retarget replaces the successor's area and lifts whatever they hold,
        // so it sends no version.
        if (retarget) await updateFocusBlock(retarget.id, retarget.patch, day);
        if (dropSuccessor) await deleteFocusBlock(dropSuccessor.id);
        if (patch.start) {
          announce(`Saved. ${after.area} now starts ${shortDate(after.start)}${leaves ? `, and is listed under ${listedAfter}` : ''}.`);
        }
        if (lifts) announce(lifts);
        if (settingsOf) setPoolSaved({ blockId: id, text: `Saved ${settingsOf}’s settings.` });
      },
      BLOCKS_AND_WEEK,
      { blockId: id, fields: Object.keys(full), ...(successor && { successorId: successor.id }) },
    );
  }

  /** `outcome` hears whether the create was stored, once the API has answered. */
  function createBlock(
    request: CreateFocusBlockRequest,
    open: boolean,
    outcome: { saved: (created: StoredFocusBlock) => void; failed?: () => void },
  ) {
    setCreating((count) => count + 1);
    save(
      'createFocusBlock',
      async (day) => {
        try {
          const created = await createFocusBlock(request, day);
          if (request.series) queuedHere.current.add(created.id);
          // A repeat of a create that was stored without an answer returns the block already listed (#2404).
          setBlocks((current) => [...(current ?? []).filter((block) => block.id !== created.id), created]);
          if (open) setOpenId(created.id);
          outcome.saved(created);
          setCreating((count) => count - 1);
        } catch (error) {
          outcome.failed?.();
          // Counted until the re-read shows whether it was stored all the same, so the lifter
          // doesn't ask again for a block that is there (#2385 review 40). Asking again for the
          // same block is safe either way: it carries the same key (#2404).
          void rereadDone().then(() => setCreating((count) => count - 1));
          throw error;
        }
      },
      BLOCKS_AND_WEEK,
      { area: request.area },
    );
  }

  /** Leaves the draft, and drops `?area=` so a reload doesn't fill it in again. */
  function closeDraft() {
    // Focus may have moved on while the save ran; only take it from what is going. The saved message
    // brings itself into view, so this doesn't scroll.
    if (draftBox.current?.contains(document.activeElement)) activeHeading.current?.focus({ preventScroll: true });
    setDraftArea(null);
    window.history.replaceState(null, '', '/programs/focus');
  }

  /**
   * Says it saved, and leaves the draft, only once the API has stored the block; a failed save
   * keeps the draft and its choices open with the error, so the lifter can try again. The error
   * waits for the blocks to be re-read, since a lost answer can follow a stored block (#2385
   * review 38).
   */
  function saveDraft(area: FocusTarget, start: string, length: FocusLength) {
    if (!today) return;
    setDraftSaved(null);
    setDraftFailed(false);
    const prefilled = prefilledFocusBlock(area, start, today, owned);
    // The macrocycle's length is offered only with its start known (#2814); a block lasting for it
    // follows it, as the next-macrocycle form's does (#2672).
    const request: CreateFocusBlockRequest =
      length.period === 'macrocycle'
        ? { ...prefilled, period: 'macrocycle', macrocycleStart, end: length.end }
        : { ...prefilled, period: length.period };
    createBlock(request, start <= today, {
      saved: () => {
        setDraftSaved(`Saved the ${area} focus block, starting ${shortDate(start)}.`);
        closeDraft();
      },
      failed: () => {
        setDraftChecking(true);
        void rereadDone().then(() => {
          setDraftChecking(false);
          setDraftFailed(true);
        });
      },
    });
  }

  function removeBlock({ id, area }: FocusBlock) {
    if (!blocks || !today) return;
    // Focus was on the block's own button, which goes with it: move it to the list's heading.
    const rows = upNext(blocks, today);
    const staysQueued = rows.length > 1 && rows.some(({ block }) => block.id === id);
    (staysQueued ? queuedHeading : activeHeading).current?.focus();
    setBlocks((current) => current && current.filter((block) => block.id !== id));
    save(
      'deleteFocusBlock',
      async () => {
        await deleteFocusBlock(id);
        announce(`Removed the ${area} focus block.`);
      },
      BLOCKS_AND_WEEK,
      { blockId: id },
    );
  }

  function moveBlock(id: string, delta: -1 | 1) {
    if (!blocks || !today) return;
    const ids = reorderedIds(blocks, today, id, delta);
    if (!ids) return;
    const moved = withPriorities(blocks, ids);
    const rank = activeBlocks(moved, today).findIndex((block) => block.id === id) + 1;
    const area = moved.find((block) => block.id === id)?.area;
    setBlocks(moved);
    // The order is worked out again when the save runs, from the API's own blocks: a save
    // ahead of it in the queue (a create, or an auto-roll the API adds on read) changes
    // which blocks the reorder has to list.
    save(
      'reorderFocusBlocks',
      async (day) => {
        const latest = reorderedIds(await fetchFocusBlocks(day), day, id, delta);
        if (!latest) return;
        await reorderFocusBlocks(latest, day);
        if (area) announce(`Moved ${area} to priority ${rank}.`);
      },
      BLOCKS_AND_WEEK,
      { blockId: id },
    );
  }

  function setGuide(next: FocusBudget) {
    setBudget(next);
    // The guide only changes this week's totals; the page already holds what it saved.
    save('updateFocusSettings', () => updateFocusSettings(next).then(() => undefined), { ...NOTHING, week: true });
  }

  function answer(block: FocusBlock, area: FocusTarget) {
    if (createHeld) return;
    // The prompt goes with its buttons: move focus to the heading below it.
    activeHeading.current?.focus();
    setAnswered((current) => new Set(current).add(block.id));
    createBlock(followOnBlock(block, area, owned), false, {
      saved: (created) => announce(`Queued a focus block: ${created.area}, ${rangeLabel(created)}.`),
    });
  }

  function addSuggested({ block }: PhaseFocusSuggestion) {
    if (!today || createHeld) return;
    // Focus was on the card's own button, which goes with it. Moved now, not when the answer
    // comes, since the lifter may be somewhere else by then.
    activeHeading.current?.focus();
    createBlock(block, block.start <= today, {
      saved: (created) => announce(`Added the ${created.area} focus block, ${rangeLabel(created)}.`),
    });
  }

  /** Turns a phase's suggestion down for good. It goes at once, and comes back if that wasn't stored. */
  async function dismissSuggestion({ stretch }: PhaseFocusSuggestion) {
    const mark = (dismissed: boolean) =>
      setStretches((current) =>
        current.map((s) => (s.id === stretch.id ? { ...s, focusSuggestionDismissed: dismissed } : s)),
      );
    setDismissFailed(null);
    setAnnouncement(null);
    mark(true);
    activeHeading.current?.focus();
    try {
      const result = await updatePhaseStretch(stretch.id, {
        ifPhase: stretch.phase,
        focusSuggestionDismissed: true,
      });
      if (!result.ok) {
        // Given another phase elsewhere, such as another tab: show what that one suggests.
        setStretches(await fetchPhaseStretches());
        announce('That phase has changed since, so nothing was turned down.');
        return;
      }
      announce('This phase’s focus block won’t be suggested again.');
    } catch (error) {
      logClientError('updatePhaseStretch', error, { stretchId: stretch.id });
      // Deleted elsewhere, such as another tab: there is nothing left to suggest for.
      if (error instanceof ApiClientError && error.status === 404) return;
      mark(false);
      setDismissFailed(stretch.id);
    }
  }

  function letItEnd(id: string) {
    activeHeading.current?.focus();
    const next = new Set(dismissed).add(id);
    setDismissed(next);
    writeDismissed(next);
  }

  /** A retry's answer applies only if no save was queued while it was in flight. */
  function sinceNow(): () => boolean {
    const startedAt = generation.current;
    return () => generation.current === startedAt;
  }

  function retryReload() {
    if (!today) return;
    const current = sinceNow();
    void loadBlocks(today, current);
    void loadWeek(today, current);
  }

  const crumb = (
    <ol className={styles.crumb}>
      <li>
        <Link href="/programs">Programs</Link>
      </li>
      <li>{macrocycleNum ? <Link href={`/macrocycle/${macrocycleNum}/program`}>{program}</Link> : program}</li>
    </ol>
  );

  const header = (
    <>
      <nav aria-label="Breadcrumb">{crumb}</nav>
      <h1 className={styles.title}>Focus work</h1>
      <p className={styles.sub}>
        Extra work added to every workout for a month, a quarter or a whole macrocycle, on a calendar separate from the program.
      </p>
    </>
  );

  if (!today || (!blocks && !loadFailed)) {
    return (
      <main className={styles.container}>
        {header}
        <p className={styles.muted}>Loading focus blocks…</p>
      </main>
    );
  }

  if (!blocks) {
    return (
      <main className={styles.container}>
        {header}
        <p className={styles.alert} role="alert">
          Couldn’t load your focus blocks.{' '}
          <button type="button" className={styles.linkBtn} onClick={() => void loadBlocks(today, sinceNow())}>
            Try again
          </button>
        </p>
      </main>
    );
  }

  const active = activeBlocks(blocks, today);
  const queued = upNext(blocks, today);
  const prompts = renewalPrompts(blocks, today, dismissed).filter((block) => !answered.has(block.id));
  const suggestions = phaseFocusSuggestions(stretches, blocks, today, phaseSuggestionDays);
  const addArea = newArea ?? suggestedArea(blocks, today);
  const nextStart = nextMacrocycleStart(workouts, today);
  const lastWorkout = lastWorkoutDate(workouts);
  const lengths = focusAddLengths(today, macrocycleStart && lastWorkout ? { start: macrocycleStart, lastWorkout } : null);
  // The macrocycle's length goes away once its last workout has passed; the default stands in.
  const addLength = lengths.find((length) => length.key === newLength) ?? lengths[0];
  const macrocycleEnd = lengths.find((length) => length.key === 'macrocycle')?.dates.end ?? null;

  const plans = week.status === 'ready' ? week.plans : null;
  /** This week's planned lifts that overlap a block's work, from the API's own overlap check. */
  const detectedFor = (id: string): string[] | null =>
    plans &&
    [
      ...new Set(
        plans.flatMap((plan) =>
          plan.groups.filter((group) => group.block.id === id).flatMap((group) => group.overlap?.lifts ?? []),
        ),
      ),
    ];

  return (
    <main className={styles.container}>
      {header}

      {loadFailed ?
        <p className={styles.alert} role="alert">
          Couldn’t reload your focus blocks, so changes shown here may not have saved.{' '}
          <button type="button" className={styles.linkBtn} onClick={retryReload}>
            Try again
          </button>
        </p>
      : saveFailed && (
          <p className={styles.alert} role="alert">
            {saveFailed === 'stale' ?
              'A focus block changed after this page loaded it, so your change to it didn’t save. The page now shows the block as saved, so you can make the change again.'
            : 'A change didn’t save, so the page now shows what was saved.'}{' '}
            <button type="button" className={styles.linkBtn} onClick={() => setSaveFailed(null)}>
              Dismiss
            </button>
          </p>
        )
      }

      {draftArea && (
        <div ref={draftBox}>
          <NewFocusBlockForm
            area={draftArea}
            today={today}
            owned={owned}
            starts={[
              { label: 'Today', date: today },
              ...(nextStart ? [{ label: 'Next macrocycle', date: nextStart }] : []),
            ]}
            startsNote={
              nextStart
                ? undefined
                : 'There’s no next-macrocycle start to offer: no workouts are scheduled after today.'
            }
            // The same choice of length as + Add focus block's, a month to begin with, its macrocycle
            // option worded as the add row's (#2814).
            lengths={{ macrocycleEnd, initial: 'monthly', macrocycleLabel: 'To the end of this macrocycle,' }}
            intro="Filled in from your Physique page and not saved yet. Check it, then press Save focus block."
            disabled={createHeld}
            checking={draftChecking}
            failure={
              draftFailed
                ? (triedStart) =>
                    loadFailed
                      ? `Couldn’t confirm the ${draftArea} focus block was saved, and your focus blocks couldn’t be reloaded. Press Try again at the top of the page first, to see whether it was.`
                      : `Couldn’t confirm the ${draftArea} focus block was saved. If it isn’t listed under ${triedStart <= today ? 'Active focus blocks' : 'Up next'} below, press Save focus block again.`
                : null
            }
            onArea={(next) => {
              // The error names the draft's area, so a new area clears it (#2385 re-review 21).
              setDraftArea(next);
              setDraftFailed(false);
            }}
            onSave={saveDraft}
            onCancel={closeDraft}
          />
        </div>
      )}
      <div role="status" ref={draftSavedRef} className={styles.savedStatus}>
        {draftSaved && <p className={styles.muted}>{draftSaved}</p>}
        {announcement && <p className={styles.srOnly}>{announcement}</p>}
      </div>

      {prompts.map((block) => (
        <RenewPrompt
          key={block.id}
          block={block}
          today={today}
          held={createHeld}
          onQueue={(area) => answer(block, area)}
          onLetItEnd={() => letItEnd(block.id)}
        />
      ))}

      {suggestions.some(({ stretch }) => stretch.id === dismissFailed) && (
        <p className={styles.alert} role="alert">
          Couldn’t save that, so the suggestion is still here. Try again.
        </p>
      )}
      {suggestions.map((suggestion) => (
        <PhaseSuggestion
          key={suggestion.stretch.id}
          suggestion={suggestion}
          today={today}
          held={createHeld}
          onAdd={() => addSuggested(suggestion)}
          onDismiss={() => void dismissSuggestion(suggestion)}
        />
      ))}

      <h2 ref={activeHeading} tabIndex={-1} className={styles.sectionTitle}>
        Active focus blocks · by priority
      </h2>
      {active.length === 0 ?
        <p className={styles.muted}>No focus blocks are running. Add one below.</p>
      : <ul className={styles.blockList}>
          {active.map((block, index) => (
            <FocusBlockCard
              key={block.id}
              block={block}
              today={today}
              open={openId === block.id}
              rank={index + 1}
              first={index === 0}
              last={index === active.length - 1}
              sameArea={active.filter((other) => other.area === block.area).length}
              detected={detectedFor(block.id)}
              programLifts={programLifts}
              unit={unit}
              waveIncrements={waveIncrements}
              owned={owned}
              customLifts={customLifts}
              muscleOverrides={muscleOverrides}
              poolSaved={poolSaved?.blockId === block.id ? poolSaved.text : null}
              onToggle={() => setOpenId(openId === block.id ? null : block.id)}
              onMove={(delta) => moveBlock(block.id, delta)}
              onPatch={(patch) => patchBlock(block.id, patch)}
              onRemove={() => removeBlock(block)}
            />
          ))}
        </ul>
      }
      <div className={`${styles.row} ${styles.addRow}`}>
        <Select<FocusTarget>
          label="Area or quality for a new focus block"
          value={addArea}
          options={focusTargetOptions()}
          onChange={setNewArea}
        />
        {/* How long the new block runs, each option naming its end (#2814). */}
        <Select<FocusAddLength['key']>
          label="Length of a new focus block"
          value={addLength.key}
          options={lengths.map((length) => [length.key, length.label] as const)}
          onChange={setNewLength}
        />
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary} focus-ring`}
          aria-disabled={createHeld || undefined}
          onClick={() => {
            if (createHeld) return;
            createBlock(newFocusBlock(addArea, today, owned, addLength), true, {
              saved: (created) => {
                setAdded(created.id);
                // The picker goes back to the first area without a block, so the next add isn't a repeat.
                setNewArea(null);
                // The length goes back to a month too, so the next add doesn't keep a length unnoticed (#2814 usability).
                setNewLength('month');
                announce(
                  `Added the ${created.area} focus block.` +
                    (active.some((block) => block.area === created.area) ? ` ${created.area} now has more than one running.` : '') +
                    // A short or empty pool is explained where it appears (#2289).
                    (owned === undefined ? '' : ' Its lifts were picked from the ones your equipment allows.'),
                );
              },
            });
          }}
        >
          + Add focus block
        </button>
      </div>

      {queued.length > 0 && (
        <>
          <h2 ref={queuedHeading} tabIndex={-1} className={styles.sectionTitle}>
            Up next
          </h2>
          {/* Each opens to the same settings as a running block, its start date included (#2705). */}
          <ul className={styles.blockList}>
            {queued.map(({ block, rolledFrom }) => (
              <FocusBlockCard
                key={block.id}
                block={block}
                today={today}
                open={openId === block.id}
                queued={rolledFrom ? `auto-roll from ${rolledFrom.area}` : 'queued'}
                rank={0}
                first
                last
                sameArea={1}
                // This week's plans hold only running blocks, so they can't say what this one overlaps.
                detected={null}
                programLifts={programLifts}
                unit={unit}
                waveIncrements={waveIncrements}
                owned={owned}
                customLifts={customLifts}
                muscleOverrides={muscleOverrides}
                poolSaved={poolSaved?.blockId === block.id ? poolSaved.text : null}
                onToggle={() => setOpenId(openId === block.id ? null : block.id)}
                onMove={() => {}}
                onPatch={(patch) => patchBlock(block.id, patch)}
                onRemove={() => removeBlock(block)}
              />
            ))}
          </ul>
        </>
      )}

      <h2 className={styles.sectionTitle}>Daily focus guide</h2>
      {budget && guideFailed && (
        <p className={styles.alert} role="alert">
          Couldn’t reload your daily focus guide, so it may not show what was saved.{' '}
          <button type="button" className={styles.linkBtn} onClick={() => void loadGuide(sinceNow())}>
            Try again
          </button>
        </p>
      )}
      {budget ?
        <div className={styles.card}>
          <Field label="Extra sets per day" hint="Advisory. Going over suggests a trim; nothing is blocked.">
            <Stepper
              name="Extra sets per day"
              value={budget.sets}
              min={1}
              max={FOCUS_LIMITS.MAX_GUIDE_SETS}
              onChange={(sets) => setGuide({ ...budget, sets })}
            />
          </Field>
          <Field label="Focus time per day">
            <Stepper
              name="Focus time per day"
              value={budget.minutes}
              step={5}
              min={5}
              max={FOCUS_LIMITS.MAX_GUIDE_MINUTES}
              format={(minutes) => `${minutes} min`}
              onChange={(minutes) => setGuide({ ...budget, minutes })}
            />
          </Field>
        </div>
      : guideFailed ?
        <p className={styles.alert} role="alert">
          Couldn’t load your daily focus guide.{' '}
          <button type="button" className={styles.linkBtn} onClick={() => void loadGuide(sinceNow())}>
            Try again
          </button>
        </p>
      : <p className={styles.muted}>Loading…</p>}

      <h2 className={styles.sectionTitle}>This week</h2>
      <ThisWeek workouts={weekWorkouts} week={week} />
    </main>
  );
}

function RenewPrompt({
  block,
  today,
  held,
  onQueue,
  onLetItEnd,
}: {
  block: FocusBlock;
  today: string;
  /** While another create is unanswered or the blocks are out of date, so one click can't queue two blocks. */
  held: boolean;
  onQueue: (area: FocusTarget) => void;
  onLetItEnd: () => void;
}) {
  const [pick, setPick] = useState<FocusTarget>(
    block.nextArea && block.nextArea !== block.area ?
      block.nextArea
    : (FOCUS_AREAS.find((area) => area !== block.area) ?? block.area),
  );
  return (
    <section className={styles.prompt} aria-label={`${block.area} focus block ending`}>
      <p className={styles.promptTitle}>
        <AreaDot area={block.area} />
        {block.area} ({rangeLabel(block)}) ends {endsIn(daysLeft(block, today))}
      </p>
      <p className={styles.promptBody}>Choose what follows. A summary of volume and PRs appears when it ends.</p>
      <div className={styles.row}>
        <button
          type="button"
          className={`${styles.btn} ${styles.btnPrimary} focus-ring`}
          aria-disabled={held || undefined}
          onClick={() => onQueue(block.area)}
        >
          Renew for {block.period === 'quarterly' ? 'next quarter' : nextMonthName(block)}
        </button>
        <Select<FocusTarget>
          label={`Area or quality to follow ${block.area}`}
          value={pick}
          options={focusTargetOptions(block.area)}
          onChange={setPick}
        />
        <button type="button" className={`${styles.btn} focus-ring`} aria-disabled={held || undefined} onClick={() => onQueue(pick)}>
          Queue
        </button>
        <button type="button" className={`${styles.btn} ${styles.btnGhost} focus-ring`} onClick={onLetItEnd}>
          Let it end
        </button>
      </div>
    </section>
  );
}

function ThisWeek({ workouts, week }: { workouts: FocusWeekWorkout[]; week: WeekPlans }) {
  if (workouts.length === 0) {
    return <p className={styles.muted}>Start a program to see focus work by workout.</p>;
  }
  if (week.status === 'loading') return <p className={styles.muted}>Loading this week…</p>;
  if (week.status === 'error') {
    return (
      <p className={styles.alert} role="alert">
        Couldn’t load this week’s focus work.
      </p>
    );
  }
  const overCount = week.plans.filter((plan) => plan.over).length;
  return (
    <div className={styles.card}>
      <p className={styles.weekHead}>
        {overCount > 0 ?
          `${overCount} of ${week.plans.length} workouts over the guide`
        : 'Every workout fits the guide'}
      </p>
      {week.plans.map((plan) => {
        const workout = workouts.find((w) => w.workoutNum === plan.workoutNum);
        const lifts = plan.groups.flatMap((group) => group.items.map((item) => item.lift));
        return (
          <div key={plan.workoutNum} className={styles.weekRow}>
            <span>{workout ? shortDate(workout.date) : `Workout ${plan.workoutNum}`}</span>
            <span className={styles.weekLifts}>{lifts.length > 0 ? lifts.join(', ') : '—'}</span>
            <span className={`${styles.weekNum} ${plan.over ? styles.warnText : ''}`}>
              {plan.sets} sets · {Math.round(plan.seconds / 60)} min
            </span>
          </div>
        );
      })}
    </div>
  );
}
