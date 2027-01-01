import { defaultMuscleTargetsFor } from '@lifting-logbook/core';
import type { LiftMetadataResponse, LiftModificationResponse, MuscleTargets } from '@lifting-logbook/types';
import {
  demoUrlToSave,
  emptyLiftMetadata,
  liftEditorForm,
  liftMetadataPatch,
  modificationSave,
  muscleSource,
  sameMuscles,
} from './liftEditor';
import { EMPTY_PROGRESSION_DRAFT } from './progression';

const row = (lift: string, fields: Partial<LiftMetadataResponse> = {}): LiftMetadataResponse => ({
  ...emptyLiftMetadata(lift),
  ...fields,
});

describe('liftEditorForm (#3523)', () => {
  it('fills the form from the lift’s own row, with the link the workouts show', () => {
    const form = liftEditorForm([row('Bench Press', { foundational: true, demoUrl: 'https://a.example' })], [], 'Bench Press');
    expect(form.metadata).toMatchObject({ lift: 'Bench Press', foundational: true, demoUrl: 'https://a.example' });
    expect(form.defaultMuscles).toEqual(defaultMuscleTargetsFor('Bench Press'));
  });

  it('reads a row stored under the URL-encoded name the old editor saved (#1017)', () => {
    const form = liftEditorForm([row('Bench%20Press', { substitutions: ['Dips'] })], [], 'Bench Press');
    expect(form.metadata).toMatchObject({ lift: 'Bench Press', substitutions: ['Dips'] });
  });

  it('with no row of its own, follows the row under the lift’s other spelling (#2293)', () => {
    const form = liftEditorForm([row('bench-press', { foundational: true })], [], 'Bench Press');
    expect(form.metadata).toMatchObject({ lift: 'Bench Press', foundational: true });
  });

  it('starts empty for a lift with no row', () => {
    expect(liftEditorForm([], [], 'Bench Press').metadata).toEqual(emptyLiftMetadata('Bench Press'));
  });

  it('names the other spellings with a link, and none when the custom lifts weren’t read', () => {
    const rows = [row('Bench Press', { demoUrl: 'https://a.example' }), row('bench-press', { demoUrl: 'https://b.example' })];
    expect(liftEditorForm(rows, [], 'Bench Press').otherLinks).toEqual(['bench-press']);
    expect(liftEditorForm(rows, null, 'Bench Press').otherLinks).toEqual([]);
  });
});

describe('muscleSource', () => {
  const defaults: MuscleTargets = { primary: ['Chest'], secondary: ['Triceps'] };

  it('counts lists equal to the defaults, in any case or order, as the defaults', () => {
    expect(sameMuscles(['chest', 'Triceps'], ['Triceps', 'Chest'])).toBe(true);
    expect(muscleSource(['chest'], ['triceps'], defaults)).toEqual({ usesDefaults: true, source: 'Built-in defaults.' });
  });

  it('says where the muscles come from', () => {
    expect(muscleSource([], [], defaults).source).toBe('Built-in defaults, which apply when both lists are empty.');
    expect(muscleSource(['Lats'], [], defaults)).toEqual({ usesDefaults: false, source: 'Your own.' });
    expect(muscleSource([], [], null).source).toBe('None set. This lift’s sets aren’t counted toward any muscle.');
  });
});

describe('demoUrlToSave', () => {
  it('trims, saves blank as none, and adds https:// to a link typed without a scheme', () => {
    expect(demoUrlToSave('  ')).toBeNull();
    expect(demoUrlToSave(' www.example.com/x ')).toBe('https://www.example.com/x');
    expect(demoUrlToSave('http://example.com')).toBe('http://example.com');
  });
});

describe('liftMetadataPatch', () => {
  const draft = {
    primary: ['Chest'],
    secondary: ['Triceps'],
    substitutions: ['Dips'],
    foundational: true,
    progression: EMPTY_PROGRESSION_DRAFT,
    demoUrl: 'example.com/v',
  };

  it('sends lists equal to the defaults empty, and says the link changed', () => {
    expect(liftMetadataPatch(draft, { primary: ['Chest'], secondary: ['Triceps'] }, null)).toEqual({
      body: {
        muscleGroups: [],
        secondaryMuscleGroups: [],
        substitutions: ['Dips'],
        foundational: true,
        progression: null,
        progressionIncrement: null,
        repsLow: null,
        repsHigh: null,
        demoUrl: 'https://example.com/v',
      },
      link: 'https://example.com/v',
      linkChanged: true,
    });
  });

  it('sends the lifter’s own muscles, and an unchanged link as unchanged', () => {
    const patch = liftMetadataPatch(draft, null, 'https://example.com/v');
    expect(patch).toMatchObject({ body: { muscleGroups: ['Chest'], secondaryMuscleGroups: ['Triceps'] }, linkChanged: false });
  });

  it('returns the progression’s error', () => {
    const bad = { ...draft, progression: { ...EMPTY_PROGRESSION_DRAFT, type: 'linear' as const, repsLow: '8', repsHigh: '5' } };
    expect(liftMetadataPatch(bad, null, null)).toHaveProperty('error');
  });
});

describe('modificationSave', () => {
  const saved: LiftModificationResponse = {
    id: 'm1',
    lift: 'Bench Press',
    name: 'Paused',
    description: '',
    maxMode: 'none',
    takesAmount: false,
    defaultAmount: null,
    createdAt: '2026-01-01T00:00:00.000Z',
  };
  const draft = { name: 'Paused', description: '', maxMode: 'none' as const, takesAmount: false, defaultAmount: '', max: '' };

  it('sends only what changed', () => {
    expect(modificationSave(saved, { ...draft, name: ' Long pause ', maxMode: 'own', max: '225' })).toEqual({
      changes: { name: 'Long pause', maxMode: 'own' },
      weight: 225,
    });
    expect(modificationSave(saved, draft)).toEqual({ changes: {}, weight: undefined });
  });

  it('sends a default amount only while it takes one', () => {
    expect(modificationSave(saved, { ...draft, takesAmount: true, defaultAmount: '20' })).toEqual({
      changes: { takesAmount: true, defaultAmount: 20 },
      weight: undefined,
    });
  });

  it('says what to fix', () => {
    expect(modificationSave(saved, { ...draft, name: ' ' })).toEqual({ error: 'Enter a name.' });
    expect(modificationSave(saved, { ...draft, maxMode: 'own', max: '0' })).toEqual({ error: 'Enter a max above 0.' });
    expect(modificationSave(saved, { ...draft, takesAmount: true, defaultAmount: '-1' })).toEqual({
      error: 'Enter a default amount of 0 or more.',
    });
  });
});
