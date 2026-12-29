import {
  LIFT_CATALOG,
  TrainingMax,
  currentMaxLookup,
  isSameLift,
  liftIdFor,
  lookupByLift,
  validateTrainingMaxImport,
} from "@src/core";

describe("liftIdFor (#1118)", () => {
  it.each([
    ["Bench Press", "bench-press"],
    ["Bench P.", "bench-press"],
    ["bench-press", "bench-press"],
    // The names that differ between the slot map and the catalog.
    ["Squat", "back-squat"],
    ["Back Squat", "back-squat"],
    ["back-squat", "back-squat"],
    ["Cable Curls", "cable-curl"],
    ["Cable Curl", "cable-curl"],
    ["Face Pulls", "face-pull"],
    ["Face Pull", "face-pull"],
    ["Lateral Raise", "lateral-raise"],
    // #2845: the cable raise is its own lift; the plain spellings stay on Lateral Raise.
    ["Cable Lateral Raise", "cable-lateral-raise"],
    ["Cable Lat Raise", "cable-lateral-raise"],
    ["C. Lat Raise", "cable-lateral-raise"],
    ["Lat Raise", "lateral-raise"],
    ["Lateral Raises", "lateral-raise"],
    ["Dips", "dip"],
    ["Dip", "dip"],
    // A preset name that is a per-entry alias.
    ["Calf Raises", "calf-raise"],
    // #1499: the 2026 sheet's name is its own lift, not Cable Curl ("CBL Curls").
    ["Wide-Grip CBL Curls", "wide-grip-cable-curl"],
    ["Wide-Grip Cable Curl", "wide-grip-cable-curl"],
    ["CBL Curls", "cable-curl"],
    // #1555: the 2020–2021 complexes' lifts, which were custom lifts until they joined the catalog.
    ["Power Clean", "power-clean"],
    ["Good Morning", "good-morning"],
    // #2058: Javorek's Barbell Complex 1.
    ["High-pull Snatch", "high-pull-snatch"],
    // #1559: the LG_Modified sheet's names, from the production non-catalog lift review.
    ["Spider Curls", "spider-curl"],
    ["Spider Curl", "spider-curl"],
    ["Reverse Lunge", "reverse-lunge"],
    ["Incline Bench P.", "incline-bench-press"],
    // #1824: the built-in 10×10's dumbbell lifts, each its own lift.
    ["Dumbbell Bench Press", "dumbbell-bench-press"],
    ["Dumbbell Lunge", "dumbbell-lunge"],
    // #2078: a thruster by its name or with its implement, and battle ropes.
    ["Thruster", "thruster"],
    ["Barbell Thruster", "thruster"],
    ["Battle Ropes", "battle-ropes"],
    // #2117: a clean and press by its name or either alias.
    ["Clean and Press", "clean-and-press"],
    ["Clean & Press", "clean-and-press"],
    ["Barbell Clean and Press", "clean-and-press"],
    // #2137: the abbreviations lifters type.
    ["RDL", "romanian-deadlift"],
    ["OHP", "overhead-press"],
    // #3066: the owner's sheet abbreviation, from its activation column.
    ["S. Pulldown", "straight-arm-pulldown"],
    // #2298: the strength-quality lifts, by name and by every alias.
    ["Cable Woodchop", "cable-woodchop"],
    ["Woodchop", "cable-woodchop"],
    ["Cable Chop", "cable-woodchop"],
    ["Pallof Press", "pallof-press"],
    ["Landmine Rotation", "landmine-rotation"],
    ["Landmine Press", "landmine-press"],
    ["Medicine Ball Rotational Throw", "med-ball-rotational-throw"],
    ["Med Ball Rotational Throw", "med-ball-rotational-throw"],
    ["Jump Squat", "jump-squat"],
    ["Squat Jump", "jump-squat"],
    ["Broad Jump", "broad-jump"],
    ["Standing Long Jump", "broad-jump"],
    ["Jump Shrug", "jump-shrug"],
    ["Plyometric Push-up", "plyometric-push-up"],
    ["Clap Push-up", "plyometric-push-up"],
    ["Isometric Mid-Thigh Pull", "isometric-mid-thigh-pull"],
    ["IMTP", "isometric-mid-thigh-pull"],
    ["Nordic Hamstring Curl", "nordic-hamstring-curl"],
    ["Nordic Curl", "nordic-hamstring-curl"],
    ["Copenhagen Adduction", "copenhagen-adduction"],
    ["Copenhagen Plank", "copenhagen-adduction"],
    ["Plank", "plank"],
    ["Push-up", "push-up"],
    ["Push-ups", "push-up"],
    ["Inverted Row", "inverted-row"],
    ["Dead Hang", "dead-hang"],
    ["Barbell Hold", "barbell-hold"],
    ["Rack Hold", "barbell-hold"],
    ["Bulgarian Split Squat", "bulgarian-split-squat"],
    ["Rear-Foot-Elevated Split Squat", "bulgarian-split-squat"],
    ["Single-Leg Romanian Deadlift", "single-leg-rdl"],
    ["Single-Leg RDL", "single-leg-rdl"],
    ["Suitcase Carry", "suitcase-carry"],
    // #2273: the Forearms focus area's accessories.
    ["Wrist Curl", "wrist-curl"],
    ["Reverse Wrist Curl", "reverse-wrist-curl"],
    // #2678: the rotational lifts for sport-specific focus, by name and by every alias.
    ["Cable Woodchopper", "cable-woodchop"],
    ["Woodchopper", "cable-woodchop"],
    ["Low-to-High Cable Lift", "low-to-high-cable-lift"],
    ["Cable Lift", "low-to-high-cable-lift"],
    ["Low-to-High Woodchop", "low-to-high-cable-lift"],
    ["Low-to-High Cable Woodchop", "low-to-high-cable-lift"],
    ["Landmine Rotational Press", "landmine-rotational-press"],
    ["Landmine Rotational Push Press", "landmine-rotational-press"],
    ["Rotational Landmine Press", "landmine-rotational-press"],
    ["Landmine Anti-Rotation Press", "landmine-anti-rotation-press"],
    ["Landmine Pallof Press", "landmine-anti-rotation-press"],
  ])("resolves %s to %s", (name, id) => {
    expect(liftIdFor(name)).toBe(id);
  });

  it("resolves every catalog lift's name and id to that id", () => {
    for (const lift of LIFT_CATALOG) {
      expect(liftIdFor(lift.name)).toBe(lift.id);
      expect(liftIdFor(lift.id)).toBe(lift.id);
    }
  });

  it("passes through a custom lift or an unknown name", () => {
    expect(liftIdFor("Drag Curls")).toBe("Drag Curls");
    expect(liftIdFor("11111111-1111-1111-1111-111111111111")).toBe(
      "11111111-1111-1111-1111-111111111111",
    );
  });

  it("is not fooled by an Object.prototype member", () => {
    expect(liftIdFor("toString")).toBe("toString");
    expect(liftIdFor("__proto__")).toBe("__proto__");
  });
});

