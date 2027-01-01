import type { TrainingMax } from '../../models';
import { onStoredTrainingMaxLifts } from './storedTrainingMaxLifts';

const max = (lift: string, weight = 100): TrainingMax => ({ lift, weight, dateUpdated: new Date('2026-01-05') });
const liftsOf = (incoming: string[], stored: string[]) =>
  onStoredTrainingMaxLifts(incoming.map((lift) => max(lift)), stored.map((lift) => max(lift))).map((m) => m.lift);

// spec: rule-336
describe('onStoredTrainingMaxLifts (#3303)', () => {
  it('puts a catalog lift under the spelling its stored max has', () => {
    // As the import validates them: `Bench Press` resolves to its id, `Back Squat` stays a name.
    expect(liftsOf(['Back Squat', 'bench-press'], ['Squat', 'Bench Press'])).toEqual(['Squat', 'Bench Press']);
  });

  it('keeps a spelling that is stored as it is', () => {
    expect(liftsOf(['Squat', 'back-squat'], ['Squat', 'back-squat'])).toEqual(['Squat', 'back-squat']);
  });

  it('keeps the file spelling when the lift has no stored max', () => {
    expect(liftsOf(['Back Squat', 'bench-press'], ['Deadlift'])).toEqual(['Back Squat', 'bench-press']);
  });

  it('prefers a stored name over the bare id, then the first in sort order', () => {
    expect(liftsOf(['Back Squat'], ['back-squat', 'Squat'])).toEqual(['Squat']);
    expect(liftsOf(['back-squat'], ['Squat', 'Back Squat'])).toEqual(['Back Squat']);
  });

  it('matches a custom lift or an unknown name only by its exact spelling', () => {
    expect(liftsOf(['custom-abc', 'My Press'], ['custom-xyz', 'my press'])).toEqual(['custom-abc', 'My Press']);
  });

  it('keeps each row’s weight and date', () => {
    const [row] = onStoredTrainingMaxLifts([max('Back Squat', 305)], [max('Squat', 235)]);
    expect(row).toEqual({ lift: 'Squat', weight: 305, dateUpdated: new Date('2026-01-05') });
  });
});
