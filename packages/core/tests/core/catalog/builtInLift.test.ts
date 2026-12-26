import { DEFAULT_SLOT_MAP, LIFT_CATALOG, PRESET_BASE_SPECS, builtInLiftFor, complexIdOf, lookupLift, resolveLift } from '@src/core';

describe('builtInLiftFor', () => {
  it('resolves every catalog lift by its display name and its id', () => {
    for (const lift of LIFT_CATALOG) {
      expect(builtInLiftFor(lift.name)).toBe(lift);
      expect(builtInLiftFor(lift.id)).toBe(lift);
    }
  });

  it('resolves every DEFAULT_SLOT_MAP slot name to the catalog entry it maps to', () => {
    for (const [alias, catalogId] of Object.entries(DEFAULT_SLOT_MAP)) {
      expect(builtInLiftFor(alias)?.id).toBe(catalogId);
    }
  });

  it('resolves every per-entry alias to the entry that declares it', () => {
    // An alias that collided with another lift's name, id or slot name would silently
    // resolve to that other lift — this is the assertion that rules it out.
    const withAliases = LIFT_CATALOG.filter((lift) => (lift.aliases ?? []).length > 0);
    expect(withAliases.length).toBeGreaterThan(0);
    for (const lift of withAliases) {
      for (const alias of lift.aliases ?? []) {
        expect(builtInLiftFor(alias)).toBe(lift);
      }
    }
  });

  it('keeps per-entry aliases out of DEFAULT_SLOT_MAP', () => {
    // DEFAULT_SLOT_MAP's names are reserved against custom lifts; a lifter may already
    // have a custom lift under a preset alias, so they stay out (issue #1015).
    const slotNames = new Set(Object.keys(DEFAULT_SLOT_MAP));
    for (const lift of LIFT_CATALOG) {
      for (const alias of lift.aliases ?? []) {
        expect(slotNames.has(alias)).toBe(false);
      }
    }
  });

  // The guarantee the muscle and pattern counts rest on: a built-in program's lift that
  // resolves to nothing would drop out of every count as "not counted".
  it('resolves every lift name the built-in presets use, and each has default muscles', () => {
    const presetLifts = [
      // A complex row (#1818) names a built-in complex, whose lifts the complex catalog test checks.
      ...new Set(Object.values(PRESET_BASE_SPECS).flatMap((spec) => spec.map((row) => row.lift)).filter((lift) => complexIdOf(lift) === undefined)),
    ];
    // Guards against a vacuous pass: an empty extraction would satisfy the loop below.
    expect(presetLifts.length).toBeGreaterThan(0);
    for (const name of presetLifts) {
      const lift = builtInLiftFor(name);
      expect({ name, resolved: lift !== undefined }).toEqual({ name, resolved: true });
      expect(lift?.muscles.primary.length).toBeGreaterThan(0);
    }
  });

  describe('preset lifts through DEFAULT_SLOT_MAP (issue #1015)', () => {
    // The preset lift names DEFAULT_SLOT_MAP leaves out on purpose: its names are reserved
    // against custom lifts, and a lifter may already have one under these (ADR-036
    // Amendment 3). Each still resolves as a built-in through builtInLiftFor.
    const SLOT_MAP_EXCEPTIONS: Readonly<Record<string, string>> = {
      // Catalog display names
      'Romanian Deadlift': 'romanian-deadlift',
      'Cable Row': 'cable-row',
      'Leg Curl': 'leg-curl',
      // The 10×10 and Boring But Big (#1825)
      'Dumbbell Lunge': 'dumbbell-lunge',
      'Incline Dumbbell Press': 'incline-db-press',
      'Dumbbell Row': 'db-row',
      'Front Squat': 'front-squat',
      'Lat Pulldown': 'lat-pulldown',
      'Dumbbell Bench Press': 'dumbbell-bench-press',
      'Cable Crunch': 'cable-crunch',
      // Per-entry aliases
      'Weighted Pull-ups': 'pull-up',
      'Incline DB Press': 'incline-db-press',
      'Calf Raises': 'calf-raise',
      'Lateral Raises': 'lateral-raise',
    };
    const presetLifts = [
      // A complex row (#1818) names a built-in complex, whose lifts the complex catalog test checks.
      ...new Set(Object.values(PRESET_BASE_SPECS).flatMap((spec) => spec.map((row) => row.lift)).filter((lift) => complexIdOf(lift) === undefined)),
    ];

    it('extracts the preset lift names', () => {
      // Guards against a vacuous pass: an empty extraction would satisfy every loop below.
      expect(presetLifts.length).toBeGreaterThan(0);
    });

    it.each(presetLifts)('%s resolves through DEFAULT_SLOT_MAP or is a listed exception', (name) => {
      if (name in SLOT_MAP_EXCEPTIONS) {
        expect(() => resolveLift(name, DEFAULT_SLOT_MAP, LIFT_CATALOG)).toThrow(/Unknown exercise slot/);
        expect(builtInLiftFor(name)?.id).toBe(SLOT_MAP_EXCEPTIONS[name]);
      } else {
        expect(resolveLift(name, DEFAULT_SLOT_MAP, LIFT_CATALOG).id).toBe(builtInLiftFor(name)?.id);
      }
    });

    it('lists no exception that no preset uses', () => {
      expect(Object.keys(SLOT_MAP_EXCEPTIONS).filter((name) => !presetLifts.includes(name))).toEqual([]);
    });
  });

  it('resolves the six Leangains/RPT names that previously resolved to nothing', () => {
    expect(builtInLiftFor('Weighted Pull-ups')?.id).toBe('pull-up');
    expect(builtInLiftFor('Incline DB Press')?.id).toBe('incline-db-press');
    expect(builtInLiftFor('Cable Row')?.id).toBe('cable-row');
    expect(builtInLiftFor('Leg Curl')?.id).toBe('leg-curl');
    expect(builtInLiftFor('Calf Raises')?.id).toBe('calf-raise');
    expect(builtInLiftFor('Lateral Raises')?.id).toBe('lateral-raise');
  });

  it('matches exactly — case and whitespace variants miss', () => {
    expect(builtInLiftFor('squat')).toBeUndefined();
    expect(builtInLiftFor(' Squat ')).toBeUndefined();
    expect(builtInLiftFor('calf raises')).toBeUndefined();
  });

  it.each(['toString', 'constructor', 'valueOf', 'hasOwnProperty', '__proto__', ''])(
    'returns undefined for %p',
    (name) => {
      expect(builtInLiftFor(name)).toBeUndefined();
    },
  );
});

