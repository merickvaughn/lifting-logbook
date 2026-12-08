import { LIFT_CATALOG, suggestCatalogLifts } from "@src/core";

const top = (name: string) => suggestCatalogLifts(name)[0]?.lift.id;

describe("suggestCatalogLifts (#1573)", () => {
  // Sheet abbreviations and near misses a lifter's own spreadsheet uses.
  it.each([
    ["Incl. Bench P.", "incline-bench-press"],
    ["Incline Bench", "incline-bench-press"],
    ["DB Row", "db-row"],
    ["RDL", "romanian-deadlift"],
    ["RDLs", "romanian-deadlift"],
    ["OHP", "overhead-press"],
    ["Lat Pulldowns", "lat-pulldown"],
    ["Hammer Curls", "hammer-curl"],
    ["Skullcrushers", "skull-crusher"],
    ["Pullups", "pull-up"],
    ["Front Squats", "front-squat"],
    ["Hip Thrusts", "hip-thrust"],
    ["Farmers Carry", "farmers-carry"],
    ["Incline DB Curls", "incline-db-curl"],
    ["Seated Calf Raises", "seated-calf-raise"],
    ["Rope Pushdowns", "rope-pushdown"],
  ])("suggests %s as %s", (name, id) => {
    expect(top(name)).toBe(id);
  });

  it.each(["Sauna", "Walk", "Stretching", "Drag Curls", "constructor", "__proto__", "", "  ", "..."])(
    "suggests nothing for %j",
    (name) => {
      expect(suggestCatalogLifts(name)).toEqual([]);
    },
  );

  it("suggests nothing for a name that already resolves to a catalog lift", () => {
    for (const name of ["Bench P.", "Incline Bench Press", "incline-bench-press", "Calf Raises"]) {
      expect(suggestCatalogLifts(name)).toEqual([]);
    }
  });

  it("ranks best first, scores within 0–1, and stops at the limit", () => {
    const suggestions = suggestCatalogLifts("Incline Press", 2);
    expect(suggestions.length).toBeLessThanOrEqual(2);
    expect(suggestions.length).toBeGreaterThan(0);
    for (const [i, s] of suggestions.entries()) {
      expect(s.score).toBeGreaterThan(0);
      expect(s.score).toBeLessThanOrEqual(1);
      if (i > 0) expect(s.score).toBeLessThanOrEqual(suggestions[i - 1]?.score ?? 1);
    }
  });

  it("suggests each catalog lift for its own name in another case", () => {
    for (const lift of LIFT_CATALOG) {
      expect({ name: lift.name, top: top(lift.name.toUpperCase()) }).toEqual({ name: lift.name, top: lift.id });
    }
  });
});
