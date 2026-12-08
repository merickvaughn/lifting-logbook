import { applyDayGroups } from "@src/core/services/workout/dayGroups";
import type { PlannedLift } from "@src/core/services/workout/applyLiftOverrides";

/** Each planned lift with its group and the program-day group it comes from, or none. */
const groupsOf = (planned: PlannedLift[]) => planned.map((l) => [l.lift, l.group, l.dayGroupId]);

const pushPull = { id: "g1", lifts: [{ lift: "Bench Press" }, { lift: "Barbell Row" }] };

describe("applyDayGroups (#1743)", () => {
  it("letters the members a day has, and leaves the other lifts alone", () => {
    const planned = [{ lift: "Bench Press" }, { lift: "Squat" }, { lift: "Barbell Row" }];
    expect(groupsOf(applyDayGroups(planned, [pushPull]))).toEqual([
      ["Bench Press", "A", "g1"],
      ["Squat", undefined, undefined],
      ["Barbell Row", "A", "g1"],
    ]);
  });

  it("matches two spellings of one lift as one", () => {
    const planned = [{ lift: "Back Squat" }, { lift: "Barbell Row" }];
    const group = { id: "g1", lifts: [{ lift: "Squat" }, { lift: "Barbell Row" }] };
    expect(groupsOf(applyDayGroups(planned, [group]))).toEqual([
      ["Back Squat", "A", "g1"],
      ["Barbell Row", "A", "g1"],
    ]);
  });

  it("drops a group with fewer than two members on the day, as after a swap or a remove", () => {
    // Bench Press swapped for Dips: the member isn't there, so Barbell Row alone is no group.
    const planned = [{ lift: "Dips", replaces: "Bench Press" }, { lift: "Barbell Row" }];
    expect(groupsOf(applyDayGroups(planned, [pushPull]))).toEqual([
      ["Dips", undefined, undefined],
      ["Barbell Row", undefined, undefined],
    ]);
  });

  it("applies to the members that are there when at least two are", () => {
    const circuit = { id: "g1", lifts: [{ lift: "Dips" }, { lift: "Face Pull" }, { lift: "Hammer Curl" }] };
    const planned = [{ lift: "Dips" }, { lift: "Hammer Curl" }];
    expect(groupsOf(applyDayGroups(planned, [circuit]))).toEqual([
      ["Dips", "A", "g1"],
      ["Hammer Curl", "A", "g1"],
    ]);
  });

  it("takes a letter no row group on the day uses, and leaves a row group's lift in it", () => {
    const planned: PlannedLift[] = [
      { lift: "Squat", group: "A" },
      { lift: "Leg Curl", group: "A" },
      { lift: "Bench Press" },
      { lift: "Barbell Row" },
    ];
    expect(groupsOf(applyDayGroups(planned, [pushPull]))).toEqual([
      ["Squat", "A", undefined],
      ["Leg Curl", "A", undefined],
      ["Bench Press", "B", "g1"],
      ["Barbell Row", "B", "g1"],
    ]);
    // A member in a row group stays there, and the program-day group goes without it.
    const rowGrouped: PlannedLift[] = [{ lift: "Bench Press", group: "A" }, { lift: "Squat", group: "A" }, { lift: "Barbell Row" }];
    expect(groupsOf(applyDayGroups(rowGrouped, [pushPull]))).toEqual([
      ["Bench Press", "A", undefined],
      ["Squat", "A", undefined],
      ["Barbell Row", undefined, undefined],
    ]);
  });

  it("gives each group its own letter, in the order given, and a lift to the first group that names it", () => {
    const planned = [{ lift: "Bench Press" }, { lift: "Barbell Row" }, { lift: "Dips" }, { lift: "Chin-up" }];
    const second = { id: "g2", lifts: [{ lift: "Dips" }, { lift: "Chin-up" }, { lift: "Barbell Row" }] };
    expect(groupsOf(applyDayGroups(planned, [pushPull, second]))).toEqual([
      ["Bench Press", "A", "g1"],
      ["Barbell Row", "A", "g1"],
      ["Dips", "B", "g2"],
      ["Chin-up", "B", "g2"],
    ]);
  });

  it("pairs the occurrence a member names on a day that plans the lift twice", () => {
    const planned = [{ lift: "Bench Press" }, { lift: "Barbell Row" }, { lift: "Bench Press", occurrence: 1 }];
    const backOff = { id: "g1", lifts: [{ lift: "Bench Press", occurrence: 1 }, { lift: "Barbell Row" }] };
    expect(groupsOf(applyDayGroups(planned, [backOff]))).toEqual([
      ["Bench Press", undefined, undefined],
      ["Barbell Row", "A", "g1"],
      ["Bench Press", "A", "g1"],
    ]);
  });

  it("resolves lifts with the key it is given, such as a custom lift's id for its name", () => {
    const ids: Record<string, string> = { "Zercher Lunge": "custom-1", "custom-1": "custom-1" };
    const planned = [{ lift: "Zercher Lunge" }, { lift: "Barbell Row" }];
    const group = { id: "g1", lifts: [{ lift: "custom-1" }, { lift: "Barbell Row" }] };
    expect(groupsOf(applyDayGroups(planned, [group], (lift) => ids[lift] ?? lift))).toEqual([
      ["Zercher Lunge", "A", "g1"],
      ["Barbell Row", "A", "g1"],
    ]);
  });
});
