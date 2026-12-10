import type { LiftOverride } from "@src/core/models/LiftOverride";
import {
  addedLiftRows,
  applyLiftOverrides,
  nextAddOccurrence,
  nextReplaceOccurrence,
  restoration,
  type AppliedLiftOverrides,
  type PlannedLift,
} from "@src/core/services/workout/applyLiftOverrides";

const lifts = ["Squat", "Bench Press", "Deadlift"];
const names = (planned: PlannedLift[]) => planned.map((p) => p.lift);
// Stored lift → the lift its sets are grouped under, for overrides that touch occurrence 0 only.
const byName = (renamed: AppliedLiftOverrides["renamed"]) =>
  Object.fromEntries([...renamed.values()].map(({ from, to }) => [from.lift, to.lift]));
const namesOf = (removed: AppliedLiftOverrides["removed"]) => [...removed.values()].map((r) => r.lift).sort();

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
    // Deleting the remove brings the spec slot back, so no add is stored (#1637).
    expect(restoration(lifts, removed, "Squat")).toEqual({ occurrence: 0, storesAdd: false });
    expect(names(applyLiftOverrides(lifts, []).planned)).toEqual(lifts);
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
    // Re-saving the spec Squat's replace re-creates it after the add; it swaps that Squat only (#1637).
    const o: LiftOverride[] = [
      { lift: "Squat", action: "add", occurrence },
      { lift: "Squat", action: "replace", replacedBy: "Box Squat" },
    ];
    expect(names(applyLiftOverrides(spec, o).planned)).toEqual(["Box Squat", "Bench Press", "Squat"]);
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
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Bench Press" }, { lift: "Squat", occurrence: 1 }]);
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
      { lift: "Chin-up", occurrence: 1, added: true },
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
    expect(byName(renamed)).toEqual({ Squat: "Front Squat" });
    expect(removed.size).toBe(0);
  });

  it("regroups every earlier name of a slot under its current lift, through a chain", () => {
    // Sets logged as Squat before the first swap, and as Front Squat between the
    // two, both belong to the slot now shown as Box Squat.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "replace", replacedBy: "Box Squat" },
    ];
    const { renamed } = applyLiftOverrides(lifts, o);
    expect(byName(renamed)).toEqual({
      Squat: "Box Squat",
      "Front Squat": "Box Squat",
    });
    // By occurrence, not just by name.
    expect(renamed.get("0:Squat")?.to).toEqual({ lift: "Box Squat", occurrence: 0 });
    expect(renamed.get("0:Front Squat")?.to).toEqual({ lift: "Box Squat", occurrence: 0 });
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
    expect(namesOf(removed)).toEqual(["Front Squat", "Squat"]);
    expect(renamed.size).toBe(0);
  });

  it("treats a lift swapped back to itself as unrenamed", () => {
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "replace", replacedBy: "Squat" },
    ];
    const { renamed } = applyLiftOverrides(lifts, o);
    expect(byName(renamed)).toEqual({ "Front Squat": "Squat" });
    expect(renamed.get("0:Front Squat")?.to).toEqual({ lift: "Squat", occurrence: 0 });
  });

  it("still hides and regroups a lift that was logged ad hoc rather than planned", () => {
    // An unplanned lift reaches Manage Lifts from its logged sets; removing or
    // replacing it acts on those sets even though the plan has nothing to change.
    const removedAdHoc = applyLiftOverrides(lifts, [{ lift: "Chin-up", action: "remove" }]);
    expect(namesOf(removedAdHoc.removed)).toEqual(["Chin-up"]);

    const replacedAdHoc = applyLiftOverrides(lifts, [
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
    ]);
    expect(names(replacedAdHoc.planned)).toEqual(lifts);
    expect(byName(replacedAdHoc.renamed)).toEqual({ "Chin-up": "Pull-up" });
  });

  it("leaves names no override touched out of both maps", () => {
    const o: LiftOverride[] = [{ lift: "Bench Press", action: "remove" }];
    const { renamed, removed } = applyLiftOverrides(lifts, o);
    expect(byName(renamed)).not.toHaveProperty("Squat");
    expect(namesOf(removed)).not.toContain("Squat");
  });

  it("gives a lift swapped into another slot an occurrence of its own, keeping the sets logged there (#1637)", () => {
    // Squat's slot was swapped and removed, then Leg Press's slot became Squat. That Squat is
    // a new occurrence, so a Squat set logged in it shows there, and the removed slot's Squat
    // sets (occurrence 0) stay hidden with it.
    const o: LiftOverride[] = [
      { lift: "Squat", action: "replace", replacedBy: "Front Squat" },
      { lift: "Front Squat", action: "remove" },
      { lift: "Leg Press", action: "replace", replacedBy: "Squat" },
    ];
    const { planned, renamed, removed } = applyLiftOverrides([...lifts, "Leg Press"], o);
    expect(planned[2]).toEqual({ lift: "Squat", occurrence: 1, replaces: "Leg Press" });
    expect([...removed.keys()].sort()).toEqual(["0:Front Squat", "0:Squat"]);
    expect([...renamed.values()]).toEqual([
      { from: { lift: "Leg Press", occurrence: 0 }, to: { lift: "Squat", occurrence: 1 } },
    ]);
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
    expect(byName(renamed)).toEqual({ "Front Squat": "Box Squat", Squat: "Box Squat" });
    expect(renamed.get("0:Front Squat")?.to).toEqual({ lift: "Box Squat", occurrence: 0 });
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
    expect([...removed.keys()].sort()).toEqual(["0:Front Squat", "0:Squat"]);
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
    expect(byName(renamed)).toEqual({ "Chin-up": "Pull-up" });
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
    expect(byName(renamed)).toEqual({ "Chin-up": "Pull-up" });
  });
});

