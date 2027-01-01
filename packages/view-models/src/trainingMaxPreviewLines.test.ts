import { buildTrainingMaxPreview, parseTrainingMaxes, validateTrainingMaxImport, type TrainingMax } from '@lifting-logbook/core';
import { parseCsvText } from '@lifting-logbook/core/csv';
import type { ImportDelta, ImportSpellingCollision } from '@lifting-logbook/types';
import { initialReviewMaxes, keepCollisionRow } from './importReviewEdits';
import { trainingMaxPreviewLines, type EditableMax } from './trainingMaxCommit';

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
      'Squat: 305 lbs, replacing 235 lbs',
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
      'Squat: 305 lbs, replacing 235 lbs',
      'deadlift: 405 lbs, the same as stored, so skipped',
    ]);
    const deadlift = preview.deltas.find((d) => d.kind === 'skip')!.key;
    expect(trainingMaxPreviewLines(initialReviewMaxes(preview), preview.deltas, new Set([deadlift]), NOT_MAPPED)).toEqual([
      'Squat: 305 lbs, replacing 235 lbs',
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
