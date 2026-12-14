/**
 * Supplements (#1372): a stack of items, each dosed into slots on named day types.
 * Pure data shapes; the computation lives in packages/core/src/supplements.
 */

/** Slots tied to a workout; a dose in one must name at least one day type. */
export const WORKOUT_SLOTS = ['pre', 'intra', 'post'] as const;
/** Slots through the day (`all`) or at a time of day; no day types means every day. */
export const DAILY_SLOTS = ['all', 'am', 'noon', 'pm'] as const;
export const SUPPLEMENT_SLOTS = [...WORKOUT_SLOTS, ...DAILY_SLOTS] as const;

export type WorkoutSlot = (typeof WORKOUT_SLOTS)[number];
export type SupplementSlot = (typeof SUPPLEMENT_SLOTS)[number];

export const INGREDIENT_UNITS = ['mg', 'g', 'mcg'] as const;
export type IngredientUnit = (typeof INGREDIENT_UNITS)[number];

export type SupplementStatus = 'active' | 'pending';

export interface SupplementDayType {
  id: string;
  name: string;
  /** Session start, 24-hour `HH:MM`. Absent on a rest day. */
  sessionTime?: string;
}

/** Amount of one ingredient in a single serving. */
export interface Ingredient {
  key: string;
  amount: number;
  unit: IngredientUnit;
}

/** One component of a mix, kept so the mix's totals still include it. */
export interface SupplementPart {
  /** The item the part came from, so splitting the mix can bring it back. */
  itemId: string;
  name: string;
  ingredients: Ingredient[];
}

export interface SupplementDose {
  slot: SupplementSlot;
  /** Free text such as "1 scoop". Blank means the amount is not set. */
  amount: string;
  /** Servings taken per dose; multiplies the per-serving ingredients. */
  servings: number;
  /** Day types the dose applies on. */
  dayTypes: string[];
}

/** AIS Supplement Framework group A / B / C, as strong / moderate / limited. */
export const EVIDENCE_LEVELS = ['strong', 'moderate', 'limited'] as const;
export type EvidenceLevel = (typeof EVIDENCE_LEVELS)[number];

/**
 * The read-only reference content of the catalog entry an item was created from (#1375). It is
 * copied onto the item when created, so a later catalog edit never changes a saved item.
 */
export interface SupplementReference {
  uses: string[];
  evidence: { level: EvidenceLevel; reason: string };
  cautions: string[];
  /** The usual daily range, as written, e.g. "3-5 g/day". */
  typicalRange: string;
  /**
   * The catalog's source keys. Only the key is kept, as for an advisory's `source`: a key never
   * changes, and `supplementSourceUrl` in `@lifting-logbook/core` gives its current https URL, so a
   * corrected URL reaches items already saved.
   */
  sources: string[];
}

/** A product link: where the lifter buys the item. An empty `label` shows the store name instead. */
export interface SupplementLink {
  label: string;
  url: string;
}

export interface SupplementItem {
  id: string;
  name: string;
  /** Who makes the product (#2214). Empty when unset. */
  manufacturer: string;
  keyCompound: string;
  /** Why the lifter takes it, in their words (#2214). Empty when unset. */
  purpose: string;
  timing: string;
  shortNote: string;
  longNote: string;
  status: SupplementStatus;
  /** Not yet confirmed against its label; shown but not counted. */
  unverified: boolean;
  links: SupplementLink[];
  /** The lifter's own free-text category, e.g. "Pre-workout". Empty when unset. */
  category: string;
  /** The lifter's own typical range. When set it is shown instead of `reference.typicalRange`. */
  typicalRange: string;
  /** Per serving. */
  ingredients: Ingredient[];
  /** Present on a mix: its ingredients come from the parts instead of `ingredients`. */
  parts?: SupplementPart[];
  doses: SupplementDose[];
  /** The catalog entry the item was created from (#1375). Never changes after creation. */
  catalogKey?: string;
  /** Snapshot of that entry's reference content. Read-only: no change edits it. */
  reference?: SupplementReference;
}

/**
 * The fields an `edited` change may set. Status, doses, verification and parts each have
 * their own change, so an edit can't move, start, confirm or re-mix an item.
 */