describe("applyLiftOverrides — one occurrence of a lift the workout lists twice (#1637)", () => {
  // Add X, swap it for Y, add X again: the flow #1109 fixes, which stores these rows.
  const xyx: LiftOverride[] = [
    { lift: "Chin-up", action: "add" },
    { lift: "Chin-up", action: "replace", replacedBy: "Pull-up" },
    { lift: "Chin-up", action: "add", occurrence: 1 },
  ];

  it("a swap of the second X swaps that X only, keeping the first swap", () => {
    const o: LiftOverride[] = [...xyx, { lift: "Chin-up", action: "replace", replacedBy: "Face Pulls", occurrence: 1 }];
    expect(names(applyLiftOverrides(lifts, o).planned.slice(3))).toEqual(["Pull-up", "Face Pulls"]);
  });

  it("a remove of the second X removes that X only", () => {
    const o: LiftOverride[] = [...xyx, { lift: "Chin-up", action: "remove", occurrence: 1 }];
    const { planned, removed } = applyLiftOverrides(lifts, o);
    expect(names(planned.slice(3))).toEqual(["Pull-up"]);
    expect([...removed.keys()]).toEqual(["1:Chin-up"]);
  });

  it("a remove of one of a spec lift's two occurrences keeps the other, at its own occurrence", () => {
    const twice = ["Squat", "Bench Press", "Squat"];
    expect(applyLiftOverrides(twice, [{ lift: "Squat", action: "remove" }]).planned).toEqual([
      { lift: "Bench Press" },
      { lift: "Squat", occurrence: 1 },
    ]);
    expect(applyLiftOverrides(twice, [{ lift: "Squat", action: "remove", occurrence: 1 }]).planned).toEqual([
      { lift: "Squat" },
      { lift: "Bench Press" },
    ]);
  });

  it("a lift swapped in beside its own occurrences is numbered past them, and swapping it back restores the slot", () => {
    // [Squat, Bench Press, Squat], Bench Press → Squat: the second planned Squat stays
    // occurrence 1, with its sets; the swapped-in Squat is 2.
    const twice = ["Squat", "Bench Press", "Squat"];
    const swapped: LiftOverride[] = [{ lift: "Bench Press", action: "replace", replacedBy: "Squat" }];
    expect(applyLiftOverrides(twice, swapped).planned).toEqual([
      { lift: "Squat" },
      { lift: "Squat", occurrence: 2, replaces: "Bench Press" },
      { lift: "Squat", occurrence: 1 },
    ]);
    // Undone: Bench Press is back, and a set logged on the swapped-in Squat goes with its slot.
    const undone: LiftOverride[] = [...swapped, { lift: "Squat", action: "replace", replacedBy: "Bench Press", occurrence: 2 }];
    const { planned, renamed } = applyLiftOverrides(twice, undone);
    expect(planned).toEqual([{ lift: "Squat" }, { lift: "Bench Press" }, { lift: "Squat", occurrence: 1 }]);
    expect(renamed.get("2:Squat")?.to).toEqual({ lift: "Bench Press", occurrence: 0 });
  });

  it("nextAddOccurrence — never reuses an occurrence an override still addresses", () => {
    // Bench Press → Squat (Squat 1), then that Squat → Front Squat: Squat 1 is gone from the
    // plan, but its replace is stored under it, so the next add is 2.
    const o: LiftOverride[] = [
      { lift: "Bench Press", action: "replace", replacedBy: "Squat" },
      { lift: "Squat", action: "replace", replacedBy: "Front Squat", occurrence: 1 },
    ];
    expect(nextAddOccurrence(lifts, o, "Squat")).toBe(2);
  });

  it("restoration — a removed spec occurrence comes back by deleting its remove", () => {
    const twice = ["Squat", "Bench Press", "Squat"];
    const removed: LiftOverride[] = [{ lift: "Squat", action: "remove", occurrence: 1 }];
    expect(restoration(twice, removed, "Squat")).toEqual({ occurrence: 1, storesAdd: false });
  });

  it("restoration — a removed added lift needs its add stored again, since its remove deleted it", () => {
    const removed: LiftOverride[] = [{ lift: "Chin-up", action: "remove", occurrence: 1 }];
    expect(restoration(lifts, removed, "Chin-up")).toEqual({ occurrence: 1, storesAdd: true });
    expect(restoration(lifts, [], "Chin-up")).toBeUndefined();
  });
});

