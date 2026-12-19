import { STRENGTH_QUALITIES } from '@lifting-logbook/types/values';
import { GLOSSARY, GLOSSARY_TERMS, glossaryTerm } from './glossary';

// Every <GlossaryLink id> resolving to a defined term is enforced by the compiler:
// `id` is typed GlossaryTermId, derived from GLOSSARY, and `npm run typecheck` is a
// blocking CI gate. No runtime scan of call sites is needed.
describe('glossary data', () => {
  it('gives every term a unique anchor id', () => {
    const ids = GLOSSARY_TERMS.map((t) => t.id);
    expect(new Set(ids).size).toBe(ids.length);
    // Section ids share the page's id namespace (`<id>-heading`), so no term may
    // collide with one either.
    const sectionHeadingIds = GLOSSARY.map((s) => `${s.id}-heading`);
    expect(ids.filter((id) => sectionHeadingIds.includes(id))).toEqual([]);
  });

  it('uses URL-fragment-safe ids', () => {
    for (const { id } of GLOSSARY_TERMS) expect(id).toMatch(/^[a-z0-9-]+$/);
  });

  it('defines the time-structure hierarchy the app labels use', () => {
    for (const id of ['macrocycle', 'mesocycle', 'microcycle', 'workout'] as const) {
      expect(glossaryTerm(id).definition.length).toBeGreaterThan(0);
    }
  });

  it('defines Lift and names Exercise as its synonym (#1045)', () => {
    const lift = glossaryTerm('lift');
    expect(lift.definition.length).toBeGreaterThan(0);
    expect(lift.otherMeanings?.some((m) => /\bexercise\b/i.test(m))).toBe(true);
  });

  it('explains every overloaded term with at least two other meanings', () => {
    const cycle = glossaryTerm('cycle');
    const wave = glossaryTerm('wave');
    expect(cycle.otherMeanings?.length).toBeGreaterThanOrEqual(2);
    expect(wave.otherMeanings?.length).toBeGreaterThanOrEqual(2);
  });

  it('names every focus area in the focus block definition, including the thigh and forearm areas (#2273)', () => {
    const { definition } = glossaryTerm('focus-block');
    expect(definition).toContain(
      'Shoulders, Biceps, Triceps, Back, Chest, Calves, Glutes, Core, Quads, Hamstrings or Forearms',
    );
  });

  it('says what having no saved equipment list means (#2287)', () => {
    expect(glossaryTerm('equipment').definition).toContain('you have everything, which is how the app starts');
  });

  it('defines strength quality and names all eight (#2306)', () => {
    const { kinds } = glossaryTerm('strength-quality');
    expect(kinds?.map((kind) => kind.name)).toEqual(STRENGTH_QUALITIES);
    for (const kind of kinds ?? []) expect(kind.meaning).toMatch(/\.$/);
  });

  it('explains AMRAP in plain words: how far to go, which set it is, what a training max is (#2266)', () => {
    const { definition } = glossaryTerm('amrap');
    expect(definition).not.toMatch(/technical failure/i);
    expect(definition).toContain('until you can’t do another rep with good form');
    expect(definition).toContain('your training max, the number your program works out its weights from');
    expect(definition).toContain('When all the working sets use the same weight, it is the last working set.');
  });
});
