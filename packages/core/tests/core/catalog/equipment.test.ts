import { EQUIPMENT_ITEMS, type EquipmentItem } from "@lifting-logbook/types/values";
import { LIFT_CATALOG, complexLift, isLiftDoable, missingEquipment, suggestSwaps } from "../../../src";

// The owner's setup, the proposal's worked example (docs/proposals/2026-12-13-available-equipment.md).
const OWNER: EquipmentItem[] = ["barbell", "rack", "adjustable-bench", "pull-up-bar", "dip-bars", "cable-single"];

describe("the equipment checklist (#2286)", () => {
  it("has 16 items with unique ids and a label each", () => {
    expect(EQUIPMENT_ITEMS).toHaveLength(16);
    expect(new Set(EQUIPMENT_ITEMS.map((i) => i.id)).size).toBe(16);
    for (const item of EQUIPMENT_ITEMS) expect(item.label.length).toBeGreaterThan(0);
  });
});

describe("catalog lift setups (#2286)", () => {
  const items = new Set<string>(EQUIPMENT_ITEMS.map((i) => i.id));

  it.each(LIFT_CATALOG.map((l) => [l.name, l] as const))("%s has a setup, naming only checklist items", (_name, lift) => {
    expect(lift.equipment.length).toBeGreaterThan(0);
    for (const setup of lift.equipment) for (const item of setup) expect(items).toContain(item);
  });
});

describe("missingEquipment (#2288)", () => {
  it("names what each of a lift's nearest setups lacks", () => {
    expect(missingEquipment("Lat Pulldown", ["pull-up-bar"])).toEqual([["cable-single"], ["lat-pulldown-machine"]]);
    expect(missingEquipment("Back Squat", ["barbell"])).toEqual([["rack"]]);
    expect(missingEquipment("Back Squat", [])).toEqual([["barbell", "rack"]]);
  });

  it("is empty exactly for the lifts the lifter can do", () => {
    for (const lift of LIFT_CATALOG) {
      expect([lift.name, missingEquipment(lift.name, OWNER).length === 0]).toEqual([lift.name, isLiftDoable(lift.name, OWNER)]);
    }
    expect(missingEquipment("My Own Lift", [])).toEqual([]);
  });
});

describe("isLiftDoable (#2286)", () => {
  it("counts every lift doable when the lifter hasn't saved a list", () => {
    for (const lift of LIFT_CATALOG) expect(isLiftDoable(lift.name, undefined)).toBe(true);
  });

  it("counts nothing but bodyweight lifts doable with an empty list", () => {
    expect(isLiftDoable("Reverse Lunge", [])).toBe(true);
    expect(isLiftDoable("Back Squat", [])).toBe(false);
  });

  it("treats an adjustable bench as a flat bench", () => {
    expect(isLiftDoable("Hip Thrust", ["barbell", "adjustable-bench"])).toBe(true);
    expect(isLiftDoable("Hip Thrust", ["barbell"])).toBe(false);
  });

  it("treats a dual cable as a single cable stack", () => {
    expect(isLiftDoable("Cable Row", ["cable-dual"])).toBe(true);
    expect(isLiftDoable("Cable Row", ["dumbbells"])).toBe(false);
  });

  it("needs only one of a lift's setups", () => {
    expect(isLiftDoable("Lat Pulldown", ["lat-pulldown-machine"])).toBe(true);
    expect(isLiftDoable("Lat Pulldown", ["cable-single"])).toBe(true);
    expect(isLiftDoable("Lat Pulldown", ["pull-up-bar"])).toBe(false);
  });

  it("reads a lift by any of its names", () => {
    expect(isLiftDoable("Squat", OWNER)).toBe(true);
    expect(isLiftDoable("db-row", OWNER)).toBe(false);
  });

  it("counts a custom lift and a complex as doable, having no setups on record", () => {
    expect(isLiftDoable("My Own Lift", [])).toBe(true);
    expect(isLiftDoable(complexLift("javorek-1"), [])).toBe(true);
  });

  it("marks exactly the proposal's list not doable for the owner's setup", () => {
    const notDoable = LIFT_CATALOG.filter((l) => !isLiftDoable(l.name, OWNER)).map((l) => l.name);
    expect(notDoable.sort()).toEqual(
      [
        "Goblet Squat",
        "Dumbbell Lunge",
        "Kettlebell Swing",
        "Incline Dumbbell Press",
        "Dumbbell Bench Press",
        "Dumbbell Row",
        "Arnold Press",
        "Incline Dumbbell Curl",
        "Chest-Supported Row",
        "Farmer's Carry",
        "Battle Ropes",
        "Medicine Ball Rotational Throw",
        "Leg Curl",
        "Seated Calf Raise",
      ].sort(),
    );
  });
});

describe("suggestSwaps (#2286)", () => {
  it("offers only doable lifts that share a primary muscle, never the lift itself", () => {
    for (const lift of ["Leg Curl", "Dumbbell Row"]) {
      const swaps = suggestSwaps(lift, OWNER);
      expect(swaps.length).toBeGreaterThan(0);
      const primary = LIFT_CATALOG.find((l) => l.name === lift)?.muscles.primary ?? [];
      expect(primary.length).toBeGreaterThan(0);
      for (const swap of swaps) {
        expect(swap.name).not.toBe(lift);
        expect(isLiftDoable(swap.name, OWNER)).toBe(true);
        expect(swap.muscles.primary.some((m) => primary.includes(m))).toBe(true);
      }
    }
  });

  it("puts a horizontal pull first for Dumbbell Row", () => {
    const [first] = suggestSwaps("Dumbbell Row", OWNER);
    expect(first?.movementProfile.patterns).toEqual(expect.arrayContaining(["pull", "horizontal"]));
    expect(first?.name).toBe("Cable Row");
  });

  it("puts the closest hamstring lifts first for Leg Curl", () => {
    expect(suggestSwaps("Leg Curl", OWNER).slice(0, 2).map((l) => l.name)).toEqual(["Nordic Hamstring Curl", "Good Morning"]);
  });

  it("returns nothing for a name that isn't a catalog lift", () => {
    expect(suggestSwaps("My Own Lift", OWNER)).toEqual([]);
  });
});
