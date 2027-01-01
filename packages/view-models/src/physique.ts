// Screen data for the Physique page (#2275, proposal docs/proposals/2026-12-13-physique-explorer.md
// section 6), shared by web and mobile so both show the same findings from `GET /physique`.

import { FRAME_MEASUREMENT_NOTES, getMeasurementKind, MAX_WEIGH_IN_AGE_DAYS, PHYSIQUE_RATIOS } from '@lifting-logbook/core';
import type {
  BodyMeasurementSide,
  LengthUnit,
  PhysiqueCheckId,
  PhysiqueCheckResponse,
  PhysiqueFocusBlockRef,
  PhysiqueFocusOffer,
  PhysiqueMissingReason,
  PhysiqueResponse,
  PhysiqueSettingKind,
} from '@lifting-logbook/types';
import { PHYSIQUE_CHECK_IDS, PHYSIQUE_SETTING_KINDS } from '@lifting-logbook/types/values';
import { runLabel } from './focusSetup';

const CM_PER_IN = 2.54;

export const PHYSIQUE_CHECK_LABELS: Readonly<Record<PhysiqueCheckId, string>> = {
  leftRight: 'Left and right',
  frame: 'Size against frame',
  ratio: 'Ratio between areas',
  change: 'Change over time',
};

/** What the page is for, at its top. */
export const PHYSIQUE_INTRO =
  'Compares your body measurements four ways: your left side with your right, each area with the size your height, wrists and ankles predict, one area with another, and each area with its own past. When an area falls behind, it suggests a focus block: a few weeks of extra work for that area.';

/** Shown in place of the What's missing list when it is empty. */
export const PHYSIQUE_NOTHING_MISSING = 'Nothing: every check that is on has the measurements it needs.';

/** Shown for a body-map area with no size of its own. */
export const PHYSIQUE_NO_SIZE = 'No size recorded for this area.';

/** Said under a finding no focus block can act on: "Natural waist has no focus area, …". */
export function noFocusAreaText(title: string): string {
  return `${title} has no focus area, so this finding is for information.`;
}

/** Shown under the findings, always (proposal section 6). */
export const PHYSIQUE_NOT_A_HEALTH_ASSESSMENT =
  "These compare your measurements with common rules of thumb for body proportions. They aren't a health assessment.";

/** Added when a left/right gap is above {@link PROFESSIONAL_NOTE_GAP_PERCENT}. */
export const PHYSIQUE_PROFESSIONAL_NOTE =
  "A large difference between sides can have many causes. If it's new or painful, consider checking with a professional.";

export const PROFESSIONAL_NOTE_GAP_PERCENT = 10;

/** The web app's pages the findings lead to. Web links to them; mobile opens them in the browser (#2277). */
export const PHYSIQUE_RECORD_PATH = '/history?tab=measurements#measurements-heading';
/** The weigh-in form, which comes before the body form on the same tab. */
export const PHYSIQUE_WEIGH_IN_PATH = '/history?tab=measurements#weight-heading';
export const PHYSIQUE_SETTINGS_PATH = '/settings/physique';

/** Focus setup with a new block for `area` filled in and not saved (#2276). */
export function startFocusPath(area: string): string {
  return `/programs/focus?area=${encodeURIComponent(area)}`;
}

/** Focus setup opened at an existing block. */
export function focusBlockPath(id: string): string {
  return `/programs/focus?block=${encodeURIComponent(id)}`;
}

/** Why an area with a block offers no new one: "Biceps already has a focus block, running Dec 1 – Dec 31, 2026." */
export function focusBlockText(area: string, block: PhysiqueFocusBlockRef): string {
  return `${area} already has a focus block, ${block.status === 'active' ? 'running' : 'queued'} ${runLabel(block.rangeStart, block.rangeEnd)}.`;
}

/** A web address in a source line, without the punctuation that ends its sentence. */
const URL_IN_TEXT = /(https?:\/\/[^\s]*[^\s.,;:)])/;

