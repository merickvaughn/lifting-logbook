// ---------------------------------------------------------------------------
// Available equipment (#2285, part 1 #2286)
// See docs/proposals/2026-12-13-available-equipment.md.
// ---------------------------------------------------------------------------

/**
 * One item on the equipment checklist a lifter ticks. A machine has its own item only where a
 * catalog lift needs that machine; a catalog lift that needs a new kind of equipment adds one.
 */
export type EquipmentItem =
  | 'barbell'
  | 'rack'
  | 'flat-bench'
  | 'adjustable-bench'
  | 'pull-up-bar'
  | 'dip-bars'
  | 'cable-single'
  | 'cable-dual'
  | 'dumbbells'
  | 'kettlebells'
  | 'bands'
  | 'battle-ropes'
  | 'medicine-ball'
  | 'leg-curl-machine'
  | 'calf-raise-machine'
  | 'lat-pulldown-machine';

/** The checklist in display order, with each item's label. */
export const EQUIPMENT_ITEMS: readonly { id: EquipmentItem; label: string }[] = [
  { id: 'barbell', label: 'Barbell and plates' },
  { id: 'rack', label: 'Squat or power rack' },
  { id: 'flat-bench', label: 'Flat bench' },
  { id: 'adjustable-bench', label: 'Adjustable bench' },
  { id: 'pull-up-bar', label: 'Pull-up bar' },
  { id: 'dip-bars', label: 'Dip bars' },
  { id: 'cable-single', label: 'Single cable stack' },
  { id: 'cable-dual', label: 'Dual cable or crossover' },
  { id: 'dumbbells', label: 'Dumbbells' },
  { id: 'kettlebells', label: 'Kettlebells' },
  { id: 'bands', label: 'Resistance bands' },
  { id: 'battle-ropes', label: 'Battle ropes' },
  { id: 'medicine-ball', label: 'Medicine ball' },
  { id: 'leg-curl-machine', label: 'Leg curl machine' },
  { id: 'calf-raise-machine', label: 'Calf raise machine' },
  { id: 'lat-pulldown-machine', label: 'Lat pulldown machine' },
];

/**
 * One way to do a lift: the items it needs, all of them. An empty setup needs nothing, as for a
 * bodyweight lift.
 */
export type EquipmentSetup = readonly EquipmentItem[];

/**
 * Items that stand in for others: an adjustable bench lies flat, and a dual cable has a single
 * stack in it. Owning a key counts as owning every item in its list.
 */
export const EQUIPMENT_IMPLIES: Readonly<Partial<Record<EquipmentItem, readonly EquipmentItem[]>>> = {
  'adjustable-bench': ['flat-bench'],
  'cable-dual': ['cable-single'],
};

/**
 * GET and PUT /equipment (#2287): the items the lifter has, in checklist order. Null means no saved
 * list, which counts as having everything; an empty list means having none of it.
 */
export interface EquipmentResponse {
  equipment: EquipmentItem[] | null;
}

/** PUT /equipment: replaces the list. Null clears it, so everything counts as available again. */
export interface PutEquipmentRequest {
  equipment: EquipmentItem[] | null;
}

/**
 * A stored list as the app reads it: in checklist order, without an item that has since left the
 * checklist. Anything but an array is no saved list.
 */
export function readStoredEquipment(stored: unknown): EquipmentItem[] | null {
  if (!Array.isArray(stored)) return null;
  return EQUIPMENT_ITEMS.map(({ id }) => id).filter((id) => stored.includes(id));
}
