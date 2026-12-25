import { displayWeight, GROUP_KIND_LABELS, groupKindOf } from '@lifting-logbook/core';
import type { LiftRecordResponse, WeightUnit } from '@lifting-logbook/types';
import { loggedTotalLoad } from '@lifting-logbook/view-models';

/**
 * For each grouped set, by record id, the names of the other lifts of its group (#1746): those of
 * the same workout's sets with the same `setGroup`. `records` must hold every lift's sets, and
 * `nameOf` gives one name to each stored spelling of a lift.
 */
export function groupPartners(
  records: readonly LiftRecordResponse[],
  nameOf: (lift: string) => string,
): Record<string, string[]> {
  const keyOf = (r: LiftRecordResponse) =>
    JSON.stringify([r.program, r.macrocycleNum, r.workoutNum, r.setGroup]);
  const members = new Map<string, Set<string>>();
  for (const r of records) {
    if (r.setGroup === undefined) continue;
    const key = keyOf(r);
    members.set(key, (members.get(key) ?? new Set()).add(nameOf(r.lift)));
  }
  const partners: Record<string, string[]> = {};
  for (const r of records) {
    if (r.setGroup === undefined) continue;
    const own = nameOf(r.lift);
    partners[r.id] = [...(members.get(keyOf(r)) ?? [])].filter((name) => name !== own);
  }
  return partners;
}

/**
 * What history says of a grouped or staged set, one line each, none for an ordinary set (#1746):
 * `Superset with Barbell Row, round 2`, `Drop set: then 185 × 6, 135 × 8`,
 * `Rest-pause: 185 × 8 + 3 + 2`. Stored weights are lbs; they are shown in `unit`, unlabelled.
 */
export function setStructureTags(
  record: LiftRecordResponse,
  partners: readonly string[],
  unit: WeightUnit,
): string[] {
  const tags: string[] = [];
  if (record.setGroup !== undefined) {
    const kind = GROUP_KIND_LABELS[groupKindOf(partners.length + 1)];
    const others = partners.length > 0 ? ` with ${partners.join(', ')}` : '';
    tags.push(`${kind}${others}, round ${record.setNum}`);
  }
  const { setStyle, stages } = record;
  // A bodyweight lift's stages are stored as added load, like its set: shown as totals (#2976).
  const weight = (lbs: number) =>
    displayWeight(loggedTotalLoad({ weight: lbs, loggedBodyWeight: record.loggedBodyWeight }), 'lbs', unit);
  if (stages?.length && setStyle === 'drop') {
    tags.push(`Drop set: then ${stages.map((s) => `${weight(s.weight)} × ${s.reps}`).join(', ')}`);
  }
  if (stages?.length && setStyle === 'rest_pause') {
    tags.push(`Rest-pause: ${weight(record.weight)} × ${[record, ...stages].map((s) => s.reps).join(' + ')}`);
  }
  return tags;
}