/** A source line split so each web address in it can be drawn as a link a lifter can follow (#2385 re-review 25). */
export function sourceParts(text: string): { text: string; isUrl: boolean }[] {
  // `split` with a capturing group puts each address at an odd index.
  return text.split(URL_IN_TEXT).map((part, i) => ({ text: part, isUrl: i % 2 === 1 }));
}

/** The body map's areas: one per trunk area, and each limb by side. */
export const PHYSIQUE_REGIONS = [
  'neck',
  'shoulders',
  'chest',
  'back',
  'waist',
  'hips',
  'upper_arm_left',
  'upper_arm_right',
  'forearm_left',
  'forearm_right',
  'thigh_left',
  'thigh_right',
  'calf_left',
  'calf_right',
] as const;
export type PhysiqueRegionId = (typeof PHYSIQUE_REGIONS)[number];

const REGION_LABELS: Readonly<Record<PhysiqueRegionId, string>> = {
  neck: 'Neck',
  shoulders: 'Shoulders',
  chest: 'Chest',
  back: 'Back',
  waist: 'Waist',
  hips: 'Hips',
  upper_arm_left: 'Upper arm, left',
  upper_arm_right: 'Upper arm, right',
  forearm_left: 'Forearm, left',
  forearm_right: 'Forearm, right',
  thigh_left: 'Thigh, left',
  thigh_right: 'Thigh, right',
  calf_left: 'Calf, left',
  calf_right: 'Calf, right',
};

