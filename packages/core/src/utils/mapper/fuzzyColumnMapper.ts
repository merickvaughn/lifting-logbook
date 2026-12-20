import { SpreadsheetCell } from '../../models';
import {
  COMPLEX_HEADER_MAP,
  CUSTOM_LIFT_HEADER_MAP,
  LEGACY_LIFT_RECORD_HEADERS,
  LIFT_RECORD_HEADER_MAP,
  LIFT_RECORD_OPTIONAL_HEADER_MAP,
  TRAINING_MAX_HEADER_MAP,
  LIFTING_PROGRAM_SPEC_HEADER_MAP,
  SAVED_GROUP_HEADER_MAP,
  DAY_GROUP_HEADER_MAP,
  EQUIPMENT_HEADER_MAP,
} from '../../constants';
import { ImportKind, type ColumnMapping } from '@lifting-logbook/types';
import {
  LIFT_RECORD_GROUP_HEADER,
  LIFT_RECORD_SET_STYLE_HEADER,
  LIFT_RECORD_STAGES_HEADER,
} from '../export/serializeExportCsv';
import { LAST_SET_HEADERS } from '../../constants/schema';

const SET_STRUCTURE_HEADERS = [LIFT_RECORD_GROUP_HEADER, LIFT_RECORD_SET_STYLE_HEADER, LIFT_RECORD_STAGES_HEADER];
/** A program row's group column (#1739), a key of {@link LIFTING_PROGRAM_SPEC_HEADER_MAP}. */
const PROGRAM_SPEC_GROUP_HEADER = 'Group';
/** A program row's group timing column (#2064), a key of {@link LIFTING_PROGRAM_SPEC_HEADER_MAP}. */
const PROGRAM_SPEC_GROUP_TIMING_HEADER = 'Group Timing';
/**
 * A program row's start-on modification ids (#1539), a key of {@link LIFTING_PROGRAM_SPEC_HEADER_MAP}.
 * Only this app's export writes ids, so a lifter's `Modification Notes` column is never read as them.
 */
const PROGRAM_SPEC_MODIFICATIONS_HEADER = 'Modifications';

export type { ColumnMapping };

/**
 * Normalize a string for comparison: lowercase, trim, single spaces.
 */
function normalize(s: SpreadsheetCell | string | undefined): string {
  return String(s ?? '').trim().toLowerCase().replace(/\s+/g, ' ');
}

/**
 * Returns true if every character in `abbr` appears in `full` in order.
 * Used to catch abbreviations like "Wt" → "weight", "Prog" → "program".
 */
function isSubsequence(abbr: string, full: string): boolean {
  let ai = 0;
  for (let fi = 0; fi < full.length && ai < abbr.length; fi++) {
    if (full[fi] === abbr[ai]) ai++;
  }
  return ai === abbr.length;
}

/**
 * Calculate similarity between a source header and a canonical display-name.
 * Returns a score 0–1 where 1.0 is a perfect match.
 *
 * Scoring tiers (highest wins):
 *   1. Exact normalized match → 1.0
 *   2. Token-level intersection (handles multi-word labels like "Date Updated") → 0.5–1.0
 *   3. Prefix match (source is a prefix of canonical or vice versa) → 0.7
 *   4. Subsequence match (abbreviations like "Wt" → "weight") → 0.4–0.65
 *   5. No match → 0
 */
