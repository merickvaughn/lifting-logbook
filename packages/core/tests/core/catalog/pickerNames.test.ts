import { LIFT_NAMES } from "@lifting-logbook/types/values";
import { LIFT_CATALOG, PICKER_LIFT_NAMES, liftIdFor } from "../../../src/catalog";

describe("PICKER_LIFT_NAMES (#2117)", () => {
  const ids = PICKER_LIFT_NAMES.map(liftIdFor);

  it("names every catalog lift", () => {
    expect([...new Set(ids)].sort()).toEqual(LIFT_CATALOG.map((lift) => lift.id).sort());
  });

  it("names each catalog lift once", () => {
    expect(ids).toHaveLength(new Set(ids).size);
  });

  it("starts with the preset names, in order", () => {
    expect(PICKER_LIFT_NAMES.slice(0, LIFT_NAMES.length)).toEqual([...LIFT_NAMES]);
  });

  it.each(["Thruster", "Clean and Press", "Front Squat", "Power Clean"])("offers %s", (name) => {
    expect(PICKER_LIFT_NAMES).toContain(name);
  });
});
