import { DEFAULT_SLOT_MAP, ALL_SLOT_MAP_ALIASES, IMPORT_LIFT_ALIASES, LIFT_CATALOG, resolveLift, buildEffectiveSlotMap, buildImportSlotMap, builtInLiftFor, canonicalAliasFor, isCanonicalAlias } from "@src/core";
import type { Lift, CustomLift } from "@lifting-logbook/types";
import { FOCUS_AREAS, FOCUS_AREA_MUSCLES, PROGRESSION_TYPES } from "@lifting-logbook/types/values";

describe("LIFT_CATALOG", () => {
  it("contains at least 20 lifts", () => {
    expect(LIFT_CATALOG.length).toBeGreaterThanOrEqual(20);
  });

  it("all lifts have a non-empty id, name, and valid classification", () => {
    for (const lift of LIFT_CATALOG) {
      expect(lift.id).toBeTruthy();
      expect(lift.name).toBeTruthy();
      expect(['compound', 'accessory']).toContain(lift.classification);
    }
  });

  it("every lift has a valid movementProfile (patterns, jointActions, complexity)", () => {
    const validTags = new Set(['push', 'pull', 'vertical', 'horizontal', 'hinge', 'carry', 'squat']);
    const validJointActions = new Set([
      'flexion', 'extension', 'internal-rotation', 'external-rotation', 'abduction', 'adduction',
    ]);
    const validComplexity = new Set(['simple', 'compound']);
    for (const lift of LIFT_CATALOG) {
      const profile = lift.movementProfile;
      expect(profile).toBeDefined();
      expect(Array.isArray(profile.patterns)).toBe(true);
      expect(Array.isArray(profile.jointActions)).toBe(true);
      for (const tag of profile.patterns) {
        expect(validTags.has(tag)).toBe(true);
      }
      for (const action of profile.jointActions) {
        expect(validJointActions.has(action)).toBe(true);
      }
      expect(validComplexity.has(profile.complexity)).toBe(true);
    }
  });

  it("all lift ids are unique", () => {
    const ids = LIFT_CATALOG.map((l) => l.id);
    expect(new Set(ids).size).toBe(ids.length);
  });

  // Issue #1209: every built-in has a catalog default progression a lift can carry.
  it("every lift has a selectable progression with a usable rep range", () => {
    for (const lift of LIFT_CATALOG) {
      const { type, repsLow, repsHigh } = lift.progression;
      expect(PROGRESSION_TYPES).toContain(type);
      expect(type).not.toBe("rpe");
      if (type === "linear" || type === "double") expect(repsHigh).toBeGreaterThan(0);
      // NaN compares false, so a missing bound fails here too.
      if (type === "double") expect((repsLow ?? NaN) <= (repsHigh ?? NaN)).toBe(true);
    }
  });

  it("defaults main lifts to linear, accessories to double, and timed lifts to manual", () => {
    const byId = new Map(LIFT_CATALOG.map((l) => [l.id, l.progression]));
    expect(byId.get("back-squat")).toEqual({ type: "linear", repsHigh: 5 });
    expect(byId.get("cable-curl")).toEqual({ type: "double", repsLow: 8, repsHigh: 12 });
    expect(byId.get("farmers-carry")).toEqual({ type: "manual" });
    expect(byId.get("battle-ropes")).toEqual({ type: "manual" });
  });

  // #2298: lifts measured in time or distance, or progressed by something other than load, and the
  // loaded jumps, whose load stays light rather than rising each session.
  it.each([
    "jump-squat", "jump-shrug", "med-ball-rotational-throw", "broad-jump", "plyometric-push-up", "isometric-mid-thigh-pull",
    "nordic-hamstring-curl", "copenhagen-adduction", "plank", "dead-hang", "barbell-hold", "suitcase-carry",
  ])("defaults %s to manual", (id) => {
    expect(LIFT_CATALOG.find((l) => l.id === id)?.progression).toEqual({ type: "manual" });
  });

  // #2273: the Forearms focus area's rep-based accessories.
  it.each(["wrist-curl", "reverse-wrist-curl"])("%s is a Forearms accessory on double progression 8-12", (id) => {
    const lift = LIFT_CATALOG.find((l) => l.id === id);
    expect(lift?.classification).toBe("accessory");
    expect(lift?.muscles.primary).toEqual(["Forearms"]);
    expect(lift?.progression).toEqual({ type: "double", repsLow: 8, repsHigh: 12 });
  });

  describe("classification and patterns — spot checks", () => {
    it("deadlift is compound with hinge pattern", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'deadlift')!;
      expect(lift.classification).toBe('compound');
      expect(lift.movementProfile.patterns).toContain('hinge');
    });

    it("bench-press is compound with push and horizontal patterns", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'bench-press')!;
      expect(lift.classification).toBe('compound');
      expect(lift.movementProfile.patterns).toContain('push');
      expect(lift.movementProfile.patterns).toContain('horizontal');
    });

    it("overhead-press is compound with push and vertical patterns", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'overhead-press')!;
      expect(lift.classification).toBe('compound');
      expect(lift.movementProfile.patterns).toContain('push');
      expect(lift.movementProfile.patterns).toContain('vertical');
    });

    it("chin-up is compound with pull and vertical patterns", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'chin-up')!;
      expect(lift.classification).toBe('compound');
      expect(lift.movementProfile.patterns).toContain('pull');
      expect(lift.movementProfile.patterns).toContain('vertical');
    });

    it("barbell-row is compound with pull and horizontal patterns", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'barbell-row')!;
      expect(lift.classification).toBe('compound');
      expect(lift.movementProfile.patterns).toContain('pull');
      expect(lift.movementProfile.patterns).toContain('horizontal');
    });

    it("cable-curl is accessory with pull pattern", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'cable-curl')!;
      expect(lift.classification).toBe('accessory');
      expect(lift.movementProfile.patterns).toContain('pull');
    });

    it("farmers-carry is compound with carry pattern", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'farmers-carry')!;
      expect(lift.classification).toBe('compound');
      expect(lift.movementProfile.patterns).toContain('carry');
    });
  });

  describe("direction is measured relative to the torso — spot checks", () => {
    const patternsOf = (id: string) => LIFT_CATALOG.find((l) => l.id === id)?.movementProfile.patterns;

    it("dip is a vertical push (the hands drive down along the torso)", () => {
      expect(patternsOf('dip')).toEqual(['push', 'vertical']);
    });

    it("upright-row is a vertical pull (the bar travels up along the torso)", () => {
      expect(patternsOf('upright-row')).toEqual(['pull', 'vertical']);
    });

    it("incline pressing stays a horizontal push", () => {
      expect(patternsOf('incline-bench-press')).toEqual(['push', 'horizontal']);
      expect(patternsOf('incline-db-press')).toEqual(['push', 'horizontal']);
    });

    it("single-joint raises carry no tag; curls keep a lone pull and no direction", () => {
      expect(patternsOf('lateral-raise')).toEqual([]);
      expect(patternsOf('calf-raise')).toEqual([]);
      expect(patternsOf('cable-curl')).toEqual(['pull']);
      expect(patternsOf('leg-curl')).toEqual(['pull']);
    });

    it("single-joint extensions keep a lone push; flies and core raises carry no tag", () => {
      expect(patternsOf('rope-pushdown')).toEqual(['push']);
      expect(patternsOf('skull-crusher')).toEqual(['push']);
      expect(patternsOf('straight-arm-pulldown')).toEqual(['pull']);
      expect(patternsOf('cable-fly')).toEqual([]);
      expect(patternsOf('hanging-leg-raise')).toEqual([]);
    });
  });

  describe("jointActions and complexity — spot checks", () => {
    it("face-pull drives external-rotation and is movement-simple", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'face-pull')!;
      expect(lift.movementProfile.jointActions).toContain('external-rotation');
      expect(lift.movementProfile.complexity).toBe('simple');
    });

    it("lateral-raise drives abduction and is movement-simple", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'lateral-raise')!;
      expect(lift.movementProfile.jointActions).toContain('abduction');
      expect(lift.movementProfile.complexity).toBe('simple');
    });

    it("back-squat drives flexion/extension and is movement-compound", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'back-squat')!;
      expect(lift.movementProfile.jointActions).toEqual(expect.arrayContaining(['flexion', 'extension']));
      expect(lift.movementProfile.complexity).toBe('compound');
    });

    it("goblet-squat is movement-compound yet role-accessory (axes are independent)", () => {
      const lift = LIFT_CATALOG.find((l) => l.id === 'goblet-squat')!;
      expect(lift.classification).toBe('accessory');
      expect(lift.movementProfile.complexity).toBe('compound');
    });
  });

  describe("Focus work areas each have a default accessory pool (#1054)", () => {
    it("maps every focus area", () => {
      expect(Object.keys(FOCUS_AREA_MUSCLES)).toEqual([...FOCUS_AREAS]);
    });

    it.each(FOCUS_AREAS)(
      "%s has at least two accessory lifts with a primary muscle in its groups",
      (area) => {
        const groups: readonly string[] = FOCUS_AREA_MUSCLES[area];
        const pool = LIFT_CATALOG.filter(
          (l) => l.classification === 'accessory' && l.muscles.primary.some((m) => groups.includes(m)),
        );
        expect(pool.length).toBeGreaterThanOrEqual(2);
      },
    );
  });

  describe("covers major movement patterns", () => {
    it("has at least one squat-pattern lift", () => {
      expect(LIFT_CATALOG.some((l) => l.movementProfile.patterns.includes('squat'))).toBe(true);
    });

    it("has at least one hinge-pattern lift", () => {
      expect(LIFT_CATALOG.some((l) => l.movementProfile.patterns.includes('hinge'))).toBe(true);
    });

    it("has at least one carry-pattern lift", () => {
      expect(LIFT_CATALOG.some((l) => l.movementProfile.patterns.includes('carry'))).toBe(true);
    });

    it("has at least one vertical push lift", () => {
      expect(
        LIFT_CATALOG.some(
          (l) => l.movementProfile.patterns.includes('push') && l.movementProfile.patterns.includes('vertical'),
        ),
      ).toBe(true);
    });

    it("has at least one vertical pull lift", () => {
      expect(
        LIFT_CATALOG.some(
          (l) => l.movementProfile.patterns.includes('pull') && l.movementProfile.patterns.includes('vertical'),
        ),
      ).toBe(true);
    });

    it("has at least one horizontal push lift", () => {
      expect(
        LIFT_CATALOG.some(
          (l) => l.movementProfile.patterns.includes('push') && l.movementProfile.patterns.includes('horizontal'),
        ),
      ).toBe(true);
    });

    it("has at least one horizontal pull lift", () => {
      expect(
        LIFT_CATALOG.some(
          (l) => l.movementProfile.patterns.includes('pull') && l.movementProfile.patterns.includes('horizontal'),
        ),
      ).toBe(true);
    });
  });
});

