// Screen data for the Physique page (#2275, proposal docs/proposals/2026-12-13-physique-explorer.md
// section 6), shared by web and mobile so both show the same findings from `GET /physique`.

import { getMeasurementKind, PHYSIQUE_RATIOS } from '@lifting-logbook/core';
import type {
  BodyMeasurementSide,
  LengthUnit,
  PhysiqueCheckId,
  PhysiqueFocusOffer,
  PhysiqueMissingReason,
  PhysiqueResponse,
  PhysiqueSettingKind,
} from '@lifting-logbook/types';
import { PHYSIQUE_CHECK_IDS, PHYSIQUE_SETTING_KINDS } from '@lifting-logbook/types/values';

const CM_PER_IN = 2.54;

export const PHYSIQUE_CHECK_LABELS: Readonly<Record<PhysiqueCheckId, string>> = {
  leftRight: 'Left and right',
  frame: 'Size against frame',
  ratio: 'Ratio between areas',
  change: 'Change over time',
};

/** Shown under the findings, always (proposal section 6). */
export const PHYSIQUE_NOT_A_HEALTH_ASSESSMENT =
  "These compare your measurements with proportion conventions. They aren't a health assessment.";

/** Added when a left/right gap is above {@link PROFESSIONAL_NOTE_GAP_PERCENT}. */
export const PHYSIQUE_PROFESSIONAL_NOTE =
  "A large difference between sides can have many causes. If it's new or painful, consider checking with a professional.";

export const PROFESSIONAL_NOTE_GAP_PERCENT = 10;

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
}

export interface PhysiqueView {
  /** Largest first. */
  findings: PhysiqueFindingView[];
  regions: PhysiqueRegionView[];
  rows: PhysiqueTableRowView[];
  missing: PhysiqueMissingView[];
  /** The lines under the findings, the not-a-health-assessment line first. */
  notes: string[];
}

function formatLength(cm: number, unit: LengthUnit): string {
  return unit === 'in' ? `${(cm / CM_PER_IN).toFixed(1)} in` : `${cm.toFixed(1)} cm`;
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
      regions: physiqueRegionsOf(f.kind, f.smallerSide ?? 'none'),
      focus: f.focus,
    })),
    ...frame.findings.map((f) => ({
      id: `frame:${f.kind}:none`,
      check: 'frame' as const,
      title: kindLabel(f.kind),
      summary: `${formatLength(f.measuredCm, unit)} on ${f.date} is ${pct(f.sharePercent)} of the ${formatLength(f.referenceCm, unit)} your frame predicts`,
      sizePercent: 100 - f.sharePercent,
      reference: f.reference,
      source: f.source,
      regions: physiqueRegionsOf(f.kind),
      focus: f.focus,
    })),
    ...ratio.findings.map((f) => {
      const lagging = f.outside === 'above' ? f.denominatorKind : f.numeratorKind;
      return {
        id: `ratio:${f.ratio}:none`,
        check: 'ratio' as const,
        title: PHYSIQUE_RATIOS[f.ratio].label,
        summary: `${kindLabel(f.numeratorKind)} ${formatLength(f.numeratorCm, unit)} to ${kindLabel(f.denominatorKind)} ${formatLength(f.denominatorCm, unit)}: ${f.value.toFixed(2)} on ${f.date}, ${f.outside} your band`,
        sizePercent: (Math.abs(f.value - f.bandEnd) / f.bandEnd) * 100,
        reference: f.reference,
        source: f.source,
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
      regions: physiqueRegionsOf(f.kind, f.side),
      focus: f.focus,
    })),
  ].map((v) => ({ ...v, checkLabel: PHYSIQUE_CHECK_LABELS[v.check], hasBlock: hasBlock(v.focus) }));
  // Array.prototype.sort is stable, so equal sizes keep page order.
  return views.sort((a, b) => b.sizePercent - a.sizePercent);
}

/** Every body-map region, each with its largest finding and the state in words. */
export function physiqueRegions(findings: readonly PhysiqueFindingView[]): PhysiqueRegionView[] {
  return PHYSIQUE_REGIONS.map((id) => {
    // `findings` is largest first, so the first is the largest.
    const own = findings.filter((f) => f.regions.includes(id));
    const first = own[0];
    const largest = first === undefined ? null : first;
    const label = REGION_LABELS[id];
    const text =
      largest === null
        ? `${label}: no findings`
        : // No percentage here: `sizePercent` ranks findings but means something different per check
          // (a gap, a shortfall, points short of a threshold), so it disagreed with the finding's own
          // figure (#2276 usability test). The finding in the list carries the numbers.
          // Several findings are listed by check, unranked: their sizes aren't comparable (#2385 re-review 22).
          `${label}: ${own.length} finding${own.length === 1 ? '' : 's'} (${[...new Set(own.map((f) => f.checkLabel))].join(', ')})`;
    return { id, label, largest, findingIds: own.map((f) => f.id), text };
  });
}

/** The all-areas table, every figure with its date. */
export function physiqueTableRows(res: PhysiqueResponse, unit: LengthUnit): PhysiqueTableRowView[] {
  const dated = (figure: { date: string; cm: number } | null) =>
    figure === null ? null : `${formatLength(figure.cm, unit)}, ${figure.date}`;
  return res.areas.map((area) => ({
    kind: area.kind,
    label: kindLabel(area.kind),
    newest: dated(area.newest),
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
      return kind === 'weight' ? 'No weigh-in from the start of the change window' : 'No reading from the start of the change window';
    case 'no_reading_in_window':
      return 'No weigh-in after the one at the start of the change window';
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
      });
    }
  }
  return [...byKey.values()];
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

/** The whole page's data from one `GET /physique` response. */
export function physiqueView(res: PhysiqueResponse, unit: LengthUnit): PhysiqueView {
  const findings = physiqueFindings(res, unit);
  const largeGap = hasLargeSideGap(res);
  return {
    findings,
    regions: physiqueRegions(findings),
    rows: physiqueTableRows(res, unit),
    missing: physiqueMissing(res),
    notes: [PHYSIQUE_NOT_A_HEALTH_ASSESSMENT, ...(largeGap ? [PHYSIQUE_PROFESSIONAL_NOTE] : [])],
  };
}