export type SupplementItemDetails = Pick<
  SupplementItem,
  | 'name'
  | 'manufacturer'
  | 'keyCompound'
  | 'purpose'
  | 'timing'
  | 'shortNote'
  | 'longNote'
  | 'links'
  | 'ingredients'
  | 'category'
  | 'typicalRange'
>;

/**
 * Append-only history entry. `date` is `YYYY-MM-DD`; `seq` increases with every change
 * appended, and orders changes made on the same date.
 */
export type SupplementChange = { date: string; seq: number } & (
  /** `note` says where the item came from, e.g. "Imported from Supplements" (#1379); replay ignores it. */
  | { type: 'added'; item: SupplementItem; note?: string }
  | { type: 'edited'; itemId: string; changes: Partial<SupplementItemDetails> }
  | { type: 'moved'; itemId: string; doses: SupplementDose[] }
  | { type: 'started'; itemId: string }
  | { type: 'moved_to_pending'; itemId: string }
  /** `item` is the item as it stood when removed, so restoring it doesn't need a replay. */
  | { type: 'removed'; item: SupplementItem }
  | { type: 'restored'; itemId: string }
  | { type: 'confirmed'; itemId: string }
  | { type: 'mix_created'; mix: SupplementItem; partIds: string[] }
  | { type: 'folded_into_mix'; mixId: string; itemId: string }
  /** Brings a mix's parts back as separate items; the mix goes, or reverts to its own ingredients. */
  | { type: 'mix_split'; mixId: string }
  /** Replaces the day types (#1374). */
  | { type: 'day_types_set'; dayTypes: SupplementDayType[] }
  /** Sets the caffeine cutoff, 24-hour `HH:MM` (#1374). */
  | { type: 'caffeine_cutoff_set'; caffeineCutoff: string }
);

/**
 * Why replaying the change log skipped a change, or part of one: it named an item the log hasn't
 * added (`unknown-item`), an item folded into a mix (`folded-item`), an item that's removed
 * (`removed-item`), restored an item that isn't removed (`not-removed`), or split an item that
 * isn't a mix (`not-a-mix`).
 */
export type SupplementReplayAnomalyReason = 'unknown-item' | 'folded-item' | 'removed-item' | 'not-removed' | 'not-a-mix';

export const SUPPLEMENT_ADVISORY_RULES = [
  'lateStimulant',
  'highCaffeine',
  'highPotassium',
  'adaptogenAtNight',
  'missingAmount',
] as const;
export type SupplementAdvisoryRule = (typeof SUPPLEMENT_ADVISORY_RULES)[number];

/** Keys of the references the advisory rules cite. */
export const SUPPLEMENT_ADVISORY_SOURCES = [
  'fda-caffeine',
  'nih-ods-potassium',
  'adaptogen-timing',
  'stack-data',
] as const;
export type SupplementAdvisorySource = (typeof SUPPLEMENT_ADVISORY_SOURCES)[number];

export interface SupplementAdvisory {
  rule: SupplementAdvisoryRule;
  itemIds: string[];
  message: string;
  /** Key of the reference the rule cites. */
  source: SupplementAdvisorySource;
}

export type SupplementCatalogKind = 'compound' | 'product';

/** One match from `POST /supplements/catalog`: what autofill fills in, plus the reference content (#1375). */
export interface SupplementCatalogEntry {
  /** Stable id, stored on an item as `catalogKey`. Never reused or renamed. */
  key: string;
  name: string;
  aliases: string[];
  kind: SupplementCatalogKind;
  keyCompound: string;
  /** Free text such as "5 g". */
  suggestedDose: string;
  timing: string;
  suggestedSlot: SupplementSlot;
  /** Per serving. */
  ingredients: Ingredient[];
  reference: SupplementReference;
}

/** Where a suggestion for a name not in the shared catalog came from (#1381). */
export type SupplementSuggestionTier = 'catalog' | 'label' | 'ai';

/** The longest typed name tiers 2 and 3 send; longer names are cut. */
export const SUPPLEMENT_SUGGESTION_NAME_MAX = 80;

/** A source for a suggestion. `url` is always https. */
export interface SupplementSuggestionSource {
  label: string;
  url: string;
}