describe("resolveLift", () => {
  it("resolves a canonical slot name to the correct catalog lift", () => {
    const lift = resolveLift('Deadlift', DEFAULT_SLOT_MAP, LIFT_CATALOG);
    expect(lift.id).toBe('deadlift');
    expect(lift.name).toBe('Deadlift');
  });

  it("resolves an RPT-abbreviated slot name to the correct catalog lift", () => {
    const lift = resolveLift('Bench P.', DEFAULT_SLOT_MAP, LIFT_CATALOG);
    expect(lift.id).toBe('bench-press');
    expect(lift.name).toBe('Bench Press');
  });

  it("resolves abbreviated RPT slot names to the correct catalog ids", () => {
    const cases: [string, string][] = [
      ['Bench P.',    'bench-press'],
      ['BB Row',      'barbell-row'],
      ['C. Lat Raise','cable-lateral-raise'],
      ['Lat Raise',   'lateral-raise'],
      ['OH Press',    'overhead-press'],
      ['OH Press-HV', 'overhead-press'],
      ['CBL Curls',   'cable-curl'],
      ['Dip',         'dip'],
    ];
    for (const [slot, expectedId] of cases) {
      expect(resolveLift(slot, DEFAULT_SLOT_MAP, LIFT_CATALOG).id).toBe(expectedId);
    }
  });

  it("every DEFAULT_SLOT_MAP value is a valid catalog id", () => {
    const catalogIds = new Set(LIFT_CATALOG.map((l) => l.id));
    for (const [slot, liftId] of Object.entries(DEFAULT_SLOT_MAP)) {
      expect(catalogIds.has(liftId)).toBe(true);
    }
  });

  it("resolves all 5/3/1 canonical slot names without error", () => {
    const fiveThreeOneSlots = ['Squat', 'Bench Press', 'Deadlift', 'Overhead Press'];
    for (const slot of fiveThreeOneSlots) {
      expect(() => resolveLift(slot, DEFAULT_SLOT_MAP, LIFT_CATALOG)).not.toThrow();
    }
  });

  it("throws when slot name is not in the slot map", () => {
    expect(() => resolveLift('Unknown Exercise', DEFAULT_SLOT_MAP, LIFT_CATALOG)).toThrow(
      /Unknown exercise slot/,
    );
  });

  it("throws when resolved lift id is not in the catalog", () => {
    const badMap: Record<string, string> = { 'Squat': 'nonexistent-id' };
    expect(() => resolveLift('Squat', badMap, LIFT_CATALOG)).toThrow(
      /not found in catalog/,
    );
  });
});

