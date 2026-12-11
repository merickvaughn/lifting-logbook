import { COMPLEX_CATALOG, builtInComplexFor, builtInComplexNamed } from "../../../src/catalog/complexes";
import { builtInLiftFor } from "../../../src/catalog";
import { COMPLEX_LIMITS } from "@lifting-logbook/types";

describe("COMPLEX_CATALOG (#1818)", () => {
  it.each(COMPLEX_CATALOG.map((c) => [c.name, c] as const))("%s names only catalog lifts, by their catalog name", (_, complex) => {
    for (const { lift } of complex.components) {
      expect(builtInLiftFor(lift)?.name).toBe(lift);
    }
  });

  it("keeps each complex within the limits a lifter's own is held to", () => {
    for (const { name, components } of COMPLEX_CATALOG) {
      expect(name.length).toBeLessThanOrEqual(COMPLEX_LIMITS.MAX_NAME_LENGTH);
      expect(components.length).toBeGreaterThanOrEqual(COMPLEX_LIMITS.MIN_COMPONENTS);
      expect(components.length).toBeLessThanOrEqual(COMPLEX_LIMITS.MAX_COMPONENTS);
    }
  });

  it("gives every complex a unique id and name, and no id a lifter's complex (a UUID) could have", () => {
    const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
    expect(new Set(COMPLEX_CATALOG.map((c) => c.id)).size).toBe(COMPLEX_CATALOG.length);
    expect(new Set(COMPLEX_CATALOG.map((c) => c.name.toLowerCase())).size).toBe(COMPLEX_CATALOG.length);
    for (const { id } of COMPLEX_CATALOG) expect(id).not.toMatch(uuid);
  });

  it("plans Javorek's Complex 1 as five lifts of 6 reps, and Complex 2 as the same five of 3", () => {
    const lifts = ["Upright Row", "High-pull Snatch", "Push Press", "Good Morning", "Barbell Row"];
    expect(builtInComplexFor("javorek-1")?.components).toEqual(lifts.map((lift) => ({ lift, reps: 6 })));
    expect(builtInComplexFor("javorek-2")?.components).toEqual(lifts.map((lift) => ({ lift, reps: 3 })));
  });

  it("finds a built-in by id, and by name ignoring case and surrounding space", () => {
    expect(builtInComplexFor("javorek-1")?.name).toBe("Javorek Complex 1");
    expect(builtInComplexFor("Javorek Complex 1")).toBeUndefined();
    expect(builtInComplexNamed("  javorek complex 2 ")?.id).toBe("javorek-2");
    expect(builtInComplexNamed("Bear")).toBeUndefined();
  });
});
