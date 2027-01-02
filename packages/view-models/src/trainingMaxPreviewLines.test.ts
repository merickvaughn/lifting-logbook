import { buildTrainingMaxPreview, parseTrainingMaxes, validateTrainingMaxImport, type TrainingMax } from '@lifting-logbook/core';
import { parseCsvText } from '@lifting-logbook/core/csv';
import type { ImportDelta, ImportSpellingCollision } from '@lifting-logbook/types';
import { initialReviewMaxes, keepCollisionRow } from './importReviewEdits';
import { trainingMaxPreviewLines, unchangedMaxesNote, type EditableMax } from './trainingMaxCommit';

const NOT_MAPPED = { mappedMaxLifts: new Map<string, string>(), maxLiftText: new Map<string, string>() };
const stored = (lift: string, weight: number): TrainingMax => ({ lift, weight, dateUpdated: new Date('2026-01-01') });

// spec: rule-336
describe('trainingMaxPreviewLines (#3303)', () => {
  it('names the stored max a file row replaces, as the server previews it', () => {
    // The tester's file, against an account with maxes stored as Squat and Bench Press.
    const file = ['Date Updated,Lift,Weight', '1/5/2026,Back Squat,305', '1/5/2026,Bench Press,215', '1/5/2026,Deadlift,405'];
    const { valid } = validateTrainingMaxImport(parseTrainingMaxes(parseCsvText(file.join('\n'))));
    const preview = buildTrainingMaxPreview(valid, [stored('Squat', 235), stored('Bench Press', 195)], new Map());

    expect(trainingMaxPreviewLines(initialReviewMaxes(preview), preview.deltas, new Set(), NOT_MAPPED)).toEqual([
      'Squat (Back Squat in your file): 305 lbs, replacing 235 lbs',
      'Bench Press: 215 lbs, replacing 195 lbs',
      // The stored id: this preview has no lift names, where the server's labels say Deadlift.
      'deadlift: 405 lbs, a new max',
    ]);
  });

  it('names a stored max the file repeats unchanged, once, after the maxes it writes', () => {
    // The usability tester's "1 SKIP" had no lift; an older row of the lift isn't listed again.
    const file = [
      'Date Updated,Lift,Weight',
      '1/5/2026,Back Squat,305',
      '1/5/2026,Deadlift,405',
      '1/1/2026,Deadlift,405',
    ];
    const { valid } = validateTrainingMaxImport(parseTrainingMaxes(parseCsvText(file.join('\n'))));
    const preview = buildTrainingMaxPreview(valid, [stored('Squat', 235), stored('deadlift', 405)], new Map());

    expect(trainingMaxPreviewLines(initialReviewMaxes(preview), preview.deltas, new Set(), NOT_MAPPED)).toEqual([
      'Squat (Back Squat in your file): 305 lbs, replacing 235 lbs',
      'deadlift: 405 lbs, the same as stored, so skipped',
    ]);
    const deadlift = preview.deltas.find((d) => d.kind === 'skip')!.key;
    expect(trainingMaxPreviewLines(initialReviewMaxes(preview), preview.deltas, new Set([deadlift]), NOT_MAPPED)).toEqual([
      'Squat (Back Squat in your file): 305 lbs, replacing 235 lbs',
    ]);
  });

  it('keeps a collision row as a custom lift, and the other row writes the stored max', () => {
    // The server names both rows' max as the stored Squat (#3303 review).
    const collision: ImportSpellingCollision = {
      key: 'back-squat',
      label: 'Back Squat',
      rows: [
        { spelling: 'Back Squat', lift: 'Squat', weight: 305, dateUpdated: '2026-01-05' },
        { spelling: 'Squat', lift: 'Squat', weight: 300, dateUpdated: '2026-01-01' },
      ],
    };
    const review: EditableMax[] = [{ lift: 'Squat', label: 'Squat', weight: '305', date: '2026-01-05' }];
    const { maxes } = keepCollisionRow(review, new Set(), collision, collision.rows[0]!, { id: 'custom-1', name: 'My Back Squat' });
    expect(maxes).toEqual([
      { lift: 'Squat', label: 'Squat', weight: '300', date: '2026-01-01' },
      { lift: 'custom-1', label: 'My Back Squat', weight: '305', date: '2026-01-05' },
    ]);
  });

  it('follows Review: an edited weight, a removed row, a cleared weight and a mapped row', () => {
    const deltas: ImportDelta[] = [
      { key: 'Squat', label: 'Squat', kind: 'update', before: '235', after: '305' },
      { key: 'Bench Press', label: 'Bench Press', kind: 'update', before: '195', after: '215' },
      { key: 'Front Sq.', label: 'Front Sq.', kind: 'create', after: '200' },
      { key: 'Deadlift', label: 'Deadlift', kind: 'create', after: '405' },
    ];
    const review: EditableMax[] = [
      { lift: 'Squat', label: 'Squat', weight: '235' },
      { lift: 'Bench Press', label: 'Bench Press', weight: '215' },
      { lift: 'Front Sq.', label: 'Front Sq.', weight: '200' },
      { lift: 'Deadlift', label: 'Deadlift', weight: '' },
    ];
    const lines = trainingMaxPreviewLines(review, deltas, new Set(['Bench Press']), {
      mappedMaxLifts: new Map([['Front Sq.', 'front-squat']]),
      maxLiftText: new Map([['Front Sq.', ' Front Squat ']]),
    });
    expect(lines).toEqual(['Squat: 235 lbs, the same as stored, so skipped', 'Front Sq. as Front Squat: 200 lbs']);
  });
});