function tokenize(s: string): string[] {
  return s.split(/[\s\-\.()#?%]+/).filter((t) => t.length > 0);
}

/** Whether every word of `canonicalField` matches a word of `sourceHeader`, as tier 2 matches them. */
function hasEveryWord(sourceHeader: string, canonicalField: string): boolean {
  const sourceTokens = tokenize(sourceHeader);
  return tokenize(canonicalField).every((ft) => sourceTokens.some((t) => ft.includes(t) || t.includes(ft)));
}

function calculateSimilarity(sourceHeader: string, canonicalField: string): number {
  if (!sourceHeader || !canonicalField) return 0;

  // Tier 1: exact normalized match
  if (sourceHeader === canonicalField) return 1.0;

  const sourceTokens = tokenize(sourceHeader);
  const fieldTokens = tokenize(canonicalField);

  if (sourceTokens.length === 0 || fieldTokens.length === 0) return 0;

  // Tier 2: token intersection — a match if tokens from source appear in field or vice-versa
  const tokenMatches = sourceTokens.filter((t) =>
    fieldTokens.some((ft) => ft.includes(t) || t.includes(ft))
  ).length;
  const tokenScore = tokenMatches / Math.max(sourceTokens.length, fieldTokens.length);
  if (tokenScore > 0) return Math.min(1, tokenScore);

  // Tier 3: prefix match — handles "Prog" → "program" or "date" → "date updated"
  const src = sourceHeader;
  const fld = canonicalField;
  if (fld.startsWith(src) || src.startsWith(fld)) {
    return 0.7 * (Math.min(src.length, fld.length) / Math.max(src.length, fld.length));
  }

  // Tier 4: subsequence — handles common abbreviations like "Wt" → "weight"
  // Only fire when source is shorter than canonical (it's an abbreviation, not a superset).
  // Score reflects character density: shorter canonical = more specific match.
  // e.g. "wt"/"weight"(6) → 0.3 + (2/6)*0.4 = 0.43, "wt"/"workout #"(9) → 0.3 + (2/9)*0.4 = 0.39
  if (src.length < fld.length && isSubsequence(src, fld)) {
    const ratio = src.length / fld.length;
    return 0.3 + ratio * 0.4;
  }

  return 0;
}

/**
 * Required fields that are satisfied as a group: one mapped member covers the rest, so the
 * others are not reported missing. A program spec states its per-set drop as either a single
 * `WT Decrement %` or a `Weight %` list, and the parser reads a decrement from either (#1401).
 * A file with neither still blocks, because no decrement can be derived from it at all.
 */
const EITHER_FIELDS: Partial<Record<ImportKind, readonly (readonly string[])[]>> = {
  'program-spec': [['wtDecrementPct', 'weightPct']],
};

/**
 * The members of `fieldKey`'s one-of group other than itself: the fields a column may feed
 * instead to meet the same requirement. `undefined` when the field is in no group.
 */
function satisfiedByFor(kind: ImportKind, fieldKey: string): string[] | undefined {
  const siblings = (EITHER_FIELDS[kind] ?? [])
    .filter((group) => group.includes(fieldKey))
    .flatMap((group) => group.filter((member) => member !== fieldKey));
  return siblings.length > 0 ? siblings : undefined;
}

/**
 * Get the list of required fields for a given import kind. With `assign`, the Assign step
 * groups lift records into macrocycles, so the file needn't say program, macrocycle or
 * workout (proposal decision 9, #1253).
 */
function getRequiredFields(kind: ImportKind, assign: boolean): Set<string> {
  const required = new Map<ImportKind, Set<string>>([
    [
      'lift-records',
      new Set([
        ...(assign ? [] : ['program', 'macrocycleNum', 'workoutNum']),
        'date', 'lift', 'setNum', 'weight', 'reps',
      ]),
    ],
    ['training-maxes', new Set(['lift', 'weight', 'dateUpdated'])],
    // No `week`: #1364 made the parser default a missing Week column to 1. Both percent
    // columns are listed so the UI stars whichever the file has; EITHER_FIELDS below makes
    // them one-of, since the parser reads a decrement from either (#1401).
    ['program-spec', new Set(['offset', 'lift', 'increment', 'order', 'sets', 'reps', 'wtDecrementPct', 'weightPct'])],
    // Strength goals requires lift, goalType, unit, and either target or ratio
    // For now, mark lift, goalType, unit as required (target/ratio checked per-row)
    ['strength-goals', new Set<string>()],
    ['complexes', new Set(['complex', 'component', 'lift', 'reps'])],
    // The other columns have the defaults a lift created without them gets.
    ['custom-lifts', new Set(['name', 'classification'])],
    ['groups', new Set(['group', 'position', 'lift'])],
    // A group has two members at least; occurrences default to 1.
    ['day-groups', new Set(['offset', 'lift1', 'lift2'])],
    ['equipment', new Set(['equipment', 'have'])],
  ]);

  return required.get(kind) ?? new Set();
}

/**
 * Get the canonical header map for a given import kind.
 */
function getHeaderMapForKind(kind: ImportKind): Record<string, { key: string; type: string }> {
  switch (kind) {
    case 'lift-records':
      return { ...LIFT_RECORD_HEADER_MAP, ...LIFT_RECORD_OPTIONAL_HEADER_MAP };
    case 'training-maxes':
      return TRAINING_MAX_HEADER_MAP;
    case 'program-spec':
      return LIFTING_PROGRAM_SPEC_HEADER_MAP;
    case 'complexes':
      return COMPLEX_HEADER_MAP;
    case 'custom-lifts':
      return CUSTOM_LIFT_HEADER_MAP;
    case 'groups':
      return SAVED_GROUP_HEADER_MAP;
    case 'day-groups':
      return DAY_GROUP_HEADER_MAP;
    case 'equipment':
      return EQUIPMENT_HEADER_MAP;
    default:
      return {};
  }
}

/**
 * Other header spellings accepted for each canonical header of a kind. A source
 * header is scored against these as well as the canonical name, so an alternate
 * maps on an exact match rather than by token coincidence.
 */
function getAlternateHeadersForKind(kind: ImportKind): Readonly<Record<string, readonly string[]>> {
  return kind === 'lift-records' ? LEGACY_LIFT_RECORD_HEADERS : {};
}

/**
 * Headers of a kind suggested only for a column whose header has every word of them. These are
 * optional, and a column sharing one word with them is more likely something else: a `Max`
 * column would otherwise be read as `Holds Max?`, and its weights would fail every row (#1603).
 */
function getWholeWordHeadersForKind(kind: ImportKind): ReadonlySet<string> {
  return new Set(kind === 'lift-records' ? Object.keys(LIFT_RECORD_OPTIONAL_HEADER_MAP) : []);
}

/**
 * Headers of a kind suggested only for a column with that exact header, in any case (#1738). Their
 * words are common in a lifter's own sheet: `Muscle Group` has every word of `Group`, and `Stage`
 * (a training phase) is a word of `Stages`, so either would otherwise be read as a set's group or
 * stages, storing "Chest" as a superset or failing every row. A program row's `Group` (#1739) is
 * the same: `Muscle Group` or `Groups` read as one would fail every row, or group the day's lifts.
 * So are its last-set columns (#1740): `Stage` or `Rest`, or `Reps` beside `Stage Reps`, read as one
 * would plan a staged set on every row or refuse every row. So is `Group Timing` (#2064): a
 * `Timing` or `Rest Timing` column read as one would refuse every row.
 */
function getExactHeadersForKind(kind: ImportKind): ReadonlySet<string> {
  if (kind === 'lift-records') return new Set(SET_STRUCTURE_HEADERS);
  return new Set(
    kind === 'program-spec'
      ? [PROGRAM_SPEC_GROUP_HEADER, PROGRAM_SPEC_GROUP_TIMING_HEADER, PROGRAM_SPEC_MODIFICATIONS_HEADER, ...Object.values(LAST_SET_HEADERS)]
      : [],
  );
}

/**
 * Fuzzy-map a list of source CSV headers to canonical destination fields.
 *
 * For each source header, finds the best-matching destination field with a
 * confidence score. Returns mappings for all source headers plus unmapped
 * required destination fields.
 *
 * One column feeds one field. The import wizard applies every mapping shown (#1603), and two
 * columns renamed to one header would leave the parser reading only the last, so when several
 * columns best match one field it goes to the one the parser reads: the field's own header, then
 * an accepted alternate, then either in another case. Between two of those alike, it's the later
 * column, as the parser keeps the last of two same-named columns; otherwise the higher score,
 * then the earlier column. The others are left unmapped, saying which column feeds the field:
 * `Bodyweight` beside `Weight` matches it fully by token, and would otherwise replace the weights.
 *
 * strength-goals uses a tier-ladder format parsed server-side (Lift / Current TM
 * / tier columns); per-column mapping is not applicable and returns [].
 *
 * @param sourceHeaders - First row of the CSV (column headers)
 * @param kind - Import destination type (lift-records, training-maxes, etc.)
 * @param options.assign - The file goes through the Assign step, so fewer lift-record columns are required
 * @returns Array of column mappings with confidence scores, or [] when mapping is N/A
 */
export function fuzzyColumnMapper(
  sourceHeaders: SpreadsheetCell[],
  kind: ImportKind,
  options: { assign?: boolean } = {},
): ColumnMapping[] {
  if (kind === 'strength-goals') return [];
  const headerMap = getHeaderMapForKind(kind);
  const alternateHeaders = getAlternateHeadersForKind(kind);
  const wholeWordHeaders = getWholeWordHeadersForKind(kind);
  const exactHeaders = getExactHeadersForKind(kind);
  const requiredFields = getRequiredFields(kind, options.assign === true);
  const mappings: ColumnMapping[] = [];

  // Normalize source headers
  const normalizedSources = sourceHeaders.map(normalize);

  // Each column's scores against every canonical field, best first. `rank` says how the parser
  // reads the header as the field: 3 its own header, 2 an accepted alternate, 1 either in another
  // case, 0 not at all.
  const scored = normalizedSources.map((sourceHeader, i) => {
    const raw = String(sourceHeaders[i] ?? '').trim();
    return Object.entries(headerMap)
      .map(([displayName, { key }]) => {
        const alternates = alternateHeaders[displayName] ?? [];
        const names = [displayName, ...alternates].map(normalize);
        const partial =
          (wholeWordHeaders.has(displayName) && !hasEveryWord(sourceHeader, normalize(displayName))) ||
          (exactHeaders.has(displayName) && !names.includes(sourceHeader));
        return {
          key,
          field: displayName,
          score: sourceHeader && !partial ? Math.max(...names.map((name) => calculateSimilarity(sourceHeader, name))) : 0,
          rank:
            raw === displayName ? 3 : alternates.includes(raw) ? 2 : sourceHeader !== '' && names.includes(sourceHeader) ? 1 : 0,
        };
      })
      .sort((a, b) => b.score - a.score);
  });

  // The column each field goes to when several best match it.
  const ownerOf = new Map<string, number>();
  scored.forEach(([best], i) => {
    if (!best || best.score <= 0) return;
    const owner = ownerOf.get(best.key);
    const held = owner === undefined ? undefined : scored[owner]?.[0];
    const better =
      !held ||
      best.rank > held.rank ||
      (best.rank === held.rank && (best.rank > 0 || best.score > held.score));
    if (better) ownerOf.set(best.key, i);
  });

  // For each source header, its best matching destination field
  const mappedDestinationFields = new Set<string>();

  normalizedSources.forEach((sourceHeader, i) => {
    if (!sourceHeader) return; // Skip empty headers

    const sourceHeaderDisplay = String(sourceHeaders[i] ?? '').trim();
    const scores = scored[i] ?? [];
    const bestMatch = scores[0];
    const alternatives = scores
      .slice(1, 3)
      .filter((s) => s.score > 0.3)
      .map((s) => ({
        field: s.key,
        confidence: Math.round(s.score * 100) / 100,
      }));
    const owner = bestMatch ? ownerOf.get(bestMatch.key) : undefined;

    if (bestMatch && bestMatch.score > 0 && owner === i) {
      mappedDestinationFields.add(bestMatch.key);
      mappings.push({
        sourceHeader: sourceHeaderDisplay,
        destinationField: bestMatch.key,
        confidence: bestMatch.score,
        required: requiredFields.has(bestMatch.key),
        alternatives,
      });
    } else if (bestMatch && bestMatch.score > 0 && owner !== undefined) {
      mappings.push({
        sourceHeader: sourceHeaderDisplay,
        destinationField: '',
        confidence: 0,
        required: false,
        transformationNote: `${bestMatch.field} is read from ${String(sourceHeaders[owner] ?? '').trim()}`,
        alternatives,
      });
    } else {
      // No matching destination field
      mappings.push({
        sourceHeader: sourceHeaderDisplay,
        destinationField: '',
        confidence: 0,
        required: false,
        transformationNote: 'No matching field found',
      });
    }
  });

  // Add unmapped required destination fields. A one-of group reports at most one row: none when
  // a member is mapped, since the requirement is met; otherwise the group's first member alone.
  // One requirement, one row — a row per member would tell the lifter two columns are missing
  // when the file needs either one.
  const eitherGroups = EITHER_FIELDS[kind] ?? [];
  const coveredByGroup = (fieldKey: string): boolean =>
    eitherGroups.some(
      (group) =>
        group.includes(fieldKey) &&
        (group.some((member) => mappedDestinationFields.has(member)) || group[0] !== fieldKey),
    );

  requiredFields.forEach((fieldKey) => {
    if (!mappedDestinationFields.has(fieldKey) && !coveredByGroup(fieldKey)) {
      const satisfiedBy = satisfiedByFor(kind, fieldKey);
      mappings.push({
        sourceHeader: '',
        destinationField: fieldKey,
        confidence: 0,
        required: true,
        ...(satisfiedBy ? { satisfiedBy } : {}),
        transformationNote: `Required field not found in CSV`,
      });
    }
  });

  return mappings;
}
