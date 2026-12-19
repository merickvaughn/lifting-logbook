import type { EquipmentItem } from "@lifting-logbook/types";
import {
  applyLiftOverrides,
  standingSwapOverrides,
  standingSwapResolver,
  substitutionsRowLookup,
  type LiftOverride,
} from "../../../../src";

const OWNED: EquipmentItem[] = ["barbell", "rack", "adjustable-bench", "cable-single"];

const resolver = (
  substitutions: Record<string, string[]>,
  { owned = OWNED, customLifts = [] }: { owned?: EquipmentItem[] | null; customLifts?: { id: string; name: string }[] } = {},
) => standingSwapResolver({ owned: owned ?? undefined, metadata: Object.entries(substitutions).map(([lift, list]) => ({ lift, substitutions: list })), customLifts });

describe("standingSwapResolver (#2288)", () => {
  it("swaps a lift the lifter can't do for its first substitution they can do", () => {
    const swapFor = resolver({ "Dumbbell Row": ["Dumbbell Bench Press", "Barbell Row", "Cable Row"] });
    expect(swapFor("Dumbbell Row")).toBe("Barbell Row");
  });

  it("leaves a lift the lifter can do, whatever its substitutions", () => {
    expect(resolver({ "Barbell Row": ["Cable Row"] })("Barbell Row")).toBeUndefined();
  });

  it("swaps nothing without a saved list, and does swap with a saved empty one", () => {
    const substitutions = { "Dumbbell Row": ["Barbell Row"], "Back Squat": ["Reverse Lunge"] };
    expect(resolver(substitutions, { owned: null })("Dumbbell Row")).toBeUndefined();
    expect(resolver(substitutions, { owned: [] })("Back Squat")).toBe("Reverse Lunge");
    expect(resolver(substitutions, { owned: [] })("Dumbbell Row")).toBeUndefined();
  });

  it("finds a lift's substitutions under another spelling of it, and skips the lift itself", () => {
    expect(resolver({ "db-row": ["Dumbbell Row", "Barbell Row"] })("Dumbbell Row")).toBe("Barbell Row");
  });

  it("reads a row stored under the lift's old URL-encoded name, unless the real name has one", () => {
    expect(resolver({ "Dumbbell%20Row": ["Cable Row"] })("Dumbbell Row")).toBe("Cable Row");
    expect(resolver({ "Dumbbell%20Row": ["Cable Row"], "Dumbbell Row": [] })("Dumbbell Row")).toBeUndefined();
  });

  it("uses a custom lift as a swap but skips a name nothing is known about", () => {
    const substitutions = { "Dumbbell Row": ["My Ring Row"] };
    expect(resolver(substitutions)("Dumbbell Row")).toBeUndefined();
    expect(resolver(substitutions, { customLifts: [{ id: "u1", name: "My Ring Row" }] })("Dumbbell Row")).toBe("My Ring Row");
  });

  it("never swaps a custom lift named as a catalog lift", () => {
    const customLifts = [{ id: "u1", name: "Dumbbell Row" }];
    expect(resolver({ "Dumbbell Row": ["Barbell Row"] }, { customLifts })("Dumbbell Row")).toBeUndefined();
  });
});

describe("substitutionsRowLookup (#2288)", () => {
  it("picks the same row for a lift whatever order its spellings' rows come in", () => {
    const rows = [
      { lift: "back-squat", substitutions: ["Goblet Squat"] },
      { lift: "Back Squat", substitutions: ["Step-Up"] },
    ];
    const picked = substitutionsRowLookup(rows)("Squat");
    expect(picked).toBeDefined();
    expect(substitutionsRowLookup([...rows].reverse())("Squat")).toBe(picked);
  });

  it("prefers the row under the lift's own name", () => {
    const own = { lift: "Squat", substitutions: [] };
    expect(substitutionsRowLookup([{ lift: "Back Squat", substitutions: ["Step-Up"] }, own])("Squat")).toBe(own);
  });
});

describe("standingSwapOverrides (#2288)", () => {
  const swapFor = resolver({ "Dumbbell Row": ["Barbell Row"] });
  const plan = (spec: string[], stored: LiftOverride[]) =>
    applyLiftOverrides(spec, [...stored, ...standingSwapOverrides(spec, stored, swapFor)]).planned;

  it("puts the swap in the lift's slot", () => {
    expect(plan(["Back Squat", "Dumbbell Row"], [])).toEqual([
      { lift: "Back Squat" },
      { lift: "Barbell Row", replaces: "Dumbbell Row" },
    ]);
  });

  it("swaps each slot of a lift the day plans twice, as its own occurrence", () => {
    expect(plan(["Dumbbell Row", "Dumbbell Row"], [])).toEqual([
      { lift: "Barbell Row", replaces: "Dumbbell Row" },
      { lift: "Barbell Row", occurrence: 1, replaces: "Dumbbell Row", replacesOccurrence: 1 },
    ]);
  });

  it("numbers the swap past a slot the day already has for it", () => {
    expect(plan(["Barbell Row", "Dumbbell Row"], [])).toEqual([
      { lift: "Barbell Row" },
      { lift: "Barbell Row", occurrence: 1, replaces: "Dumbbell Row" },
    ]);
  });

  it("leaves a slot the lifter swapped, put back or removed by hand, and a lift they added", () => {
    const swapped: LiftOverride = { lift: "Dumbbell Row", action: "replace", replacedBy: "Cable Row", replacedByOccurrence: 0 };
    const back: LiftOverride = { lift: "Cable Row", action: "replace", replacedBy: "Dumbbell Row", replacedByOccurrence: 0 };
    expect(plan(["Dumbbell Row"], [swapped])).toEqual([{ lift: "Cable Row", replaces: "Dumbbell Row" }]);
    expect(plan(["Dumbbell Row"], [swapped, back])).toEqual([{ lift: "Dumbbell Row" }]);
    expect(plan(["Dumbbell Row"], [{ lift: "Dumbbell Row", action: "remove" }])).toEqual([]);
    expect(plan(["Back Squat"], [{ lift: "Dumbbell Row", action: "add" }])).toEqual([
      { lift: "Back Squat" },
      { lift: "Dumbbell Row", added: true },
    ]);
  });

  it("adds nothing once its swaps are stored, so storing them changes nothing", () => {
    const spec = ["Barbell Row", "Dumbbell Row", "Dumbbell Row"];
    const stored = standingSwapOverrides(spec, [], swapFor);
    expect(stored).toHaveLength(2);
    expect(standingSwapOverrides(spec, stored, swapFor)).toEqual([]);
  });
});
