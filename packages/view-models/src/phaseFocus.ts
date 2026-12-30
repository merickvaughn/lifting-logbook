// The focus block a training phase suggests (#2478, proposal
// docs/proposals/2026-12-13-strength-quality-focus.md, section 4). The lifter confirms every block:
// nothing here creates one.

import { blockRange, blockStatus, parseIsoDate, rangeLabel, toIsoDate } from '@lifting-logbook/core';
import type {
  CreateFocusBlockRequest,
  FocusBlock,
  PhaseStretchResponse,
  StrengthQuality,
  TrainingPhase,
} from '@lifting-logbook/types';
import { DEFAULT_PHASE_SUGGESTION_DAYS } from '@lifting-logbook/types/values';
import { prefilledFocusBlock } from './focusSetup';

/**
 * The Focus page suggests a block for a phase that starts within this many days, unless the lifter
 * chose another look-ahead in Settings → Phases.
 */
export const PHASE_SUGGESTION_DAYS = DEFAULT_PHASE_SUGGESTION_DAYS;

/**
 * How long Settings → Phases waits for the focus blocks after saving or deleting a phase, on web and
 * mobile. They only add an offer or a note, so a slow read is given up, and the Focus page still
 * makes the offer.
 */
export const PHASE_BLOCKS_TIMEOUT_MS = 3_000;

/** A phase with at least this many days left to train gets a quarter's block, not a month's. */
const QUARTER_FROM_DAYS = 70;

const MS_PER_DAY = 86_400_000;

/** The strength quality each training phase works on; null for a phase that suggests none. */
const QUALITY_OF_PHASE: Readonly<Record<TrainingPhase, StrengthQuality | null>> = {
  hypertrophy: null,
  strength: 'Maximal strength',
  power: 'Power',
  peaking: 'Maximal strength',
  maintenance: null,
};

/** The strength quality `phase` works on, or null when it suggests no focus block. */
export function phaseQuality(phase: PhaseStretchResponse): StrengthQuality | null {
  // A phase this build doesn't know (an API newer than the web app) suggests nothing.
  return phase.setting === 'training' ? (QUALITY_OF_PHASE[phase.phase] ?? null) : null;
}

/** Whether `block` works on the phase's quality and runs on any of its days. */
function fitsPhase(block: FocusBlock, phase: PhaseStretchResponse): boolean {
  if (block.area !== phaseQuality(phase)) return false;
  const { start, end } = blockRange(block);
  return end >= phase.startDate && (phase.endDate === null || start <= phase.endDate);
}

/**
 * The blocks that went with `before`, a phase since changed, ended or deleted, and go with none of
 * the phases in `after`, the list as it is now. They stay planned, since only the lifter removes a
 * block, so the page says so.
 */
export function leftoverFocusBlocks<B extends FocusBlock>(
  before: PhaseStretchResponse,
  after: readonly PhaseStretchResponse[],
  blocks: readonly B[],
  today: string,
): B[] {
  return blocks.filter(
    (block) =>
      blockStatus(block, today) !== 'ended' &&
      fitsPhase(block, before) &&
      !after.some((phase) => fitsPhase(block, phase)),
  );
}

/** A phase's suggestion: the stretch it is for, and the block it would add. */
export interface PhaseFocusSuggestion {
  stretch: PhaseStretchResponse;
  block: CreateFocusBlockRequest;
}

/** The block runs a month or a quarter, whichever suits the days from `start` to the phase's end. */
function blockFrom(
  quality: StrengthQuality,
  phase: PhaseStretchResponse,
  start: string,
  today: string,
): CreateFocusBlockRequest {
  const days =
    phase.endDate === null ?
      Infinity
    : (parseIsoDate(phase.endDate).getTime() - parseIsoDate(start).getTime()) / MS_PER_DAY + 1;
  return { ...prefilledFocusBlock(quality, start, today), period: days >= QUARTER_FROM_DAYS ? 'quarterly' : 'monthly' };
}

/**
 * The block to offer for `phase`, or null when there is none to offer: a diet phase, a training
 * phase that maps to no quality, one that has ended, one whose offer was turned down, or one with a
 * block for its quality already, over its days or over the days the offered block would run: two
 * blocks for one quality at once would double the added work.
 * It starts with the phase. When the phase began so long ago that such a block has ended, it starts
 * today, for the weeks that are left.
 */
export function phaseFocusBlock(
  phase: PhaseStretchResponse,
  blocks: readonly FocusBlock[],
  today: string,
): CreateFocusBlockRequest | null {
  const quality = phaseQuality(phase);
  const ended = phase.endDate !== null && phase.endDate < today;
  if (quality === null || ended || phase.focusSuggestionDismissed) return null;
  if (blocks.some((block) => fitsPhase(block, phase))) return null;
  const fromStart = blockFrom(quality, phase, phase.startDate, today);
  const block = blockStatus(fromStart, today) === 'ended' ? blockFrom(quality, phase, today, today) : fromStart;
  const runs = blockRange(block);
  const runsWith = (other: FocusBlock) => {
    const { start, end } = blockRange(other);
    return other.area === quality && start <= runs.end && end >= runs.start;
  };
  return blocks.some(runsWith) ? null : block;
}

/**
 * The suggestions the Focus page shows, soonest phase first: one for each training phase that
 * covers today or starts within `days` and has a block to offer ({@link phaseFocusBlock}). `days` is
 * the lifter's look-ahead from Settings → Phases, {@link PHASE_SUGGESTION_DAYS} when they set none;
 * 0 suggests a phase only once it has started.
 */
export function phaseFocusSuggestions(
  stretches: readonly PhaseStretchResponse[],
  blocks: readonly FocusBlock[],
  today: string,
  days: number | null | undefined = null,
): PhaseFocusSuggestion[] {
  const lookAhead = days ?? PHASE_SUGGESTION_DAYS;
  const latestStart = toIsoDate(new Date(parseIsoDate(today).getTime() + lookAhead * MS_PER_DAY));
  return stretches
    .filter((stretch) => stretch.startDate <= latestStart)
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1))
    .flatMap((stretch) => {
      const block = phaseFocusBlock(stretch, blocks, today);
      return block ? [{ stretch, block }] : [];
    });
}

/** What a suggested focus block would be, before it is added: its dates, and the lifts it rotates (#2478). */
export function focusBlockSummary(block: CreateFocusBlockRequest): string {
  const length = { monthly: 'a month', quarterly: 'a quarter', macrocycle: 'the macrocycle' }[block.period];
  return `It runs for ${length}, ${rangeLabel(block)}, and adds one lift to each workout, in turn: ${block.pool.map((entry) => entry.lift).join(', ')}.`;
}

/**
 * The question a saved phase's focus-block offer asks (#2478): the block starts with the phase when
 * the phase is still to come, or today when it has begun.
 */
export function focusOfferQuestion(stretch: Pick<PhaseStretchResponse, 'startDate'>, block: CreateFocusBlockRequest): string {
  return `Also start a ${block.area} focus block ${block.start === stretch.startDate ? 'from this phase’s start' : 'today'}?`;
}