// The tester's account stored Squat 315, Bench Press 225 and Deadlift 405; the file said Back
// Squat 325, Bench Press 235 and Deadlift 405 (#3518).
describe('the file spelling and the unchanged rows (#3518)', () => {
  const file = ['Date Updated,Lift,Weight', '1/5/2026,Back Squat,325', '1/5/2026,Bench Press,235', '1/5/2026,Deadlift,405'];
  const { valid } = validateTrainingMaxImport(parseTrainingMaxes(parseCsvText(file.join('\n'))));
  const preview = buildTrainingMaxPreview(valid, [stored('Squat', 315), stored('Bench Press', 225), stored('deadlift', 405)], new Map());
  const review = initialReviewMaxes(preview);

  it('names the file spelling beside the stored lift it writes, and only where they differ', () => {
    expect(preview.deltas.find((d) => d.key === 'Squat')?.fileLift).toBe('Back Squat');
    // The parser reads "Bench Press" as its id, which isn't the file's spelling to show.
    expect(preview.deltas.find((d) => d.key === 'Bench Press')?.fileLift).toBeUndefined();
    expect(trainingMaxPreviewLines(review, preview.deltas, new Set(), NOT_MAPPED)).toEqual([
      'Squat (Back Squat in your file): 325 lbs, replacing 315 lbs',
      'Bench Press: 235 lbs, replacing 225 lbs',
      'deadlift: 405 lbs, the same as stored, so skipped',
    ]);
  });

  it('says at Review how many rows are stored unchanged and won’t be written', () => {
    expect(review.map((r) => r.lift)).toEqual(['Squat', 'Bench Press']);
    expect(unchangedMaxesNote(review, preview.deltas, new Set())).toBe(
      '1 max in this file is already stored with the same weight, so it isn’t listed here and won’t be written: deadlift 405 lbs.',
    );
    const twoSame = buildTrainingMaxPreview(valid, [stored('Squat', 315), stored('bench-press', 235), stored('deadlift', 405)], new Map());
    expect(unchangedMaxesNote(initialReviewMaxes(twoSame), twoSame.deltas, new Set())).toMatch(/^2 maxes in this file are already stored/);
  });

  it('says nothing when every row changes a max', () => {
    const changed = buildTrainingMaxPreview(valid, [stored('Squat', 315)], new Map());
    expect(unchangedMaxesNote(initialReviewMaxes(changed), changed.deltas, new Set())).toBeNull();
  });
});
