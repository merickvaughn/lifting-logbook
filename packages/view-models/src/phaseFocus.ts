// The focus block a training phase suggests (#2478, proposal
// docs/proposals/2026-12-13-strength-quality-focus.md, section 4). The lifter confirms every block:
// nothing here creates one.

import { blockRange, blockStatus, parseIsoDate, toIsoDate } from '@lifting-logbook/core';
import type {
  CreateFocusBlockRequest,
  FocusBlock,
  PhaseStretchResponse,
  StrengthQuality,
  TrainingPhase,
} from '@lifting-logbook/types';
import { prefilledFocusBlock } from './focusSetup';

/** The Focus page suggests a block for a phase that starts within this many days. */
export const PHASE_SUGGESTION_DAYS = 14;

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
 * block for its quality already.
 * It starts with the phase. When the phase began so long ago that such a block has ended, it starts
 * today, for the weeks that are left.
 */
export function phaseFocusBlock(
  phase: PhaseStretchResponse,
  blocks: readonly FocusBlock[],
  today: string,
): CreateFocusBlockRequest | null {
  // A phase this build doesn't know (an API newer than the web app) suggests nothing.
  const quality = phase.setting === 'training' ? (QUALITY_OF_PHASE[phase.phase] ?? null) : null;
  const ended = phase.endDate !== null && phase.endDate < today;
  if (quality === null || ended || phase.focusSuggestionDismissed) return null;
  const taken = blocks.some((block) => {
    if (block.area !== quality) return false;
    const { start, end } = blockRange(block);
    return end >= phase.startDate && (phase.endDate === null || start <= phase.endDate);
  });
  if (taken) return null;
  const block = blockFrom(quality, phase, phase.startDate, today);
  return blockStatus(block, today) === 'ended' ? blockFrom(quality, phase, today, today) : block;
}

/**
 * The suggestions the Focus page shows, soonest phase first: one for each training phase that
 * covers today or starts within {@link PHASE_SUGGESTION_DAYS} and has a block to offer
 * ({@link phaseFocusBlock}).
 */
export function phaseFocusSuggestions(
  stretches: readonly PhaseStretchResponse[],
  blocks: readonly FocusBlock[],
  today: string,
): PhaseFocusSuggestion[] {
  const latestStart = toIsoDate(new Date(parseIsoDate(today).getTime() + PHASE_SUGGESTION_DAYS * MS_PER_DAY));
  return stretches
    .filter((stretch) => stretch.startDate <= latestStart)
    .sort((a, b) => (a.startDate < b.startDate ? -1 : 1))
    .flatMap((stretch) => {
      const block = phaseFocusBlock(stretch, blocks, today);
      return block ? [{ stretch, block }] : [];
    });
}
