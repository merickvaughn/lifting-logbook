import {
  legacyEncodedLiftName,
  liftIdFor,
  missingEquipment,
  substitutionsRowLookup,
  suggestSwaps,
  undoableLiftLookup,
  type LiftSubstitutions,
  type StandingSwapInputs,
} from '@lifting-logbook/core';
import type { EquipmentItem } from '@lifting-logbook/types';

/** Each checklist item as a sentence names it, after "needs". */
const ITEM_PHRASES: Readonly<Record<EquipmentItem, string>> = {
  barbell: 'a barbell',
  rack: 'a squat rack',
  'flat-bench': 'a flat bench',
  'adjustable-bench': 'an adjustable bench',
  'pull-up-bar': 'a pull-up bar',
  'dip-bars': 'dip bars',
  'cable-single': 'a cable stack',
  'cable-dual': 'a dual cable station',
  dumbbells: 'dumbbells',
  kettlebells: 'kettlebells',
  bands: 'resistance bands',
  'battle-ropes': 'battle ropes',
  'medicine-ball': 'a medicine ball',
  'leg-curl-machine': 'a leg curl machine',
  'calf-raise-machine': 'a calf raise machine',
  'lat-pulldown-machine': 'a lat pulldown machine',
};

/** "a, b and c". */
function sentenceList(phrases: readonly string[]): string {
  return phrases.length < 2 ? phrases.join('') : `${phrases.slice(0, -1).join(', ')} and ${phrases.slice(-1).join('')}`;
}

/** "a cable stack or a lat pulldown machine": what would let the lifter do `lift`, or '' when they can. */
export function missingEquipmentText(lift: string, owned: readonly EquipmentItem[]): string {
  const setups = missingEquipment(lift, owned).map((items) => items.map((item) => ITEM_PHRASES[item]));
  return setups.map(sentenceList).join(setups.some((items) => items.length > 1) ? ', or ' : ' or ');
}

/** A lift the lifter's equipment can't do, as a page marks it (#2288). Plain data, so a server page can pass it on. */
export interface LiftEquipmentMark {
  /** The program's lift, as stored. */
  lift: string;
  /** What it needs that the lifter lacks, after "needs": "a leg curl machine". */
  needs: string;
  /** The lift planned in its place, when the lifter has accepted one. */
  swap?: string;
  /** Catalog lifts the lifter could do instead, best first, without the current swap. */
  suggestions: string[];
  /** The name to save its `substitutions` under: its row's, else its own. Saving under the real name retires a URL-encoded row (#1017). */
  metadataLift: string;
  /** The name its row is stored under, to read it back before saving over it; its own with no row. */
  storedUnder: string;
  /** Its `substitutions` as stored. */
  substitutions: string[];
  /** Its `substitutions` less the ones a swap could use, which brings the lift back. */
  withoutSwaps: string[];
}

/** What a marked lift's note says first: what it needs, and the swap planned in its place (#2288). */
export function equipmentNoteLead({ needs, swap }: Pick<LiftEquipmentMark, 'needs' | 'swap'>): string {
  return swap === undefined ? `Needs ${needs}.` : `Needs ${needs}. Your workouts use ${swap} instead.`;
}

/** What a marked lift's note adds when it has no swap and no lift could stand in. */
export const NO_SWAP_FITS = 'No lift for the same muscles fits the equipment you have.';

/**
 * The Program page's note when no equipment list is saved. "I have everything" saves no list too, so
 * it has to be true for both: a lifter who chose everything was told to save their equipment (#3515).
 */
export const NO_EQUIPMENT_LIST_NOTE =
  'Every lift shows as one you can do. If you don’t have everything, save the equipment you have, and this list marks the lifts you can’t do.';

/** A marked lift's note as the Program page says it, without a link or a chooser. */
export function equipmentNoteText(mark: Pick<LiftEquipmentMark, 'needs' | 'swap' | 'suggestions'>): string {
  const lead = equipmentNoteLead(mark);
  return mark.swap === undefined && mark.suggestions.length === 0 ? `${lead} ${NO_SWAP_FITS}` : lead;
}

/** {@link LiftEquipmentMark} for a lift, or undefined for one the lifter can do. */
export function equipmentMarker(inputs: StandingSwapInputs): (lift: string) => LiftEquipmentMark | undefined {
  const { owned } = inputs;
  if (owned === undefined) return () => undefined;
  const lookup = undoableLiftLookup(inputs);
  return (lift) => {
    const undoable = lookup(lift);
    if (!undoable) return undefined;
    const { row, swaps } = undoable;
    const swap = swaps[0];
    const substitutions = [...(row?.substitutions ?? [])];
    return {
      lift,
      needs: missingEquipmentText(lift, owned),
      ...(swap !== undefined && { swap }),
      suggestions: suggestSwaps(lift, owned)
        .filter(({ id }) => swap === undefined || id !== liftIdFor(swap))
        .map(({ name }) => name),
      metadataLift: row ? (legacyEncodedLiftName(row.lift) ?? row.lift) : lift,
      storedUnder: row?.lift ?? lift,
      substitutions,
      withoutSwaps: substitutions.filter((s) => !swaps.includes(s)),
    };
  };
}

/**
 * Whether `metadata`, read just before a save, still gives the mark's lift the row and list the
 * page showed. A save writes the whole list, so it would overwrite a change made since the page
 * loaded: in another tab, or on the lift's own page, which may store it under another spelling.
 */
export function markIsCurrent(mark: LiftEquipmentMark, metadata: readonly LiftSubstitutions[]): boolean {
  const row = substitutionsRowLookup(metadata)(mark.lift);
  const stored = row?.substitutions ?? [];
  return (
    (row?.lift ?? mark.lift) === mark.storedUnder &&
    stored.length === mark.substitutions.length &&
    stored.every((s, i) => s === mark.substitutions[i])
  );
}

/** The `substitutions` that make `swap` the mark's swap: first, with the lifter's others kept. */
export function acceptedSubstitutions(mark: LiftEquipmentMark, swap: string): string[] {
  return [swap, ...mark.substitutions.filter((s) => liftIdFor(s) !== liftIdFor(swap))];
}
