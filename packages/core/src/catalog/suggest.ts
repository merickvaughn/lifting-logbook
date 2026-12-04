import { builtInLiftFor } from './builtInLift';
import { LIFT_CATALOG, type CatalogLift } from './lifts';
import { DEFAULT_SLOT_MAP } from './slotMaps';

/** A catalog lift suggested for a name, with how closely the name matched (0–1). */
export interface LiftSuggestion {
  lift: CatalogLift;
  score: number;
}

/**
 * Words spreadsheets shorten. Each expands to one or more whole words before matching, so
 * "DB Row" compares as "dumbbell row". A heuristic list drawn from the sheets imported so far
 * and the catalog's own vocabulary, not from a source (issue #1573). A `Map`, so a word like
 * "constructor" finds nothing rather than an `Object.prototype` member.
 */
const ABBREVIATIONS: ReadonlyMap<string, string> = new Map([
  ['bb', 'barbell'],
  ['db', 'dumbbell'],
  ['kb', 'kettlebell'],
  ['cbl', 'cable'],
  ['oh', 'overhead'],
  ['ohp', 'overhead press'],
  ['rdl', 'romanian deadlift'],
  ['incl', 'incline'],
  ['inc', 'incline'],
  ['p', 'press'],
  ['ext', 'extension'],
  ['sq', 'squat'],
  ['dl', 'deadlift'],
]);

/** Below this, a match is too loose to pre-fill: one shared word out of two ("Drag Curls"). */
const SUGGESTION_THRESHOLD = 0.6;

function singular(word: string): string {
  if (word.endsWith('sses')) return word.slice(0, -2); // presses → press
  if (word.length > 3 && word.endsWith('s') && !word.endsWith('ss')) return word.slice(0, -1);
  return word;
}

/** Lower-case words with punctuation dropped, abbreviations expanded and plurals made singular. */
function liftNameWords(name: string): string[] {
  return name
    .toLowerCase()
    .replace(/['’]/g, '')
    .split(/[^a-z0-9]+/)
    .filter((word) => word !== '')
    .flatMap((word) => (ABBREVIATIONS.get(word) ?? ABBREVIATIONS.get(singular(word)) ?? word).split(' '))
    .map(singular);
}

/** Every spelling a catalog lift can be matched against: name, id, aliases and slot names. */
const SPELLINGS: ReadonlyArray<{ lift: CatalogLift; words: string[] }> = (() => {
  const slotNames = new Map<string, string[]>();
  for (const [slot, id] of Object.entries(DEFAULT_SLOT_MAP)) {
    slotNames.set(id, [...(slotNames.get(id) ?? []), slot]);
  }
  return LIFT_CATALOG.flatMap((lift) =>
    [lift.name, lift.id, ...(lift.aliases ?? []), ...(slotNames.get(lift.id) ?? [])].map((spelling) => ({
      lift,
      words: liftNameWords(spelling),
    })),
  );
})();

/** Whether a word from the name matches a word of a spelling: equal, or a clear prefix ("incl"). */
function wordsMatch(word: string, candidate: string): boolean {
  return word === candidate || (word.length >= 3 && candidate.startsWith(word));
}

/**
 * How closely two word lists match: 1 when they join to the same letters ("Pullups" and
 * "Pull-up"), otherwise the Dice coefficient over matched words.
 */
function similarity(words: string[], candidate: string[]): number {
  if (words.join('') === candidate.join('')) return 1;
  const unused = [...candidate];
  let matched = 0;
  for (const word of words) {
    const at = unused.findIndex((c) => wordsMatch(word, c));
    if (at !== -1) {
      matched += 1;
      unused.splice(at, 1);
    }
  }
  return (2 * matched) / (words.length + candidate.length);
}

/**
 * The catalog lifts a lift name most likely means, best first, for a name import doesn't
 * recognize (issue #1573). Returns nothing for a name that already resolves to a built-in
 * lift, or for one that matches no lift at least {@link SUGGESTION_THRESHOLD} closely.
 * Ties go to catalog order. A suggestion is only ever a pre-fill the lifter confirms.
 */
export function suggestCatalogLifts(name: string, limit = 3): LiftSuggestion[] {
  if (builtInLiftFor(name)) return [];
  const words = liftNameWords(name);
  if (words.length === 0) return [];
  const best = new Map<string, LiftSuggestion>();
  for (const { lift, words: candidate } of SPELLINGS) {
    const score = similarity(words, candidate);
    if (score >= SUGGESTION_THRESHOLD && score > (best.get(lift.id)?.score ?? 0)) {
      best.set(lift.id, { lift, score });
    }
  }
  return [...best.values()]
    .sort((a, b) => b.score - a.score || LIFT_CATALOG.indexOf(a.lift) - LIFT_CATALOG.indexOf(b.lift))
    .slice(0, limit);
}
