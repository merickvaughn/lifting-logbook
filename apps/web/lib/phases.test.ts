import { DIET_PHASES, TRAINING_PHASES } from '@lifting-logbook/types';
import { DIET_PHASE_LABELS, TRAINING_PHASE_LABELS } from './phases';

// Every value of each union has its label (#1562). The Record types make a missing one a type
// error; this pins the words.
describe('phase labels', () => {
  it('labels every diet phase', () => {
    expect(DIET_PHASES.map((p) => DIET_PHASE_LABELS[p])).toEqual(['Cut', 'Bulk', 'Recomp', 'Maintenance']);
  });

  it('labels every training phase', () => {
    expect(TRAINING_PHASES.map((p) => TRAINING_PHASE_LABELS[p])).toEqual([
      'Hypertrophy',
      'Strength',
      'Power (plyometric)',
      'Peaking',
      'Maintenance',
    ]);
  });
});