describe("isSameLift (#1118)", () => {
  it("matches two spellings of one lift", () => {
    expect(isSameLift("Bench P.", "bench-press")).toBe(true);
    expect(isSameLift("Squat", "Back Squat")).toBe(true);
  });

  it("keeps a substitute, which is its own catalog lift, apart from the lift it replaces", () => {
    expect(isSameLift("Romanian Deadlift", "Deadlift")).toBe(false);
  });

  it("treats OH Press-HV as Overhead Press: a high-volume slot of the same lift (#1140)", () => {
    expect(isSameLift("OH Press", "OH Press-HV")).toBe(true);
    expect(isSameLift("OH Press-HV", "overhead-press")).toBe(true);
  });
});

describe("lookupByLift (#1118)", () => {
  const lookup = lookupByLift([
    ["Lateral Raises", 1],
    ["Lateral Raise", 2],
    ["Bench Press", 3],
    ["Bench Press", 4],
  ]);

  it("prefers the exact name, so two spellings planned as slots keep their own rows", () => {
    expect(lookup("Lateral Raises")).toBe(1);
    expect(lookup("Lateral Raise")).toBe(2);
  });

  it("falls back to the first entry for the same lift", () => {
    expect(lookup("lateral-raise")).toBe(1);
    expect(lookup("bench-press")).toBe(3);
  });

  it("misses a lift it has no entry for", () => {
    expect(lookup("Deadlift")).toBeUndefined();
  });
});