/** One area of a body-map figure, in the figure’s 120 × 240 box. Web and mobile draw the same shapes. */
export interface PhysiqueShape {
  region: PhysiqueRegionId;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A shape on both figures; `side` limbs mirror between them. */
const trunk = (region: PhysiqueRegionId, y: number, width: number, height: number): PhysiqueShape => ({
  region,
  x: 60 - width / 2,
  y,
  width,
  height,
});

/** A limb's two shapes: `near` is the one on the viewer's left. */
function limb(near: PhysiqueRegionId, far: PhysiqueRegionId, x: number, y: number, width: number, height: number): PhysiqueShape[] {
  return [
    { region: near, x, y, width, height },
    { region: far, x: 120 - x - width, y, width, height },
  ];
}

/**
 * Each figure's shapes in a 120 × 240 box. The front figure faces the viewer, so the lifter's
 * right side is on the viewer's left; the back figure is seen from behind, so it is the other way.
 */
export function physiqueFigureShapes(view: 'front' | 'back'): PhysiqueShape[] {
  const [nearSide, farSide] = view === 'front' ? (['right', 'left'] as const) : (['left', 'right'] as const);
  const limbs = (name: 'upper_arm' | 'forearm' | 'thigh' | 'calf', x: number, y: number, w: number, h: number) =>
    limb(`${name}_${nearSide}`, `${name}_${farSide}`, x, y, w, h);
  return [
    trunk('neck', 28, 16, 10),
    trunk('shoulders', 38, 60, 12),
    trunk(view === 'front' ? 'chest' : 'back', 50, 48, 30),
    trunk('waist', 80, 44, 22),
    trunk('hips', 102, 48, 20),
    ...limbs('upper_arm', 14, 50, 16, 40),
    ...limbs('forearm', 10, 92, 16, 40),
    ...limbs('thigh', 37, 124, 21, 52),
    ...limbs('calf', 39, 180, 17, 50),
  ];
}

/** Each measured kind's place on the body map: a trunk area, or a limb shown left and right. */
const KIND_REGIONS: Readonly<Record<string, { trunk: PhysiqueRegionId } | { limb: 'upper_arm' | 'forearm' | 'thigh' | 'calf' }>> = {
  neck: { trunk: 'neck' },
  shoulders: { trunk: 'shoulders' },
  chest: { trunk: 'chest' },
  back_width: { trunk: 'back' },
  natural_waist: { trunk: 'waist' },
  hips: { trunk: 'hips' },
  upper_arm: { limb: 'upper_arm' },
  flexed_upper_arm: { limb: 'upper_arm' },
  forearm: { limb: 'forearm' },
  thigh: { limb: 'thigh' },
  mid_thigh: { limb: 'thigh' },
  calf: { limb: 'calf' },
};

/** The regions a kind covers: one side of a limb, both when `side` is `none`. */
export function physiqueRegionsOf(kind: string, side: BodyMeasurementSide = 'none'): PhysiqueRegionId[] {
  const place = KIND_REGIONS[kind];
  if (place === undefined) return [];
  if ('trunk' in place) return [place.trunk];
  const sides: ('left' | 'right')[] = side === 'none' ? ['left', 'right'] : [side];
  return sides.map((s) => `${place.limb}_${s}` as const);
}

export interface PhysiqueFindingView {
  /** Stable across reads of the same data: the check, the area or ratio, and the side. */
  id: string;
  check: PhysiqueCheckId;
  checkLabel: string;
  /** What the finding is about: "Upper arm, left", "Shoulders to waist". */
  title: string;
  /** The numbers behind it, in the lifter's length unit. */
  summary: string;
  /**
   * How far it is from its reference, in percent, which ranks it: the gap between sides; the share
   * of the frame reference it falls short by; how far past the band's end the ratio is, as a share
   * of that end; the percentage points of growth short of the threshold.
   */
  sizePercent: number;
  reference: string;
  source: string;
  /** Why the numbers may be off: the area is measured differently from its reference. Null when it isn't. */
  note: string | null;
  regions: PhysiqueRegionId[];
  focus: PhysiqueFocusOffer[];
  /** One of its focus areas has an active or queued block, so the page links to it instead of offering a new one. */
  hasBlock: boolean;
}

export interface PhysiqueRegionView {
  id: PhysiqueRegionId;
  label: string;
  /** Its largest finding, which shades it; null with none. */
  largest: PhysiqueFindingView | null;
  findingIds: string[];
  /** Its newest sizes, each with its measurement and date; empty when none is recorded for it. */
  sizes: readonly string[];
  /** Whether the lifter has measured it; without a size, "no findings" would read as "it's fine" (#2277). */
  measured: boolean;
  /** The region's state in words, so the shading is never colour alone. */
  text: string;
}

export interface PhysiqueTableRowView {
  kind: string;
  label: string;
  /** Each figure with its date; null when there is none. */
  newest: string | null;
  left: string | null;
  right: string | null;
  frame: string | null;
  ratios: string[];
}

export interface PhysiqueMissingView {
  /** The measurement kind, or the setting (`areas`, `windowMonths`). */
  kind: string;
  side: BodyMeasurementSide;
  reason: PhysiqueMissingReason;
  /** A setting to change rather than a measurement to take. */
  isSetting: boolean;
  label: string;
  reasonText: string;
  /** The checks it would turn on, in page order. */
  checks: PhysiqueCheckId[];
  /** The web page where it is recorded or set. */
  path: string;
}

export interface PhysiqueCheckStateView {
  id: PhysiqueCheckId;
  label: string;
  /** Whether it is on, and what it found. */
  text: string;
}

export interface PhysiqueView {
  /** Largest first. */
  findings: PhysiqueFindingView[];
  /** Shown in place of the findings when there are none. */
  noFindingsText: string;
  /** Every check's state, in page order. */
  checks: PhysiqueCheckStateView[];
  regions: PhysiqueRegionView[];
  rows: PhysiqueTableRowView[];
  missing: PhysiqueMissingView[];
  /** The lines under the findings, the not-a-health-assessment line first. */
  notes: string[];
}

/**
 * A length in the lifter's unit, to one decimal, or two when it was recorded to two in that unit
 * (#3366): 15.25 in reads 15.25 in, as History shows it, not 15.3. A value converted from the other
 * unit has no exact second decimal, so it keeps one, as History's conversion does.
 */
function formatLength(cm: number, unit: LengthUnit): string {
  const value = unit === 'in' ? cm / CM_PER_IN : cm;
  const hundredths = value * 100;
  const twoPlaces = Math.abs(hundredths - Math.round(hundredths)) < 1e-6 && Math.round(hundredths) % 10 !== 0;
  return `${value.toFixed(twoPlaces ? 2 : 1)} ${unit}`;
}

const pct = (n: number) => `${n.toFixed(1)}%`;

function kindLabel(kind: string): string {
  return getMeasurementKind(kind)?.label ?? kind;
}

function sideLabel(kind: string, side: BodyMeasurementSide): string {
  return side === 'none' ? kindLabel(kind) : `${kindLabel(kind)}, ${side}`;
}

function hasBlock(focus: readonly PhysiqueFocusOffer[]): boolean {
  return focus.some((offer) => offer.block !== null);
}

/**
 * Whether a kind's size on `date` is the mean of its two sides, from the newest left and right
 * values in the all-areas table. An older date has only the newest values to go by, so it is
 * false there even when both sides were recorded.
 */
function isSideAverage(res: PhysiqueResponse, kind: string, date: string): boolean {
  const area = res.areas.find((row) => row.kind === kind);
  return area?.left?.date === date && area.right?.date === date;
}

/** Every finding the response holds, largest first; ties keep page order. */
export function physiqueFindings(res: PhysiqueResponse, unit: LengthUnit): PhysiqueFindingView[] {
  const { leftRight, frame, ratio, change } = res.checks;
  const views: PhysiqueFindingView[] = [
    ...leftRight.findings.map((f) => ({
      id: `leftRight:${f.kind}:${f.smallerSide ?? 'none'}`,
      check: 'leftRight' as const,
      title: sideLabel(f.kind, f.smallerSide ?? 'none'),
      summary: `Left ${formatLength(f.leftCm, unit)}, right ${formatLength(f.rightCm, unit)}: ${pct(f.differencePercent)} apart on ${f.date}`,
      sizePercent: f.differencePercent,
      reference: f.reference,
      source: f.source,
      note: null,
      regions: physiqueRegionsOf(f.kind, f.smallerSide ?? 'none'),
      focus: f.focus,
    })),
    ...frame.findings.map((f) => ({
      id: `frame:${f.kind}:none`,
      check: 'frame' as const,
      title: kindLabel(f.kind),
      summary: `${formatLength(f.measuredCm, unit)}${isSideAverage(res, f.kind, f.date) ? ', the average of left and right,' : ''} on ${f.date} is ${pct(f.sharePercent)} of the ${formatLength(f.referenceCm, unit)} your frame predicts`,
      sizePercent: 100 - f.sharePercent,
      // The size is added here, not in core, which doesn't know the lifter's unit (#2432).
      reference: `${f.reference}, ${formatLength(f.referenceCm, unit)}`,
      source: f.source,
      note: FRAME_MEASUREMENT_NOTES[f.kind],
      regions: physiqueRegionsOf(f.kind),
      focus: f.focus,
    })),
    ...ratio.findings.map((f) => {
      const lagging = f.outside === 'above' ? f.denominatorKind : f.numeratorKind;
      const sized = (kind: string, cm: number) =>
        `${kindLabel(kind)} ${formatLength(cm, unit)}${isSideAverage(res, kind, f.date) ? ' (average of left and right)' : ''}`;
      return {
        id: `ratio:${f.ratio}:none`,
        check: 'ratio' as const,
        title: PHYSIQUE_RATIOS[f.ratio].label,
        summary: `${sized(f.numeratorKind, f.numeratorCm)} to ${sized(f.denominatorKind, f.denominatorCm)}: ${f.value.toFixed(2)} on ${f.date}, ${f.outside} your band`,
        sizePercent: (Math.abs(f.value - f.bandEnd) / f.bandEnd) * 100,
        reference: f.reference,
        source: f.source,
        note: null,
        regions: physiqueRegionsOf(lagging),
        focus: f.focus,
      };
    }),
    ...change.findings.map((f) => ({
      id: `change:${f.kind}:${f.side}`,
      check: 'change' as const,
      title: sideLabel(f.kind, f.side),
      summary:
        `${pct(f.changePercent)} from ${formatLength(f.startCm, unit)} on ${f.startDate} to ${formatLength(f.endCm, unit)} on ${f.endDate}` +
        (f.fatCorrection === 'published' ? ', fat-corrected' : f.fatCorrection === 'extension' ? ', fat-corrected by an extension' : ''),
      sizePercent: f.thresholdPercent - f.changePercent,
      reference: f.reference,
      source: f.source,
      note: null,
      regions: physiqueRegionsOf(f.kind, f.side),
      focus: f.focus,
    })),
  ].map((v) => ({ ...v, checkLabel: PHYSIQUE_CHECK_LABELS[v.check], hasBlock: hasBlock(v.focus) }));
  // Array.prototype.sort is stable, so equal sizes keep page order.
  return views.sort((a, b) => b.sizePercent - a.sizePercent);
}

/**
 * Each body-map region's newest sizes in words, one line per measurement recorded for it (#2522). A
 * limb's side lists its own size. A size recorded for the whole limb on a later date comes first and
 * says it was recorded without a side, so it can't be read as that side's.
 */
function regionSizes(res: PhysiqueResponse, unit: LengthUnit): ReadonlyMap<PhysiqueRegionId, readonly string[]> {
  const sizes = new Map<PhysiqueRegionId, string[]>();
  for (const { kind, newest, left, right } of res.areas) {
    if (newest === null) continue;
    // A side's size names its side, so an expanded "Upper arm, left" doesn't read as both (#3366).
    const add = (id: PhysiqueRegionId, figure: { date: string; cm: number }, side: BodyMeasurementSide = 'none', note = '') =>
      sizes.set(id, [...(sizes.get(id) ?? []), `${sideLabel(kind, side)}: ${formatLength(figure.cm, unit)} on ${figure.date}${note}`]);
    // Neither side was recorded on the newest date, so that size is one value for the whole area.
    if (newest.date !== left?.date && newest.date !== right?.date) {
      const ids = physiqueRegionsOf(kind);
      for (const id of ids) add(id, newest, 'none', ids.length > 1 ? ', recorded without left or right' : '');
    }
    if (left !== null) for (const id of physiqueRegionsOf(kind, 'left')) add(id, left, 'left');
    if (right !== null) for (const id of physiqueRegionsOf(kind, 'right')) add(id, right, 'right');
  }
  return sizes;
}

/** Every body-map region, each with its largest finding and the state in words. */
export function physiqueRegions(
  findings: readonly PhysiqueFindingView[],
  sizesById: ReadonlyMap<PhysiqueRegionId, readonly string[]>,
): PhysiqueRegionView[] {
  return PHYSIQUE_REGIONS.map((id) => {
    // `findings` is largest first, so the first is the largest.
    const own = findings.filter((f) => f.regions.includes(id));
    const first = own[0];
    const largest = first === undefined ? null : first;
    const label = REGION_LABELS[id];
    const sizes = sizesById.get(id) ?? [];
    const measured = largest !== null || sizes.length > 0;
    const text =
      largest === null
        ? `${label}: ${measured ? 'no findings' : 'not measured yet'}`
        : // No percentage here: `sizePercent` ranks findings but means something different per check
          // (a gap, a shortfall, points short of a threshold), so it disagreed with the finding's own
          // figure (#2276 usability test). The finding in the list carries the numbers.
          // Several findings are listed by check, unranked: their sizes aren't comparable (#2385 re-review 22).
          `${label}: ${own.length} finding${own.length === 1 ? '' : 's'} (${[...new Set(own.map((f) => f.checkLabel))].join(', ')})`;
    return { id, label, largest, findingIds: own.map((f) => f.id), sizes, measured, text };
  });
}

/**
 * What a newest size is, when it comes from the sides: their average when both were recorded on its
 * date (#3366), or the one side recorded then, so it isn't read as the whole area (#3366 usability run).
 */
function newestNote(area: PhysiqueResponse['areas'][number], res: PhysiqueResponse): string {
  const newest = area.newest;
  if (newest === null) return '';
  if (isSideAverage(res, area.kind, newest.date)) return ' (average of left and right)';
  if (area.left?.date === newest.date) return ' (left only)';
  if (area.right?.date === newest.date) return ' (right only)';
  return '';
}

/** The all-areas table, every figure with its date; a newest size worked out from the sides says so (#3366). */
export function physiqueTableRows(res: PhysiqueResponse, unit: LengthUnit): PhysiqueTableRowView[] {
  const dated = (figure: { date: string; cm: number } | null) =>
    figure === null ? null : `${formatLength(figure.cm, unit)}, ${figure.date}`;
  return res.areas.map((area) => ({
    kind: area.kind,
    label: kindLabel(area.kind),
    newest: area.newest === null ? null : `${dated(area.newest)}${newestNote(area, res)}`,
    left: dated(area.left),
    right: dated(area.right),
    frame:
      area.frame === null
        ? null
        : `${pct(area.frame.sharePercent)} of ${formatLength(area.frame.referenceCm, unit)}, ${area.frame.date}`,
    ratios: area.ratios.map((r) => `${PHYSIQUE_RATIOS[r.ratio].label} ${r.value.toFixed(2)}, ${r.date}`),
  }));
}

const SETTING_LABELS: Readonly<Record<PhysiqueSettingKind, string>> = {
  areas: 'Frame check areas',
  windowMonths: 'Change window',
};

function reasonText(kind: string, reason: PhysiqueMissingReason): string {
  switch (reason) {
    case 'not_recorded':
      return kind === 'weight' ? 'No weigh-in by the end of the change window' : 'Not recorded yet';
    case 'not_on_one_date':
      return 'Not recorded on the same date as the measurement it is compared with';
    case 'no_reading_at_window_start':
      return kind === 'weight'
        ? `No weigh-in on the day of the older measurement an area’s change is counted from, or in the ${MAX_WEIGH_IN_AGE_DAYS} days before it`
        : 'No reading from the start of the change window';
    case 'no_reading_near_window_end':
      return `No weigh-in on the day of an area’s newest measurement, or in the ${MAX_WEIGH_IN_AGE_DAYS} days before it`;
    case 'no_area_chosen':
      return 'Choose at least one area in Physique settings';
    case 'window_not_positive_whole_months':
      return 'Set the window to a whole number of months in Physique settings';
  }
}

/** What each check is missing, each measurement or setting once, with every check it would turn on. */
export function physiqueMissing(res: PhysiqueResponse): PhysiqueMissingView[] {
  const byKey = new Map<string, PhysiqueMissingView>();
  for (const check of PHYSIQUE_CHECK_IDS) {
    for (const m of res.checks[check].missing) {
      const key = `${m.kind}|${m.side}|${m.reason}`;
      const held = byKey.get(key);
      if (held !== undefined) {
        if (!held.checks.includes(check)) held.checks.push(check);
        continue;
      }
      const setting = PHYSIQUE_SETTING_KINDS.find((k) => k === m.kind);
      byKey.set(key, {
        kind: m.kind,
        side: m.side,
        reason: m.reason,
        isSetting: setting !== undefined,
        label: setting === undefined ? sideLabel(m.kind, m.side) : SETTING_LABELS[setting],
        reasonText: reasonText(m.kind, m.reason),
        checks: [check],
        path: setting !== undefined ? PHYSIQUE_SETTINGS_PATH : m.kind === 'weight' ? PHYSIQUE_WEIGH_IN_PATH : PHYSIQUE_RECORD_PATH,
      });
    }
  }
  return [...byKey.values()];
}

/** Why an item is missing and which checks need it: "Not recorded yet. Needed for: Left and right." (#3366) */
export function missingText({ reasonText: reason, checks }: PhysiqueMissingView): string {
  return `${reason}. Needed for: ${checks.map((c) => PHYSIQUE_CHECK_LABELS[c]).join(', ')}.`;
}

/**
 * Whether any measured left/right gap is above {@link PROFESSIONAL_NOTE_GAP_PERCENT}, whatever the
 * lifter's left/right threshold and whether that check is on (#2276): the line is a safety note, not
 * a finding. The gap is measured as the check measures it, as a share of the larger side, from each
 * area's newest left and right sizes when they share a date. When they don't, the check's own
 * findings (which pair the sides on one date) still count.
 */
function hasLargeSideGap(res: PhysiqueResponse): boolean {
  const measured = res.areas.some(({ left, right }) => {
    if (left === null || right === null || left.date !== right.date) return false;
    const larger = Math.max(left.cm, right.cm);
    return larger > 0 && (Math.abs(left.cm - right.cm) / larger) * 100 > PROFESSIONAL_NOTE_GAP_PERCENT;
  });
  return measured || res.checks.leftRight.findings.some((f) => f.differencePercent > PROFESSIONAL_NOTE_GAP_PERCENT);
}

function checkStateText(check: PhysiqueCheckResponse<unknown>): string {
  if (check.status === 'off') return 'Off in Physique settings';
  if (check.status === 'unavailable') return `Unavailable: ${check.unavailableReason ?? 'not available with your settings'}`;
  const n = check.findings.length;
  // A check that is on but lacks an input says so, so "On, no findings" never sits beside a What's
  // missing entry for the same check (#2276 usability re-run). It may still have compared the areas
  // it had, so the line can't say it is only waiting (#2385 re-review 31), nor that it compared
  // anything, since with one date it had nothing to compare (#3366).
  if (n === 0 && check.missing.length > 0) return 'On, no findings so far; What’s missing lists what it still needs';
  return n === 0 ? 'On, no findings' : `On, ${n} finding${n === 1 ? '' : 's'}`;
}

/** What the missing items are, so the lifter is told to measure only when a measurement is missing. */
function missingWhat(missing: readonly PhysiqueMissingView[]): string {
  const settings = missing.some((m) => m.isSetting);
  const measurements = missing.some((m) => !m.isSetting);
  if (settings && measurements) return 'a measurement or a setting';
  return settings ? 'a setting changed' : 'more measurements';
}

/** The whole page's data from one `GET /physique` response. */
export function physiqueView(res: PhysiqueResponse, unit: LengthUnit): PhysiqueView {
  const findings = physiqueFindings(res, unit);
  const largeGap = hasLargeSideGap(res);
  const missing = physiqueMissing(res);
  return {
    findings,
    noFindingsText:
      'No findings: nothing the checks could compare is outside the limits set in Physique settings.' +
      (missing.length > 0 ? ` Some checks need ${missingWhat(missing)} first; they’re listed under What’s missing, at the end of this page.` : ''),
    checks: PHYSIQUE_CHECK_IDS.map((id) => ({ id, label: PHYSIQUE_CHECK_LABELS[id], text: checkStateText(res.checks[id]) })),
    regions: physiqueRegions(findings, regionSizes(res, unit)),
    rows: physiqueTableRows(res, unit),
    missing,
    notes: [PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, ...(largeGap ? [PHYSIQUE_PROFESSIONAL_NOTE] : [])],
  };
}
