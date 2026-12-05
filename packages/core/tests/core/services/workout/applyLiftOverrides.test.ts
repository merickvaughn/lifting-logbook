import type { LiftOverride } from "@src/core/models/LiftOverride";
import {
  applyLiftOverrides,
  nextAddOccurrence,
  type PlannedLift,
} from "@src/core/services/workout/applyLiftOverrides";

const lifts = ["Squat", "Bench Press", "Deadlift"];
const names = (planned: PlannedLift[]) => planned.map((p) => p.lift);

describe("applyLiftOverrides — the planned list", () => {
  it("returns spec lifts unchanged when no overrides", () => {
    const { planned, renamed, removed } = applyLiftOverrides(lifts, []);
    expect(planned).toEqual(lifts.map((lift) => ({ lift })));
    expect(renamed.size).toBe(0);
    expect(removed.size).toBe(0);
  });

  it("remove — drops the target lift", () => {
    const o: LiftOverride[] = [{ lift: "Bench Press", action: "remove" }];
    expect(names(applyLiftOverrides(lifts, o).planned)).toEqual(["Squat", "Deadlift"]);
  });

  it("remove — no-op on the plan when the lift is not in it", () => {
    const o: LiftOverride[] = [{ lift: "Overhead Press", action: "remove" }];
    expect(names(applyLiftOverrides(lifts, o).planned)).toEqual(lifts);
  });

  it("replace — swaps in place, and the replacement records the slot it took (#1014)", () => {
    const o: LiftOverride[] = [{ lift: "Bench Press", action: "replace", replacedBy: "Dips" }];
    expect(applyLiftOverrides(lifts, o).planned).toEqual([
      { lift: "Squat" },
      { lift: "Dips", replaces: "Bench Press" },
      { lift: "Deadlift" },
    ]);
  });

  it("replace chain — follows back to the lift originally in the slot", () => {
    // Swapping the swap: the slot, and so its prescription, is still Squat's.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "replace", replacedBy: "Box Squat" },
    ];
    expect(applyLiftOverrides(lifts, o).planned[0]).toEqual({ lift: "Box Squat", replaces: "Squat" });
  });

  it("replace back to the slot’s own lift — leaves nothing to inherit", () => {
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "replace", replacedBy: "Squat" },
    ];
    expect(applyLiftOverrides(lifts, o).planned[0]).toEqual({ lift: "Squat" });
  });

  it("replace without replacedBy — no-op (invalid but defensively handled)", () => {
    const o: LiftOverride[] = [{ lift: "Bench Press", action: "replace" }];
    const { planned, renamed } = applyLiftOverrides(lifts, o);
    expect(planned).toEqual(lifts.map((lift) => ({ lift })));
    expect(renamed.size).toBe(0);
  });

  it("add — appends a new lift, which fills no program slot", () => {
    const o: LiftOverride[] = [{ lift: "Chin-up", action: "add" }];
    const { planned } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual([...lifts, "Chin-up"]);
    // Marked added, so its sets hold the max (#1578).
    expect(planned[3]).toEqual({ lift: "Chin-up", added: true });
    expect(planned.slice(0, 3).some((l) => "added" in l)).toBe(false);
  });

  it("add — lists a lift that is already planned twice, and says so (#1109)", () => {
    const o: LiftOverride[] = [{ lift: "Squat", action: "add", occurrence: nextAddOccurrence(lifts, [], "Squat") }];
    const { planned, duplicates } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual([...lifts, "Squat"]);
    expect(duplicates).toEqual(["Squat"]);
  });

  it("add — one stored before #1109 (occurrence 0) still changes nothing for a planned lift", () => {
    // Rows written before the occurrence column, and snapshots taken before it, restore as
    // occurrence 0: they keep the meaning they were saved with.
    const o: LiftOverride[] = [{ lift: "Squat", action: "add" }];
    const { planned, duplicates } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual(lifts);
    expect(duplicates).toEqual([]);
  });

  it("add — of a removed spec lift restores its slot rather than appending a copy (#1109)", () => {
    const removed: LiftOverride[] = [{ lift: "Squat", action: "remove" }];
    const occurrence = nextAddOccurrence(lifts, removed, "Squat");
    expect(occurrence).toBe(0);
    // Saving the add replaces the remove (same kind), leaving the add alone.
    expect(names(applyLiftOverrides(lifts, [{ lift: "Squat", action: "add" }]).planned)).toEqual(lifts);
  });

  it("nextAddOccurrence — numbers an add past the plan and past every add already stored (#1109)", () => {
    expect(nextAddOccurrence(lifts, [], "Chin-up")).toBe(0);
    expect(nextAddOccurrence(lifts, [], "Squat")).toBe(1);
    const xyx: LiftOverride[] = [
      { lift: "Chin-up", action: "add" },
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
    ];
    expect(nextAddOccurrence(lifts, xyx, "Chin-up")).toBe(1);
  });

  it("add — of a spec lift swapped away survives a later re-save of the swap (#1109)", () => {
    const spec = ["Squat", "Bench Press"];
    const swapped: LiftOverride[] = [{ lift: "Squat", action: "replace", replacedBy: "Front Squat" }];
    const occurrence = nextAddOccurrence(spec, swapped, "Squat");
    expect(occurrence).toBe(1);
    // Re-saving a Squat replace re-creates it after the add.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "add", occurrence },
      { lift: "Squat", action: "replace", replacedBy: "Box Squat" },
    ];
    expect(names(applyLiftOverrides(spec, o).planned)).toEqual(["Box Squat", "Bench Press", "Box Squat"]);
  });

  it("a later add of a combined lift re-opens the question instead of being folded away (#1109)", () => {
    const answered: LiftOverride[] = [
      { lift: "Bench Press", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "combine" },
    ];
    const occurrence = nextAddOccurrence(lifts, answered, "Squat");
    expect(occurrence).toBe(2);
    const o: LiftOverride[] = [...answered, { lift: "Squat", action: "add", occurrence }];
    const { planned, duplicates, combined } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual(["Squat", "Squat", "Deadlift", "Squat"]);
    expect(duplicates).toEqual(["Squat"]);
    expect(combined.size).toBe(0);
  });

  it("no duplicate is reported for a lift the spec itself plans twice (#1109)", () => {
    expect(applyLiftOverrides(["Squat", "Bench Press", "Squat"], []).duplicates).toEqual([]);
  });

  it("a replace that duplicates a planned lift is reported (#1109)", () => {
    const o: LiftOverride[] = [{ lift: "Bench Press", action: "replace", replacedBy: "Squat" }];
    expect(applyLiftOverrides(lifts, o).duplicates).toEqual(["Squat"]);
  });

  it("combine — keeps the lift's own slot only and silences the advisory (#1109)", () => {
    const o: LiftOverride[] = [
      { lift: "Bench Press", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "combine" },
    ];
    const { planned, duplicates, combined } = applyLiftOverrides(lifts, o);
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Deadlift" }]);
    expect(duplicates).toEqual([]);
    expect([...combined]).toEqual(["Squat"]);
  });

  it("combine — a lift the spec plans twice keeps both its planned occurrences and folds only the extra (#1109)", () => {
    const twice = ["Squat", "Bench Press", "Squat"];
    const o: LiftOverride[] = [
      { lift: "Squat", action: "add", occurrence: 2 },
      { lift: "Squat", action: "combine" },
    ];
    const { planned, duplicates, combined } = applyLiftOverrides(twice, o);
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Bench Press" }, { lift: "Squat" }]);
    expect(duplicates).toEqual([]);
    expect([...combined]).toEqual(["Squat"]);
  });

  it("keep — leaves both occurrences and silences the advisory (#1109)", () => {
    const o: LiftOverride[] = [
      { lift: "Bench Press", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "keep" },
    ];
    const { planned, duplicates, combined } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual(["Squat", "Squat", "Deadlift"]);
    expect(duplicates).toEqual([]);
    expect(combined.size).toBe(0);
  });

  it("add X, replace X→Y, add X lists both Y and X (#1109)", () => {
    const o: LiftOverride[] = [
      { lift: "Chin-up", action: "add" },
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
      { lift: "Chin-up", action: "add", occurrence: 1 },
    ];
    expect(applyLiftOverrides(lifts, o).planned.slice(3)).toEqual([
      { lift: "Pull-up", replaces: "Chin-up", added: true },
      { lift: "Chin-up", added: true },
    ]);
  });

  it("combined — remove, replace, add applied in order", () => {
    const o: LiftOverride[] = [
      { lift: "Squat", action: "remove" },
      { lift: "Bench Press", action: "replace", replacedBy: "Dips" },
      { lift: "Chin-up", action: "add" },
    ];
    expect(applyLiftOverrides(lifts, o).planned).toEqual([
      { lift: "Dips", replaces: "Bench Press" },
      { lift: "Deadlift" },
      { lift: "Chin-up", added: true },
    ]);
  });

  it("depends on the order the overrides were made in", () => {
    // Reversed, the second swap runs before Front Squat is in the list and does
    // nothing — which is why the repositories must return overrides in creation
    // order.
    const o: LiftOverride[] = [
      { lift: "Front Squat", action: "replace", replacedBy: "Box Squat" },
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
    ];
    expect(applyLiftOverrides(lifts, o).planned[0]).toEqual({ lift: "Front Squat", replaces: "Squat" });
  });
});

