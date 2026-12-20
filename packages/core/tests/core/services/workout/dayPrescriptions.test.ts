import type { LastSetPlan } from "@lifting-logbook/types";
import type { LiftOverride } from "@src/core/models/LiftOverride";
import {
  plannedLiftRows,
  resolveDayPrescriptions,
} from "@src/core/services/workout/dayPrescriptions";

// A day's rows; each names its lift and a rep target that tells the rows apart.
const squat = { lift: "Squat", reps: 5 };
const bench = { lift: "Bench Press", reps: 8 };
const deadlift = { lift: "Deadlift", reps: 3 };
const dayRows = [squat, bench, deadlift];

const replace = (lift: string, replacedBy: string): LiftOverride => ({
  lift,
  action: "replace",
  replacedBy,
});

describe("plannedLiftRows — the page rule", () => {
  it("gives a lift in its own slot its own row", () => {
    expect(plannedLiftRows(dayRows, [{ lift: "Bench Press" }, { lift: "Squat" }])).toEqual([
      bench,
      squat,
    ]);
  });

  it("gives a replacement the row of the slot it replaces (#1014)", () => {
    expect(plannedLiftRows(dayRows, [{ lift: "Dips", replaces: "Bench Press" }])).toEqual([bench]);
  });

  it("gives a lift the day doesn't prescribe no row, keeping index alignment", () => {
    expect(
      plannedLiftRows(dayRows, [{ lift: "Curl" }, { lift: "Squat" }, { lift: "Row", replaces: "Curl" }]),
    ).toEqual([undefined, squat, undefined]);
  });

  it("gives each occurrence of a lift the day repeats its own row (#1027)", () => {
    const second = { lift: "Squat", reps: 1 };
    expect(
      plannedLiftRows([squat, bench, second], [{ lift: "Squat" }, { lift: "Bench Press" }, { lift: "Squat", occurrence: 1 }]),
    ).toEqual([squat, bench, second]);
  });

  it("gives an occurrence its own row once an earlier one is removed (#1637)", () => {
    const second = { lift: "Squat", reps: 1 };
    expect(plannedLiftRows([squat, bench, second], [{ lift: "Bench Press" }, { lift: "Squat", occurrence: 1 }])).toEqual([
      bench,
      second,
    ]);
  });

  it("matches a swapped repeated slot's occurrences to the slot's rows (#1027)", () => {
    const second = { lift: "Squat", reps: 1 };
    expect(
      plannedLiftRows(
        [squat, second],
        [
          { lift: "Front Squat", replaces: "Squat" },
          { lift: "Front Squat", occurrence: 1, replaces: "Squat", replacesOccurrence: 1 },
        ],
      ),
    ).toEqual([squat, second]);
  });

  it("gives an occurrence past the day's rows for its lift no row", () => {
    expect(plannedLiftRows(dayRows, [{ lift: "Squat" }, { lift: "Squat", occurrence: 1 }])).toEqual([squat, undefined]);
  });

  it("gives an added lift no row, even one the day plans (#1026)", () => {
    expect(plannedLiftRows(dayRows, [{ lift: "Squat", added: true }])).toEqual([undefined]);
  });
});