// #2845: Cable Lateral Raise is its own lift; the cable spellings find it, the plain ones don't.
describe('lookupLift, Cable Lateral Raise (#2845)', () => {
  it.each(['Cable Lateral Raise', 'Cable Lat Raise', 'C. Lat Raise', 'cable-lateral-raise'])(
    'finds %s as cable-lateral-raise',
    (name) => {
      expect(lookupLift(name, []).builtIn?.id).toBe('cable-lateral-raise');
    },
  );

  it.each(['Lateral Raise', 'Lat Raise', 'Lateral Raises', 'lateral-raise'])('keeps %s on lateral-raise', (name) => {
    expect(lookupLift(name, []).builtIn?.id).toBe('lateral-raise');
  });
});

describe('lookupLift, with a deleted custom lift (#1137, #1293)', () => {
  const deleted = { id: 'custom-9', name: 'Power Clean', archivedAt: '2026-12-01T00:00:00.000Z' };

  it('matches a deleted lift by its id, so its sets keep its name', () => {
    expect(lookupLift('custom-9', [deleted]).custom).toBe(deleted);
    expect(lookupLift('custom-9', [{ ...deleted, archivedAt: undefined, archived: true }]).custom?.name).toBe('Power Clean');
  });

  it('not by a name it shares with a catalog lift, which goes back to the catalog lift', () => {
    const { builtIn, custom } = lookupLift('Power Clean', [deleted]);
    expect(custom).toBeUndefined();
    expect(builtIn?.name).toBe('Power Clean');
    expect(lookupLift('Power Clean', [{ id: 'custom-9', name: 'Power Clean', archived: true }]).custom).toBeUndefined();
  });

  it('still matches a deleted lift by a name no catalog lift has, keeping its settings', () => {
    const dips = { id: 'custom-11', name: 'Weighted Ring Dip Hold', archivedAt: '2026-12-01T00:00:00.000Z', isBodyweightComponent: true };
    expect(lookupLift('Weighted Ring Dip Hold', [dips])).toEqual({ builtIn: undefined, custom: dips });
  });

  it('still prefers a live custom lift of that name', () => {
    const live = { id: 'custom-10', name: 'Power Clean' };
    expect(lookupLift('Power Clean', [deleted, live]).custom).toBe(live);
  });
});