describe("applyLiftOverrides — where logged sets belong", () => {
  it("regroups a replaced lift’s sets under its replacement", () => {
    const o: LiftOverride[] = [{ lift: "Squat", action: "replace", replacedBy: "Front Squat" }];
    const { renamed, removed } = applyLiftOverrides(lifts, o);
    expect(Object.fromEntries(renamed)).toEqual({ Squat: "Front Squat" });
    expect(removed.size).toBe(0);
  });

  it("regroups every earlier name of a slot under its current lift, through a chain", () => {
    // Sets logged as Squat before the first swap, and as Front Squat between the
    // two, both belong to the slot now shown as Box Squat.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "replace", replacedBy: "Box Squat" },
    ];
    expect(Object.fromEntries(applyLiftOverrides(lifts, o).renamed)).toEqual({
      Squat: "Box Squat",
      "Front Squat": "Box Squat",
    });
  });

  it("hides every earlier name of a slot that is then removed", () => {
    // Replace-then-remove used to resurrect the removed lift, carrying the
    // original lift's sets.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "remove" },
    ];
    const { planned, renamed, removed } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual(["Bench Press", "Deadlift"]);
    expect([...removed].sort()).toEqual(["Front Squat", "Squat"]);
    expect(renamed.size).toBe(0);
  });

  it("treats a lift swapped back to itself as unrenamed", () => {
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "replace", replacedBy: "Squat" },
    ];
    expect(Object.fromEntries(applyLiftOverrides(lifts, o).renamed)).toEqual({ "Front Squat": "Squat" });
  });

  it("still hides and regroups a lift that was logged ad hoc rather than planned", () => {
    // An unplanned lift reaches Manage Lifts from its logged sets; removing or
    // replacing it acts on those sets even though the plan has nothing to change.
    const removedAdHoc = applyLiftOverrides(lifts, [{ lift: "Chin-up", action: "remove" }]);
    expect([...removedAdHoc.removed]).toEqual(["Chin-up"]);

    const replacedAdHoc = applyLiftOverrides(lifts, [
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
    ]);
    expect(names(replacedAdHoc.planned)).toEqual(lifts);
    expect(Object.fromEntries(replacedAdHoc.renamed)).toEqual({ "Chin-up": "Pull-up" });
  });

  it("leaves names no override touched out of both maps", () => {
    const o: LiftOverride[] = [{ lift: "Bench Press", action: "remove" }];
    const { renamed, removed } = applyLiftOverrides(lifts, o);
    expect(renamed.has("Squat")).toBe(false);
    expect(removed.has("Squat")).toBe(false);
  });

  it("lets a lift the plan shows keep the sets stored under its own name", () => {
    // Squat's slot was swapped and removed, then Leg Press's slot became Squat.
    // A Squat set logged in that slot must show there, not vanish with the old
    // slot. Older Squat sets come along: overrides address a lift by name (#1109).
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "remove" },
      { lift: "Leg Press", action: "replace", replacedBy: "Squat" },
    ];
    const { planned, renamed, removed } = applyLiftOverrides([...lifts, "Leg Press"], o);
    expect(planned[2]).toEqual({ lift: "Squat", replaces: "Leg Press" });
    expect(removed.has("Squat")).toBe(false);
    expect(renamed.has("Squat")).toBe(false);
    expect([...removed]).toEqual(["Front Squat"]);
    expect(Object.fromEntries(renamed)).toEqual({ "Leg Press": "Squat" });
  });
});