describe("applyLiftOverrides — overrides saved one after another, as the API stores them (#1637)", () => {
  /**
   * Saves `o` after `rows` as the API does: an add of a removed lift deletes that occurrence's
   * remove instead (`restoreOccurrence`); otherwise numbers an add or a swap
   * (manage-lifts.controller), then drops the rows of the same lift occurrence it supersedes and
   * appends it (the repositories' `supersededActions`).
   */
  const save = (spec: readonly string[], rows: LiftOverride[], o: LiftOverride): LiftOverride[] => {
    let saved = o;
    const restored = o.action === "add" ? restoration(spec, rows, o.lift) : undefined;
    if (restored && !restored.storesAdd) {
      return rows.filter((r) => r.lift !== o.lift || r.action !== "remove" || (r.occurrence ?? 0) !== restored.occurrence);
    }
    if (o.action === "add") {
      const occurrence = restored ? restored.occurrence : nextAddOccurrence(spec, rows, o.lift);
      saved = { ...o, ...(occurrence > 0 && { occurrence }) };
    } else if (o.action === "replace" && o.replacedBy) {
      const target = { lift: o.lift, occurrence: o.occurrence ?? 0 };
      saved = { ...o, replacedByOccurrence: nextReplaceOccurrence(spec, rows, target, o.replacedBy) };
    }
    const occurrence = saved.occurrence ?? 0;
    const superseded =
      saved.action === "replace" ? ["replace"]
      : saved.action === "add" && occurrence > 0 ? ["remove"]
      : saved.action === "add" || saved.action === "remove" ? ["add", "remove"]
      : ["combine", "keep"];
    const kept = rows.filter(
      (r) => r.lift !== saved.lift || !superseded.includes(r.action) || (r.occurrence ?? 0) !== occurrence,
    );
    return [...kept, saved];
  };
  const saveAll = (spec: readonly string[], steps: LiftOverride[]) =>
    steps.reduce<LiftOverride[]>((rows, o) => save(spec, rows, o), []);
  const swap = (lift: string, replacedBy: string, occurrence = 0): LiftOverride => ({
    lift,
    action: "replace",
    replacedBy,
    ...(occurrence > 0 && { occurrence }),
  });

  it("an add of a removed occurrence lists the lift again when a later occurrence is still listed", () => {
    // "+ Lift" Chin-up twice, remove the first, "+ Lift" Chin-up: the count of Chin-ups listed (one)
    // isn't what decides; no entry is Chin-up 0, so the add lists it.
    const rows = saveAll(lifts, [
      { lift: "Chin-up", action: "add" },
      { lift: "Chin-up", action: "add" },
      { lift: "Chin-up", action: "remove" },
      { lift: "Chin-up", action: "add" },
    ]);
    expect(names(applyLiftOverrides(lifts, rows).planned)).toEqual([...lifts, "Chin-up", "Chin-up"]);
  });

  it("an add that restores a removed spec occurrence lists it once, after an earlier occurrence was swapped", () => {
    const twice = ["Squat", "Bench Press", "Squat"];
    const rows = saveAll(twice, [
      swap("Squat", "Front Squat"),
      { lift: "Squat", action: "remove", occurrence: 1 },
      { lift: "Squat", action: "add" },
    ]);
    expect(applyLiftOverrides(twice, rows).planned).toEqual([
      { lift: "Front Squat", replaces: "Squat" },
      { lift: "Bench Press" },
      { lift: "Squat", occurrence: 1 },
    ]);
  });

  it("a superseded swap doesn't renumber the occurrences later rows name", () => {
    // Bench Press → Squat (Squat 1), Row → Squat (Squat 2), that first Squat back to Bench Press,
    // then Bench Press → Deadlift, which deletes the first swap's row.
    const spec = ["Squat", "Bench Press", "Row"];
    const rows = saveAll(spec, [
      swap("Bench Press", "Squat"),
      swap("Row", "Squat"),
      swap("Squat", "Bench Press", 1),
      swap("Bench Press", "Deadlift"),
    ]);
    expect(rows.some((r) => r.lift === "Bench Press" && r.replacedBy === "Squat")).toBe(false);
    const { planned, renamed } = applyLiftOverrides(spec, rows);
    expect(planned).toEqual([
      { lift: "Squat" },
      { lift: "Deadlift", replaces: "Bench Press" },
      { lift: "Squat", occurrence: 2, replaces: "Row" },
    ]);
    // A set logged on the Row slot's Squat stays with it: Squat 2 is listed, so it's in neither map.
    expect(renamed.has("2:Squat")).toBe(false);
  });

  it("a removed slot's sets stay hidden, not regrouped under another occurrence of the lift", () => {
    // "+ Lift" Chin-up twice, the second → Pull-up (a set logged on it), back to Chin-up, then remove
    // that Chin-up: its remove deletes its add, so both swaps now name an occurrence the plan lacks.
    const rows = saveAll(lifts, [
      { lift: "Chin-up", action: "add" },
      { lift: "Chin-up", action: "add" },
      swap("Chin-up", "Pull-up", 1),
      swap("Pull-up", "Chin-up"),
      { lift: "Chin-up", action: "remove", occurrence: 1 },
    ]);
    const { planned, renamed, removed } = applyLiftOverrides(lifts, rows);
    expect(names(planned)).toEqual([...lifts, "Chin-up"]);
    expect(removed.has("0:Pull-up")).toBe(true);
    expect(renamed.has("0:Pull-up")).toBe(false);
  });

  it("a swap and its undo, repeated, reuse the same occurrence numbers", () => {
    // Each round trip used to issue a new number, past the cap a set's occurrence is validated
    // against (MAX_SET_OCCURRENCE, 20), and the slot could then be neither logged nor changed.
    const twice = ["Squat", "Bench Press", "Squat"];
    const steps: LiftOverride[] = [swap("Bench Press", "Squat")];
    for (let i = 0; i < 25; i++) steps.push(swap("Squat", "Front Squat", 2), swap("Front Squat", "Squat"));
    for (let i = 0; i < 25; i++) steps.push(swap("Squat", "Bench Press", 2), swap("Bench Press", "Squat"));
    const rows = saveAll(twice, steps);
    expect(applyLiftOverrides(twice, rows).planned).toEqual([
      { lift: "Squat" },
      { lift: "Squat", occurrence: 2, replaces: "Bench Press" },
      { lift: "Squat", occurrence: 1 },
    ]);
    expect(Math.max(...rows.flatMap((r) => [r.occurrence ?? 0, r.replacedByOccurrence ?? 0]))).toBe(2);
  });

  it("a restored swapped slot doesn't come back as an extra lift once its swap is re-saved", () => {
    // Bench Press → Squat, remove that Squat, "+ Lift" Squat restores it, back to Bench Press, then
    // Bench Press → Row deletes the first swap's row. An add stored by the restore would then append.
    const spec = ["Squat", "Bench Press"];
    const rows = saveAll(spec, [
      swap("Bench Press", "Squat"),
      { lift: "Squat", action: "remove", occurrence: 1 },
      { lift: "Squat", action: "add" },
      swap("Squat", "Bench Press", 1),
      swap("Bench Press", "Row"),
    ]);
    expect(rows.some((r) => r.action === "add")).toBe(false);
    expect(applyLiftOverrides(spec, rows).planned).toEqual([{ lift: "Squat" }, { lift: "Row", replaces: "Bench Press" }]);
  });

  it("a slot swapped round three lifts, again and again, reuses its numbers", () => {
    // Each round re-saves the first swap after the others, which then replay without the slot; the
    // replay still gives the slot their sets, so the next swap reuses that number.
    const steps: LiftOverride[] = [];
    for (let i = 0; i < 30; i++) steps.push(swap("Squat", "Front Squat"), swap("Front Squat", "Box Squat"), swap("Box Squat", "Squat"));
    const rows = saveAll(["Squat"], steps);
    expect(applyLiftOverrides(["Squat"], rows).planned).toEqual([{ lift: "Squat" }]);
    expect(Math.max(...rows.map((r) => r.replacedByOccurrence ?? 0))).toBe(0);
  });
});

