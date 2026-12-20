import { EMPTY_BAR, atLeastEmptyBar, complexLift, convertWeight, isBarbellLift } from "../../../src";

describe("the empty bar (#2094)", () => {
  it("is 45 lb, or 20 kg", () => {
    expect(EMPTY_BAR).toEqual({ lbs: 45, kg: 20 });
  });

  it("raises a lighter weight to the bar in the lifter's unit, in lbs", () => {
    expect(atLeastEmptyBar(25, "lbs")).toBe(45);
    expect(atLeastEmptyBar(25, "kg")).toBe(convertWeight(20, "kg", "lbs"));
  });

  it("keeps a weight at or over the bar, and 0, which plans nothing", () => {
    expect(atLeastEmptyBar(45, "lbs")).toBe(45);
    expect(atLeastEmptyBar(95, "kg")).toBe(95);
    expect(atLeastEmptyBar(0, "lbs")).toBe(0);
  });

  it("knows a barbell lift by any of its names, and any complex", () => {
    expect(isBarbellLift("Back Squat")).toBe(true);
    expect(isBarbellLift("Squat")).toBe(true);
    expect(isBarbellLift("back-squat")).toBe(true);
    expect(isBarbellLift(complexLift("javorek-1"))).toBe(true);
  });

  it.each(["Dumbbell Bench Press", "Goblet Squat", "Chin-up", "Dip", "Lat Pulldown", "Skull Crusher", "My Own Lift"])(
    "does not count %s",
    (lift) => {
      expect(isBarbellLift(lift)).toBe(false);
    },
  );
});