/** A catalog-shaped suggestion from a product label (tier 2) or the AI (tier 3). Per serving. */
export interface SupplementSuggestion {
  name: string;
  keyCompound: string;
  /** Free text such as "1 scoop (5 g)". */
  suggestedDose: string;
  timing: string;
  suggestedSlot: SupplementSlot;
  typicalRange: string;
  ingredients: Ingredient[];
  /** The label's product type, such as "Botanical"; empty when unknown. */
  productType: string;
  sources: SupplementSuggestionSource[];
}

/**
 * `POST /supplements/label-lookup`: tier 2.
 * - `unavailable`: the label database didn't answer.
 * - `limited`: the lifter used this hour's lookups.
 */
export type SupplementLabelLookupResponse =
  | { status: 'ready'; suggestions: SupplementSuggestion[] }
  | { status: 'none' }
  | { status: 'limited'; retryAfterMinutes: number }
  | { status: 'unavailable' };

/**
 * `POST /supplements/ai-suggestion`: tier 3. The suggestion is saved unverified.
 * - `off`: no AI provider is configured.
 * - `limited`: the lifter used this hour's allowance.
 */
export type SupplementAiSuggestionResponse =
  | { status: 'ready'; provider: string; suggestion: SupplementSuggestion }
  | { status: 'none' }
  | { status: 'off' }
  | { status: 'limited'; retryAfterMinutes: number }
  | { status: 'unavailable'; reason: 'timeout' | 'error' };

/** The stored stack (#1374), returned by `GET /supplements` and by every write to it. */
export interface SupplementStackResponse {
  items: SupplementItem[];
  dayTypes: SupplementDayType[];
  /** 24-hour `HH:MM`. */
  caffeineCutoff: string;
}

/** What creating an item or a mix returns: the stack, and the new item's id. */
export interface SupplementCreatedResponse extends SupplementStackResponse {
  id: string;
}

/** A change, or part of one, that replay couldn't act on. */
export interface SupplementReplayAnomaly {
  seq: number;
  type: SupplementChange['type'];
  itemId: string;
  reason: SupplementReplayAnomalyReason;
}

/** `GET /supplements/as-of/:date`: the stack at the end of the date, replayed from the change log. */
export interface SupplementAsOfResponse {
  items: SupplementItem[];
  /** The day types as they were on the date; a dose may name one the stack no longer has. */
  dayTypes: SupplementDayType[];
  /** The date of the earliest change, or null with none: before it, the log has no record. */
  firstChangeDate: string | null;
  /** Changes replay skipped. Empty for a complete, well-ordered log. */
  anomalies: SupplementReplayAnomaly[];
}

/**
 * The longest text the supplement write endpoints accept: `name` for names and other short fields,
 * `text` for notes and URLs, `linkLabel` for a product link's label. The item form caps its
 * inputs to match, so an over-long field is stopped before the request rather than coming back as
 * an unexplained 400.
 */
export const SUPPLEMENT_TEXT_MAX = { name: 200, text: 2000, linkLabel: 60 } as const;

/**
 * The most rows (and updates) one supplement import takes, and the most entries in one list field
 * (doses, links, ingredients). The API validates against these, and the file import's reader
 * refuses beyond them so one value can't fail the whole import (#2216).
 */
export const SUPPLEMENT_IMPORT_MAX = { rows: 500, list: 100 } as const;

/** The 409 code for a write that lost a race with another write to the stack (ADR-046). */
export const SUPPLEMENT_STALE_CODE = 'supplement-stale';
/** The 409 code for restoring an item that isn't removed, or is folded into a mix. */
export const SUPPLEMENT_NOT_REMOVED_CODE = 'supplement-not-removed';

/** One tab of a shared Google Sheet, for the supplement import (#1379). */
export interface SupplementSheetTab {
  name: string;
  /** The first row is the header. Empty when the tab can't be imported. */
  rows: string[][];
  /** Hyperlink of each cell, '' when none; the same shape as `rows`. */
  links: string[][];
  /**
   * The sheet's own 1-based number of each row. Absent when row `i` is sheet row `i + 1`, as it is
   * unless a blank row above it was dropped.
   */
  rowNumbers?: number[];
  /** Why the tab can't be imported, such as too many rows; null when it can. */
  skipReason: string | null;
}

