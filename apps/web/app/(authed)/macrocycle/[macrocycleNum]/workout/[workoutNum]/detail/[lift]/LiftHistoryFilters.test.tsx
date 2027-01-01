import { render, screen } from '@testing-library/react';
import userEvent from '@testing-library/user-event';
import type { LiftRecordResponse } from '@lifting-logbook/types';
import LiftHistoryFilters from './LiftHistoryFilters';

const record = (id: string, extra: Partial<LiftRecordResponse> = {}): LiftRecordResponse => ({
  id,
  program: '5-3-1',
  macrocycleNum: 1,
  workoutNum: 1,
  date: '2026-11-02',
  lift: 'Cable Curl',
  setNum: 1,
  weight: 65,
  reps: 10,
  notes: '',
  ...extra,
});

describe('LiftHistoryFilters — modifications (#1152)', () => {
  it('names the modifications on a set beside its reps', () => {
    render(
      <LiftHistoryFilters
        unit="lbs"
        records={[
          record('modified', { modifications: [{ id: 'm-wide', name: 'Wide grip' }] }),
          record('plain', { setNum: 2 }),
        ]}
      />,
    );

    const [, modified, plain] = screen.getAllByRole('row');
    expect(modified).toHaveTextContent('10 · Wide grip');
    expect(plain?.textContent).not.toContain('·');
  });
});

describe('LiftHistoryFilters — barbell complexes (#1721)', () => {
  it('names the complex and round of a complex set beside its set number, and nothing on an ordinary set', () => {
    render(
      <LiftHistoryFilters
        unit="lbs"
        records={[
          record('in-complex', { lift: 'Power Clean', complex: 'Row, Clean, Press, Front Squat', complexRound: 3 }),
          record('plain', { setNum: 2 }),
        ]}
      />,
    );

    const [, inComplex, plain] = screen.getAllByRole('row');
    expect(inComplex).toHaveTextContent('Complex: Row, Clean, Press, Front Squat, round 3');
    expect(plain?.textContent).not.toContain('Complex:');
  });
});

describe('LiftHistoryFilters — grouped and staged sets (#1746)', () => {
  it('names the partners it is given and a staged set’s later stages', () => {
    render(
      <LiftHistoryFilters
        unit="lbs"
        partners={{ grouped: ['Barbell Row'] }}
        records={[
          record('grouped', { setGroup: 'A', setNum: 2 }),
          record('drop', { setStyle: 'drop', stages: [{ weight: 50, reps: 6 }] }),
          record('rest-pause', { setStyle: 'rest_pause', stages: [{ weight: 65, reps: 3 }] }),
        ]}
      />,
    );

    const [, grouped, drop, restPause] = screen.getAllByRole('row');
    expect(grouped).toHaveTextContent('Superset with Barbell Row, round 2');
    expect(drop).toHaveTextContent('Drop set: then 50 × 6');
    expect(restPause).toHaveTextContent('Rest-pause: 65 × 10 + 3');
  });
});

// #2976: a bodyweight set the logger stored as added load shows, and filters, as its total.
describe('LiftHistoryFilters — bodyweight lifts (#2976)', () => {
  it('shows the total with the added load as a note, and keeps it under a minimum the added load is below', async () => {
    const user = userEvent.setup();
    render(
      <LiftHistoryFilters
        unit="lbs"
        records={[record('chin', { lift: 'Chin-up', weight: 25, reps: 5, loggedBodyWeight: 180 })]}
      />,
    );

    const [, chin] = screen.getAllByRole('row');
    expect(chin).toHaveTextContent('205 lbs');
    expect(chin).toHaveTextContent('+25 lbs added');

    await user.type(screen.getByLabelText('Min weight (lbs)'), '200');
    expect(screen.getAllByRole('row')).toHaveLength(2);
    expect(screen.getByRole('status')).toBeEmptyDOMElement();
  });

  it('says how many sets a filter kept', async () => {
    const user = userEvent.setup();
    render(<LiftHistoryFilters unit="lbs" records={[record('a'), record('b', { date: '2026-12-07' })]} />);
    await user.type(screen.getByLabelText('Date contains'), '2026-12');
    expect(screen.getByRole('status')).toHaveTextContent('1 of 2 sets');
  });
});