describe("currentMaxLookup (#1118)", () => {
  const max = (lift: string, weight: number, dateUpdated = "2025-12-29") => ({ lift, weight, dateUpdated });
  const weightFor = (rows: ReturnType<typeof max>[], name: string) => currentMaxLookup(rows)(name)?.weight;

  it("finds a max stored by id from the program's name", () => {
    expect(weightFor([max("bench-press", 200)], "Bench Press")).toBe(200);
  });

  it("finds the max a real import of Bench P. stores", () => {
    const rows: TrainingMax[] = [{ lift: "Bench P." as TrainingMax["lift"], weight: 200, dateUpdated: new Date("2025-12-29") }];
    const { valid, errors } = validateTrainingMaxImport(rows);
    expect(errors).toEqual([]);
    expect(valid[0]?.lift).toBe("bench-press");
    expect(currentMaxLookup(valid)("Bench Press")?.weight).toBe(200);
  });

  // #1559: LG_Modified's incline slot is spelled "Incline Bench P.", and the lifter's max is
  // stored under the catalog name. Before the alias the slot found no max at all.
  it("finds an Incline Bench Press max from the program's Incline Bench P. slot", () => {
    expect(weightFor([max("Incline Bench Press", 132.5)], "Incline Bench P.")).toBe(132.5);
  });

  it("takes the more recent of the exact row and the id row, in either order", () => {
    const older = max("Bench Press", 225, "2025-01-01");
    const newer = max("bench-press", 200);
    expect(weightFor([older, newer], "Bench Press")).toBe(200);
    expect(weightFor([newer, older], "Bench Press")).toBe(200);
  });

  it("keeps an exact row that is newer than the id row", () => {
    expect(weightFor([max("bench-press", 200, "2025-01-01"), max("Bench Press", 225)], "Bench Press")).toBe(225);
  });

  it("gives a day's tie to the exact row, in either order", () => {
    const exact = max("Bench Press", 225);
    const stored = max("bench-press", 200);
    expect(weightFor([exact, stored], "Bench Press")).toBe(225);
    expect(weightFor([stored, exact], "Bench Press")).toBe(225);
  });

  it("compares by day, so a time of day can't decide it", () => {
    const exact = { lift: "Bench Press", weight: 225, dateUpdated: new Date("2025-12-29T01:00:00Z") };
    const stored = { lift: "bench-press", weight: 200, dateUpdated: new Date("2025-12-29T23:00:00Z") };
    expect(currentMaxLookup([exact, stored])("Bench Press")?.weight).toBe(225);
  });

  it("keeps two slots' own maxes when a program plans both spellings", () => {
    const rows = [max("Lateral Raises", 12.5, "2025-01-01"), max("Lateral Raise", 25)];
    expect(weightFor(rows, "Lateral Raises")).toBe(12.5);
    expect(weightFor(rows, "Lateral Raise")).toBe(25);
  });

  it("falls back to another spelling when there is no exact or id row, independent of row order", () => {
    const rows = [max("Back Squat", 300, "2025-01-01"), max("Squat", 315)];
    expect(weightFor([max("Back Squat", 300)], "Squat")).toBe(300);
    expect(weightFor(rows, "back-squat")).toBe(315);
    expect(weightFor([...rows].reverse(), "back-squat")).toBe(315);

    const tied = [max("Back Squat", 300), max("Squat", 315)];
    expect(weightFor(tied, "back-squat")).toBe(300);
    expect(weightFor([...tied].reverse(), "back-squat")).toBe(300);
  });

  it("reads a stored overhead-press max for both OH Press and OH Press-HV", () => {
    const rows = [max("overhead-press", 115)];
    expect(weightFor(rows, "OH Press")).toBe(115);
    expect(weightFor(rows, "OH Press-HV")).toBe(115);
  });

  it("misses a lift with no row", () => {
    expect(weightFor([max("Squat", 315)], "Deadlift")).toBeUndefined();
  });
});