describe("resolveDayPrescriptions", () => {
  it("lists every spec lift in the day's order, a repeated one twice, with no overrides (#1027)", () => {
    const second = { lift: "Squat", reps: 1 };
    const { planned, rowByStoredLift } = resolveDayPrescriptions([squat, bench, second], []);
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Bench Press" }, { lift: "Squat", occurrence: 1 }]);
    // Progression follows a repeated lift's first occurrence.
    expect(rowByStoredLift).toEqual(new Map([["Squat", squat], ["Bench Press", bench]]));
  });

  it("swaps one occurrence of a repeated lift, and each occurrence keeps its own slot's row (#1637)", () => {
    const second = { lift: "Squat", reps: 1 };
    const one = resolveDayPrescriptions([squat, second], [{ ...replace("Squat", "Front Squat"), occurrence: 1 }]);
    expect(one.planned).toEqual([{ lift: "Squat" }, { lift: "Front Squat", replaces: "Squat", replacesOccurrence: 1 }]);
    expect(plannedLiftRows([squat, second], one.planned)).toEqual([squat, second]);

    const both = resolveDayPrescriptions(
      [squat, second],
      [replace("Squat", "Front Squat"), { ...replace("Squat", "Front Squat"), occurrence: 1 }],
    );
    expect(both.planned).toEqual([
      { lift: "Front Squat", replaces: "Squat" },
      { lift: "Front Squat", occurrence: 1, replaces: "Squat", replacesOccurrence: 1 },
    ]);
    expect(plannedLiftRows([squat, second], both.planned)).toEqual([squat, second]);
    // Progression follows the first occurrence.
    expect(both.rowByStoredLift.get("Front Squat")).toBe(squat);
  });

  it("progresses a lift a swap duplicates by its own slot's row, not the swapped slot's (#1109)", () => {
    const frontSquat = { lift: "Front Squat", reps: 8 };
    const { planned, rowByStoredLift } = resolveDayPrescriptions(
      [frontSquat, squat],
      [replace("Front Squat", "Squat")],
    );
    expect(planned).toEqual([{ lift: "Squat", occurrence: 1, replaces: "Front Squat" }, { lift: "Squat" }]);
    expect(rowByStoredLift.get("Squat")).toBe(squat);
  });

  it("returns the overrides as applyLiftOverrides applies them", () => {
    const { planned, renamed, removed } = resolveDayPrescriptions(dayRows, [
      replace("Squat", "Front Squat"),
      { lift: "Deadlift", action: "remove" },
      { lift: "Curl", action: "add" },
    ]);
    expect(planned).toEqual([
      { lift: "Front Squat", replaces: "Squat" },
      { lift: "Bench Press" },
      { lift: "Curl", added: true },
    ]);
    expect([...renamed]).toEqual([
      ["0:Squat", { from: { lift: "Squat", occurrence: 0 }, to: { lift: "Front Squat", occurrence: 0 } }],
    ]);
    expect([...removed]).toEqual([["0:Deadlift", { lift: "Deadlift", occurrence: 0 }]]);
  });

  it("gives a replacement its slot's row, through a chain of swaps", () => {
    const { rowByStoredLift } = resolveDayPrescriptions(dayRows, [
      replace("Squat", "Front Squat"),
      replace("Front Squat", "Box Squat"),
    ]);
    expect(rowByStoredLift.get("Box Squat")).toBe(squat);
  });

  it("gives sets under a slot's earlier names the slot's row", () => {
    const { rowByStoredLift } = resolveDayPrescriptions(dayRows, [
      replace("Squat", "Front Squat"),
      replace("Front Squat", "Box Squat"),
    ]);
    expect(rowByStoredLift.get("Squat")).toBe(squat);
    expect(rowByStoredLift.get("Front Squat")).toBe(squat);
  });

  it("keeps a removed spec lift's own row", () => {
    const { rowByStoredLift } = resolveDayPrescriptions(dayRows, [{ lift: "Deadlift", action: "remove" }]);
    expect(rowByStoredLift.get("Deadlift")).toBe(deadlift);
  });

  it("gives an added lift, and a lift swapped into its slot, no row (#1026)", () => {
    const { rowByStoredLift } = resolveDayPrescriptions(dayRows, [
      { lift: "Curl", action: "add" },
      replace("Curl", "Hammer Curl"),
    ]);
    expect(rowByStoredLift.has("Curl")).toBe(false);
    expect(rowByStoredLift.has("Hammer Curl")).toBe(false);
  });

  it("plans nothing and prescribes nothing for a day with no rows", () => {
    const { planned, rowByStoredLift } = resolveDayPrescriptions([], [replace("Squat", "Front Squat")]);
    expect(planned).toEqual([]);
    expect(rowByStoredLift.size).toBe(0);
  });
});