describe("applyLiftOverrides — an override saved again", () => {
  // The repositories return overrides in the order each was last written, and
  // saving an override for a lift again moves it to the end. Each case below
  // is that order after the flow it names.

  it("redo after undo: a swap made again applies after the undo", () => {
    // Squat → Front Squat, back to Squat, then Squat → Front Squat again. The
    // Squat row was re-saved last; the undo (Front Squat → Squat) is older.
    const o: LiftOverride[] = [
      { lift: "Front Squat", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
    ];
    expect(applyLiftOverrides(lifts, o).planned[0]).toEqual({ lift: "Front Squat", replaces: "Squat" });
  });

  it("a different swap after an undo keeps the undone lift’s sets with the slot", () => {
    // Squat → Front Squat (a set logged as Front Squat), back to Squat, then
    // Squat → Box Squat. The Front Squat set was the slot's, so it goes to Box Squat.
    const o: LiftOverride[] = [
      { lift: "Front Squat", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "replace", replacedBy: "Box Squat" },
    ];
    const { planned, renamed } = applyLiftOverrides(lifts, o);
    expect(planned[0]).toEqual({ lift: "Box Squat", replaces: "Squat" });
    expect(Object.fromEntries(renamed)).toEqual({ "Front Squat": "Box Squat", Squat: "Box Squat" });
  });

  it("removing after an undo hides the undone lift’s sets too", () => {
    // Squat → Front Squat (a set logged as Front Squat), back to Squat, then
    // remove Squat. The slot is gone, so is its Front Squat set.
    const o: LiftOverride[] = [
      { lift: "Front Squat", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "remove" },
    ];
    const { planned, removed } = applyLiftOverrides(lifts, o);
    expect(names(planned)).toEqual(["Bench Press", "Deadlift"]);
    expect([...removed].sort()).toEqual(["Front Squat", "Squat"]);
  });
});

describe("applyLiftOverrides — a lift’s add and its replace, stored apart (#1026)", () => {
  // The repositories keep a lift's add alongside its replace, each in the order
  // it was last written. (When one overwrote the other, replacing an added lift
  // left the replace no lift to swap, and adding a swapped-out lift undid the swap.)

  it("keeps a swap when the swapped-out lift is then added back", () => {
    // Squat → Front Squat, then Squat added: Front Squat keeps Squat's slot, and
    // Squat joins the workout as an added lift.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Squat", action: "add" },
    ];
    const { planned, renamed } = applyLiftOverrides(lifts, o);
    expect(planned).toEqual([
      { lift: "Front Squat", replaces: "Squat" },
      { lift: "Bench Press" },
      { lift: "Deadlift" },
      { lift: "Squat", added: true },
    ]);
    // A lift the plan shows owns the sets under its own name (telling the two
    // Squats' sets apart needs occurrence identity in overrides, #1109).
    expect(renamed.size).toBe(0);
  });

  it("puts the replacement in the added lift’s place, with its logged sets", () => {
    // Chin-up, then Face Pulls, were added; then Chin-up was replaced.
    const o: LiftOverride[] = [
      { lift: "Chin-up", action: "add" },
      { lift: "Face Pulls", action: "add" },
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
    ];
    const { planned, renamed, removed } = applyLiftOverrides(lifts, o);
    // It names the added lift as its slot, which has no prescription to inherit.
    // The swap keeps the slot, so the replacement is added too (#1578).
    expect(planned.slice(3)).toEqual([
      { lift: "Pull-up", replaces: "Chin-up", added: true },
      { lift: "Face Pulls", added: true },
    ]);
    expect(Object.fromEntries(renamed)).toEqual({ "Chin-up": "Pull-up" });
    expect(removed.size).toBe(0);
  });

  it("follows a swap back and a redo on the added slot like any other", () => {
    // Chin-up → Pull-up, back to Chin-up: the added lift is back in its own slot.
    const undone: LiftOverride[] = [
      { lift: "Chin-up", action: "add" },
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
      { lift: "Pull-up", action: "replace", replacedBy: "Chin-up" },
    ];
    expect(applyLiftOverrides(lifts, undone).planned[3]).toEqual({ lift: "Chin-up", added: true });

    // Then Chin-up → Pull-up again: Chin-up's replace is re-saved after the undo.
    // A set logged as Pull-up before the undo is the slot's, so it comes back too.
    const redone: LiftOverride[] = [
      { lift: "Chin-up", action: "add" },
      { lift: "Pull-up", action: "replace", replacedBy: "Chin-up" },
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
    ];
    const { planned, renamed } = applyLiftOverrides(lifts, redone);
    expect(planned[3]).toEqual({ lift: "Pull-up", replaces: "Chin-up", added: true });
    expect(Object.fromEntries(renamed)).toEqual({ "Chin-up": "Pull-up" });
  });
});