/** `POST /supplements/import/google-sheet`. */
export interface SupplementSheetResponse {
  tabs: SupplementSheetTab[];
}

/** One reviewed row of `POST /supplements/import`. */
export interface SupplementImportRowBody {
  name: string;
  catalogKey?: string;
  /**
   * The sheet's Amount, '' when blank. A dose carries it too; when the saved item ends up with no
   * dose holding it, it goes in front of the timing text, so it isn't lost.
   */
  amount: string;
  timing: string;
  /** The sheet's Purpose (#2214). Optional, so a client sent before the field existed still imports. */
  purpose?: string;
  shortNote: string;
  longNote: string;
  links: SupplementLink[];
  doses: SupplementDose[];
  status: SupplementStatus;
  /** From an exported CSV (#2216); a Google Sheet has none of these. Absent leaves the catalog's or blank. */
  manufacturer?: string;
  keyCompound?: string;
  category?: string;
  typicalRange?: string;
  ingredients?: Ingredient[];
}

/**
 * One update of `POST /supplements/import` (#2216): an item in the stack and only the fields the
 * file has. Logged as a PATCH of the item would be.
 */
export interface SupplementImportUpdateBody extends Omit<SupplementItemBody, 'catalogKey' | 'unverified' | 'name'> {
  itemId: string;
}

export interface SupplementImportBody {
  /** Names the sheet in each item's `added` change: "Imported from <source>". */
  source: string;
  rows: SupplementImportRowBody[];
  /** Items the file updates (#2216). At least one row or update. */
  updates?: SupplementImportUpdateBody[];
  /** How many sheet rows the lifter skipped, for the import's log line only. */
  skipped?: number;
}

/** The body of `POST /supplements/items` and `PATCH /supplements/items/:id` (#1409). */
export type SupplementItemBody = Partial<SupplementItemDetails> & {
  status?: SupplementStatus;
  doses?: SupplementDose[];
  /** Create only: the catalog entry to copy blanks and reference content from. */
  catalogKey?: string;
  /** Create only: save the item unverified, as an AI-suggested one is (#1381). Confirm it with `false`. */
  unverified?: boolean;
};

/**
 * The body of `POST /supplements/doses/move` (#1410): moves the items' doses in `from` to `to`, or
 * exactly the doses `doses` names. A named dose no longer where the client saw it is a 400.
 */
export interface MoveSupplementDosesBody {
  itemIds: string[];
  from?: SupplementSlot;
  doses?: { itemId: string; index: number; slot: SupplementSlot }[];
  to: SupplementSlot;
  /** Replaces the moved doses' day types when given; `[]` means every day. */
  dayTypes?: string[];
}

/** The body of `PUT /supplements/settings` (#1411): the day types, and/or the caffeine cutoff, both 24-hour `HH:MM`. */
export interface SupplementSettingsBody {
  dayTypes?: SupplementDayType[];
  caffeineCutoff?: string;
}

/** The body of `POST /supplements/items/status` (#1410): marks the items active or pending. */
export interface SupplementStatusBody {
  itemIds: string[];
  status: SupplementStatus;
}

/** The body of `POST /supplements/items/remove` (#1414): removes all the items, or none. */
export interface RemoveSupplementItemsBody {
  itemIds: string[];
}

/** The body of `POST /supplements/mixes` (#1410): combines two or more items into a new mix. */
export interface CreateSupplementMixBody {
  name: string;
  itemIds: string[];
}

/**
 * The body of `POST /supplements/mixes/:id/parts` (#2314): adds items to an existing mix. A mix
 * among them is merged in: its parts join, and it goes.
 */
export interface AddToSupplementMixBody {
  itemIds: string[];
}

/** The body of `POST /supplements/import/google-sheet` (#1379): a Google Sheets link or spreadsheet ID. */
export interface SupplementSheetBody {
  url: string;
}

/**
 * The body of the catalog, label and AI lookups, `POST /supplements/catalog`, `/label-lookup` and
 * `/ai-suggestion`: the typed name, in the body so it stays out of URLs and logs (#1381, #1458).
 */
export interface SupplementNameBody {
  name: string;
}