// A day's rows with one group letter are a superset or circuit (#1739).
describe("resolveDayPrescriptions — groups", () => {
  const grouped = [{ ...squat, group: "A" }, { ...bench, group: "A" }, { ...deadlift, group: null }];

  it("gives each planned lift its row's group, and none to a row in no group", () => {
    expect(resolveDayPrescriptions(grouped, []).planned).toEqual([
      { lift: "Squat", group: "A" },
      { lift: "Bench Press", group: "A" },
      { lift: "Deadlift" },
    ]);
  });

  it("keeps a swapped-in lift in its slot's group, and puts an added lift in none", () => {
    const { planned } = resolveDayPrescriptions(grouped, [
      replace("Bench Press", "Incline Bench Press"),
      { lift: "Curl", action: "add" },
    ]);
    expect(planned).toEqual([
      { lift: "Squat", group: "A" },
      { lift: "Incline Bench Press", replaces: "Bench Press", group: "A" },
      { lift: "Deadlift" },
      { lift: "Curl", added: true },
    ]);
  });

  it("drops a group a remove leaves with one member, and keeps a circuit it leaves with two", () => {
    const superset = resolveDayPrescriptions(grouped, [{ lift: "Bench Press", action: "remove" }]);
    expect(superset.planned).toEqual([{ lift: "Squat" }, { lift: "Deadlift" }]);

    const circuit = [...grouped.slice(0, 2), { ...deadlift, group: "A" }];
    const two = resolveDayPrescriptions(circuit, [{ lift: "Bench Press", action: "remove" }]);
    expect(two.planned).toEqual([{ lift: "Squat", group: "A" }, { lift: "Deadlift", group: "A" }]);
  });

  it("drops a group a Combine leaves with one member", () => {
    // Bench Press's slot swapped to Squat lists Squat twice; Combine keeps the lift's own slot.
    const { planned } = resolveDayPrescriptions(grouped, [
      replace("Bench Press", "Squat"),
      { lift: "Squat", action: "combine" },
    ]);
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Deadlift" }]);
  });
});

// A group's timing (#2064) goes with the group.
describe("resolveDayPrescriptions — group timings", () => {
  const cap = { kind: "cap" as const, seconds: 900 };
  const timed = [{ ...squat, group: "A", groupTiming: cap }, { ...bench, group: "A", groupTiming: cap }, { ...deadlift, group: null }];

  it("gives each member of a timed group its timing, and a swapped-in lift its slot's", () => {
    const { planned } = resolveDayPrescriptions(timed, [replace("Bench Press", "Incline Bench Press")]);
    expect(planned).toEqual([
      { lift: "Squat", group: "A", groupTiming: cap },
      { lift: "Incline Bench Press", replaces: "Bench Press", group: "A", groupTiming: cap },
      { lift: "Deadlift" },
    ]);
  });

  it("drops the timing with a group a remove leaves with one member", () => {
    const { planned } = resolveDayPrescriptions(timed, [{ lift: "Bench Press", action: "remove" }]);
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Deadlift" }]);
  });
});

// A row's plan for its last working set (#1740) goes with its slot, as its group does.
describe("resolveDayPrescriptions — last-set plans", () => {
  const drop: LastSetPlan = { style: "drop", stages: 2, reps: null, dropPct: 20, rule: "first" };
  const rows = [{ ...squat, lastSet: drop }, { ...bench, lastSet: null }, deadlift];

  it("gives each planned lift its row's plan, and none to a row without one", () => {
    expect(resolveDayPrescriptions(rows, []).planned).toEqual([
      { lift: "Squat", lastSet: drop },
      { lift: "Bench Press" },
      { lift: "Deadlift" },
    ]);
  });

  it("keeps a swapped-in lift on its slot's plan, and gives an added lift none", () => {
    const { planned } = resolveDayPrescriptions(rows, [replace("Squat", "Front Squat"), { lift: "Curl", action: "add" }]);
    expect(planned).toEqual([
      { lift: "Front Squat", replaces: "Squat", lastSet: drop },
      { lift: "Bench Press" },
      { lift: "Deadlift" },
      { lift: "Curl", added: true },
    ]);
  });
});