describe("resolveLift with custom lifts", () => {
  const customSafetyBar: Lift = {
    id: 'custom-safety-bar-squat',
    name: 'Safety Bar Squat',
    classification: 'compound',
    movementProfile: { patterns: ['squat'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
    isCustom: true,
  };

  it("resolves a slot-mapped id to a custom lift not present in the catalog", () => {
    const slotMap: Record<string, string> = { 'SSB': 'custom-safety-bar-squat' };
    const lift = resolveLift('SSB', slotMap, LIFT_CATALOG, [customSafetyBar]);
    expect(lift).toBe(customSafetyBar);
    expect(lift.isCustom).toBe(true);
  });

  it("prefers a custom lift over a catalog entry with the same id (user intent wins)", () => {
    const shadow: Lift = {
      id: 'deadlift',
      name: 'My Deadlift',
      classification: 'compound',
      movementProfile: { patterns: ['hinge'], jointActions: ['flexion', 'extension'], complexity: 'compound' },
      isCustom: true,
    };
    const lift = resolveLift('Deadlift', DEFAULT_SLOT_MAP, LIFT_CATALOG, [shadow]);
    expect(lift).toBe(shadow);
    expect(lift.name).toBe('My Deadlift');
  });

  it("falls back to the catalog when no custom lift matches the resolved id", () => {
    const lift = resolveLift('Deadlift', DEFAULT_SLOT_MAP, LIFT_CATALOG, [customSafetyBar]);
    expect(lift.id).toBe('deadlift');
    expect(lift.isCustom).toBeUndefined();
  });

  it("still throws when the resolved id is in neither the custom list nor the catalog", () => {
    const badMap: Record<string, string> = { 'Squat': 'nonexistent-id' };
    expect(() => resolveLift('Squat', badMap, LIFT_CATALOG, [customSafetyBar])).toThrow(
      /not found in catalog/,
    );
  });
});

// Regression guard (#911 review, second pass): a test asserting only that
// ALL_SLOT_MAP_ALIASES contains a canonical *value* would still pass against
// a reverted implementation equivalent to the old CANONICAL_LIFT_IDS (values
// only) — the assertions on a canonical *key* below are what actually prove
// the fix (a client "is this lift known" check built from this must recognize
// human-typed aliases like "Squat", not just internal ids like "back-squat").
describe("ALL_SLOT_MAP_ALIASES", () => {
  it("contains every DEFAULT_SLOT_MAP key (human-readable aliases), not just its values", () => {
    for (const key of Object.keys(DEFAULT_SLOT_MAP)) {
      expect(ALL_SLOT_MAP_ALIASES).toContain(key);
    }
  });

  it("contains every DEFAULT_SLOT_MAP value (canonical ids)", () => {
    for (const value of Object.values(DEFAULT_SLOT_MAP)) {
      expect(ALL_SLOT_MAP_ALIASES).toContain(value);
    }
  });

  it("contains a genuine display-name key that is not also a value", () => {
    // "Squat" is a key (a human-typed alias) that resolves to "back-squat" —
    // it is never itself a DEFAULT_SLOT_MAP value, so this specifically
    // exercises the keys-half of the union, not just overlap with the values.
    expect(ALL_SLOT_MAP_ALIASES).toContain("Squat");
    expect(Object.values(DEFAULT_SLOT_MAP)).not.toContain("Squat");
  });
});

describe("buildEffectiveSlotMap", () => {
  function makeCustomLift(overrides: Partial<CustomLift> = {}): CustomLift {
    return {
      id: 'custom-1',
      name: 'Wide-Grip CBL Curls',
      classification: 'accessory',
      movementProfile: { patterns: ['pull'], jointActions: ['flexion'], complexity: 'simple' },
      userId: 'user-1',
      isCustom: true,
      createdAt: new Date('2026-01-01'),
      ...overrides,
    };
  }

  it("returns DEFAULT_SLOT_MAP unchanged when there are no custom lifts", () => {
    expect(buildEffectiveSlotMap([])).toEqual(DEFAULT_SLOT_MAP);
  });

  it("merges a custom lift by both its display name and its own id", () => {
    const lift = makeCustomLift();
    const merged = buildEffectiveSlotMap([lift]);
    expect(merged[lift.name]).toBe(lift.id);
    expect(merged[lift.id]).toBe(lift.id);
    // Built-ins are still present, untouched
    expect(merged['Squat']).toBe('back-squat');
  });

  it("lets DEFAULT_SLOT_MAP win when a custom lift's name collides with a built-in key", () => {
    const lift = makeCustomLift({ name: 'Squat', id: 'custom-squat-id' });
    const merged = buildEffectiveSlotMap([lift]);
    // Canonical "Squat" must keep resolving to the shared built-in lift, not this user's custom lift
    expect(merged['Squat']).toBe('back-squat');
    // The custom lift is still reachable directly by its own id
    expect(merged[lift.id]).toBe(lift.id);
  });

  it("merges multiple custom lifts", () => {
    const a = makeCustomLift({ id: 'custom-a', name: 'Custom A' });
    const b = makeCustomLift({ id: 'custom-b', name: 'Custom B' });
    const merged = buildEffectiveSlotMap([a, b]);
    expect(merged['Custom A']).toBe('custom-a');
    expect(merged['Custom B']).toBe('custom-b');
  });

  // Regression guard (#911 review): a custom lift literally named "toString",
  // "constructor", "__proto__", etc. must register (or, once registered, be
  // absent) exactly like any other name — none of these should silently be
  // absorbed by Object.prototype's own members instead of being treated as
  // real, missing, or present keys.
  it.each(['toString', 'constructor', 'valueOf', 'hasOwnProperty'])(
    "correctly registers a custom lift named '%s'",
    (name) => {
      const lift = makeCustomLift({ id: 'custom-weird', name });
      const merged = buildEffectiveSlotMap([lift]);
      expect(merged[name]).toBe('custom-weird');
    },
  );

  it("registers a custom lift literally named '__proto__' (not silently dropped)", () => {
    const lift = makeCustomLift({ id: 'custom-proto', name: '__proto__' });
    const merged = buildEffectiveSlotMap([lift]);
    expect(Object.prototype.hasOwnProperty.call(merged, '__proto__')).toBe(true);
    expect(merged['__proto__']).toBe('custom-proto');
  });

  it("does not resolve an unrecognized name via an inherited Object.prototype member", () => {
    const merged = buildEffectiveSlotMap([]);
    expect(Object.prototype.hasOwnProperty.call(merged, 'toString')).toBe(false);
    expect(Object.prototype.hasOwnProperty.call(merged, 'constructor')).toBe(false);
  });
});

describe("buildImportSlotMap", () => {
  const customLift = (name: string, id: string): CustomLift => ({
    id,
    name,
    classification: 'accessory',
    movementProfile: { patterns: [], jointActions: [], complexity: 'simple' },
    userId: 'user-1',
    isCustom: true,
    createdAt: new Date('2026-01-01'),
  });

  it("keeps every DEFAULT_SLOT_MAP entry's value", () => {
    const merged = buildImportSlotMap([]);
    for (const [slot, id] of Object.entries(DEFAULT_SLOT_MAP)) {
      expect(merged[slot]).toBe(id);
    }
  });

  it("lets a custom lift keep a catalog name that is not reserved", () => {
    const merged = buildImportSlotMap([customLift('Front Squat', 'custom-front-squat')]);
    expect(merged['Front Squat']).toBe('custom-front-squat');
    // The catalog entry stays reachable by id.
    expect(merged['front-squat']).toBe('Front Squat');
  });

  it("does not let a custom lift redirect a DEFAULT_SLOT_MAP name", () => {
    const merged = buildImportSlotMap([customLift('Squat', 'custom-squat')]);
    expect(merged['Squat']).toBe('back-squat');
  });

  it("does not resolve an unrecognized name via an inherited Object.prototype member", () => {
    const merged = buildImportSlotMap([]);
    expect(Object.prototype.hasOwnProperty.call(merged, 'toString')).toBe(false);
  });

  describe("with the lifter's aliases (#1574)", () => {
    it("resolves an alias to what its lift's id resolves to", () => {
      const merged = buildImportSlotMap([customLift('Belt Squat', 'custom-belt-squat')], [
        { name: 'Sqaut', liftId: 'back-squat' },
        { name: 'Incl. Bench', liftId: 'incline-bench-press' },
        { name: 'BSq', liftId: 'custom-belt-squat' },
      ]);
      expect(merged['Sqaut']).toBe('back-squat');
      expect(merged['Incl. Bench']).toBe('Incline Bench Press');
      expect(merged['BSq']).toBe('custom-belt-squat');
    });

    it("skips an alias whose lift is gone", () => {
      const merged = buildImportSlotMap([], [{ name: 'BSq', liftId: 'deleted-custom-lift' }]);
      expect(Object.prototype.hasOwnProperty.call(merged, 'BSq')).toBe(false);
    });

    it("ranks an alias below DEFAULT_SLOT_MAP and custom lifts, and above the catalog", () => {
      const merged = buildImportSlotMap([customLift('Belt Squat', 'custom-belt-squat')], [
        { name: 'Squat', liftId: 'deadlift' },
        { name: 'Belt Squat', liftId: 'deadlift' },
        { name: 'Front Squat', liftId: 'deadlift' },
      ]);
      expect(merged['Squat']).toBe('back-squat');
      expect(merged['Belt Squat']).toBe('custom-belt-squat');
      expect(merged['Front Squat']).toBe('deadlift');
    });

    // A preset's spelling is stored as written (#947), so an alias meaning it must store it too.
    it("resolves an alias of a catalog per-entry alias to that spelling, not its lift's name", () => {
      const merged = buildImportSlotMap([], [{ name: 'Wtd Pullups', liftId: 'Weighted Pull-ups' }]);
      expect(merged['Wtd Pullups']).toBe(merged['Weighted Pull-ups']);
      expect(merged['Wtd Pullups']).toBe('Weighted Pull-ups');
    });

    // A custom lift may be named like a catalog id outside DEFAULT_SLOT_MAP (#1590 review).
    it("resolves a catalog id to the catalog lift even when a custom lift is named like it", () => {
      const merged = buildImportSlotMap([customLift('incline-bench-press', 'custom-1')], [
        { name: 'Incl. Bench', liftId: 'incline-bench-press' },
      ]);
      expect(merged['Incl. Bench']).toBe('Incline Bench Press');
    });

    // Import stores `Back Squat` as written, but its id as the id (#1590 re-review).
    it("resolves an alias of a catalog name to what import stores for that name", () => {
      const merged = buildImportSlotMap([], [{ name: 'Sqaut', liftId: 'Back Squat' }]);
      expect(merged['Sqaut']).toBe(merged['Back Squat']);
      expect(merged['Sqaut']).toBe('Back Squat');
    });

    it("does not resolve an alias through a custom lift's name, only its id", () => {
      const merged = buildImportSlotMap([customLift('Belt Squat', 'custom-belt-squat')], [
        { name: 'BSq', liftId: 'Belt Squat' },
      ]);
      expect(Object.prototype.hasOwnProperty.call(merged, 'BSq')).toBe(false);
    });

    it("does not resolve an alias through a name that is itself an alias", () => {
      const merged = buildImportSlotMap([], [
        { name: 'A', liftId: 'deadlift' },
        { name: 'B', liftId: 'A' },
      ]);
      expect(merged['A']).toBe('deadlift');
      expect(Object.prototype.hasOwnProperty.call(merged, 'B')).toBe(false);
    });
  });

  // Catalog names are recognized by import without becoming reserved: reserving them
  // would refuse custom lifts the guard has always allowed, flip the logger's bodyweight
  // detection for Pull-up, and take "Cable Row" away from a custom lift (#1015).
  it("leaves the custom-lift guard and bodyweight vocabulary alone", () => {
    for (const name of ['Incline Bench Press', 'Pull-up', 'Cable Row']) {
      expect(canonicalAliasFor(name)).toBeUndefined();
      expect(isCanonicalAlias(name)).toBe(false);
      expect(Object.keys(DEFAULT_SLOT_MAP)).not.toContain(name);
    }
  });
});

describe("IMPORT_LIFT_ALIASES", () => {
  it("lists every catalog display name and id, and every slot-map alias", () => {
    expect(LIFT_CATALOG.length).toBeGreaterThan(0);
    for (const lift of LIFT_CATALOG) {
      expect(IMPORT_LIFT_ALIASES).toContain(lift.name);
      expect(IMPORT_LIFT_ALIASES).toContain(lift.id);
    }
    for (const alias of ALL_SLOT_MAP_ALIASES) {
      expect(IMPORT_LIFT_ALIASES).toContain(alias);
    }
  });

  // The wizard falls back to a case-insensitive match, so two entries that differ only
  // by case must refer to one lift or a typed name could land on the wrong one.
  it("never has two case variants that refer to different lifts", () => {
    const merged = buildImportSlotMap([]);
    const liftByLowercase = new Map<string, string>();
    for (const alias of IMPORT_LIFT_ALIASES) {
      const id = builtInLiftFor(merged[alias]!)?.id;
      expect(id).toBeDefined();
      const seen = liftByLowercase.get(alias.toLowerCase());
      if (seen !== undefined) expect({ alias, id }).toEqual({ alias, id: seen });
      liftByLowercase.set(alias.toLowerCase(), id!);
    }
  });
});