describe("addedLiftRows — the rows behind an added lift (#1788)", () => {
  it("returns the add and each swap along the way to the lift", () => {
    const overrides: LiftOverride[] = [
      { lift: "Bench Press", action: "replace", replacedBy: "Incline Bench Press", replacedByOccurrence: 0 },
      { lift: "Dips", action: "add" },
      { lift: "Dips", action: "replace", replacedBy: "Chin-up", replacedByOccurrence: 0 },
      { lift: "Chin-up", action: "replace", replacedBy: "Pull-up", replacedByOccurrence: 0 },
    ];

    expect(addedLiftRows(lifts, overrides, { lift: "Pull-up", occurrence: 0 })).toEqual(overrides.slice(1));
  });

  it("names only the added occurrence when the lift is added twice", () => {
    const overrides: LiftOverride[] = [
      { lift: "Dips", action: "add" },
      { lift: "Dips", action: "add", occurrence: 1 },
    ];

    expect(addedLiftRows(lifts, overrides, { lift: "Dips", occurrence: 1 })).toEqual([overrides[1]]);
  });

  it("is undefined for a lift the plan lists, swapped or not", () => {
    const overrides: LiftOverride[] = [{ lift: "Squat", action: "replace", replacedBy: "Front Squat", replacedByOccurrence: 0 }];

    expect(addedLiftRows(lifts, overrides, { lift: "Front Squat", occurrence: 0 })).toBeUndefined();
    expect(addedLiftRows(lifts, overrides, { lift: "Deadlift", occurrence: 0 })).toBeUndefined();
  });
});
