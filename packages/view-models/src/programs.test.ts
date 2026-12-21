import { PRESET_BASE_SPECS, PROGRAM_LENGTHS, builtInComplexFor, complexIdOf } from '@lifting-logbook/core';
import { PROGRAMS, catalogProgramFor, presetIdFor, templateSeedSpecs } from './programs';

// Guards the single-source-of-truth wiring (issue #680): a program's advertised
// onboarding length must equal the canonical core registry length, so the two
// can never silently drift.
describe('PROGRAMS ↔ PROGRAM_LENGTHS reconciliation', () => {
  it('derives advertised weeks from the canonical registry for every registered program', () => {
    for (const [id, meta] of Object.entries(PROGRAM_LENGTHS)) {
      const card = PROGRAMS.find((p) => p.id === id);
      // Some registry entries (e.g. the seed program '5-3-1') have no onboarding
      // card; only reconcile the ones that appear in both.
      if (!card) continue;
      expect(card.weeks).toBe(meta.lengthWeeks);
    }
  });

  it('advertises Leangains as 12 weeks and RPT as 8 weeks', () => {
    expect(PROGRAMS.find((p) => p.id === 'leangains')?.weeks).toBe(12);
    expect(PROGRAMS.find((p) => p.id === 'rpt')?.weeks).toBe(8);
  });
});

// The Javorek card restates what the preset rows and the complex catalog define (#1818).
describe('Javorek Barbell Complexes card', () => {
  it("lists the complexes' lifts and the preset's days a week", () => {
    const card = PROGRAMS.find((p) => p.id === 'javorek-complexes');
    const rows = PRESET_BASE_SPECS['javorek-complexes'] ?? [];
    const ids = [...new Set(rows.map((r) => complexIdOf(r.lift)))];
    const lifts = [...new Set(ids.flatMap((id) => builtInComplexFor(id ?? '')?.components.map((c) => c.lift) ?? []))];
    expect(card?.lifts).toEqual(lifts);
    expect(card?.daysPerWeek).toBe(new Set(rows.filter((r) => r.week === 1).map((r) => r.offset)).size);
  });
});

// Clone Template seeds from the preset, named by either id space (#976).
describe('templateSeedSpecs', () => {
  it.each(Object.keys(PRESET_BASE_SPECS))('seeds the %s preset by its core id', (id) => {
    expect(templateSeedSpecs(id).length).toBeGreaterThan(0);
  });

  it('seeds every catalog entry that names a preset, by its catalog id', () => {
    const presetCards = PROGRAMS.filter((p) => PRESET_BASE_SPECS[presetIdFor(p.id)]);
    expect(presetCards.map((p) => p.id)).toEqual(expect.arrayContaining(['531', 'rpt', 'leangains']));
    for (const card of presetCards) expect(templateSeedSpecs(card.id).length).toBeGreaterThan(0);
  });

  it('seeds 5/3/1 the same from 531 and 5-3-1', () => {
    expect(templateSeedSpecs('531').length).toBeGreaterThan(0);
    expect(templateSeedSpecs('531')).toEqual(templateSeedSpecs('5-3-1'));
  });

  it('returns nothing for a template with no preset', () => {
    expect(templateSeedSpecs('conjugate')).toEqual([]);
  });
});

describe('catalogProgramFor', () => {
  it('finds 5/3/1 by its core id and its catalog id', () => {
    expect(catalogProgramFor('5-3-1')?.id).toBe('531');
    expect(catalogProgramFor('531')?.id).toBe('531');
  });

  it('returns undefined for a custom program id', () => {
    expect(catalogProgramFor('0b6f1c9e-4a52-4c1e-9d1b-1a2b3c4d5e6f')).toBeUndefined();
  });
});
