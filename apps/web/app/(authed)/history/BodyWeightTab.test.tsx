import { render, screen } from '@testing-library/react';
import type { BodyWeightResponse } from '@lifting-logbook/types';
import BodyWeightTab from './BodyWeightTab';

jest.mock('@/lib/client-api', () => ({
  recordBodyWeight: jest.fn(),
  deleteBodyWeight: jest.fn(),
  fetchBodyWeightNoteCandidates: jest.fn(),
  recordBodyWeights: jest.fn(),
}));
jest.mock('@/lib/log-client-error', () => ({ logClientError: jest.fn() }));

const weighIn = (date: string, weight: number): BodyWeightResponse => ({ date, weight, unit: 'lbs' });

function renderTab(entries: BodyWeightResponse[]) {
  return render(<BodyWeightTab entries={entries} onSaved={jest.fn()} onDeleted={jest.fn()} unit="lbs" />);
}

/** The chart's axis labels, top to bottom. */
function axisLabels(container: HTMLElement): string[] {
  return Array.from(container.querySelectorAll('svg text')).map((t) => t.textContent ?? '');
}

// The weight chart with fewer than two distinct points (#2848).
describe('BodyWeightTab chart', () => {
  it('draws no chart for one weigh-in, and says when one appears', () => {
    const { container } = renderTab([weighIn('2026-12-01', 182.4)]);
    expect(screen.queryByRole('img')).not.toBeInTheDocument();
    expect(container.querySelector('svg')).toBeNull();
    expect(screen.getByText('Your weight chart starts with your second weigh-in.')).toBeInTheDocument();
    // The weigh-in itself is still listed.
    expect(screen.getByRole('table', { name: 'Weigh-ins, newest first' })).toHaveTextContent('182.4 lbs');
  });

  it('labels a weight once when every weigh-in has it', () => {
    const { container } = renderTab([weighIn('2026-12-01', 182), weighIn('2026-12-05', 182), weighIn('2026-12-09', 182)]);
    expect(screen.getByRole('img', { name: 'Body weight from 2026-12-01 to 2026-12-09, steady at 182 lbs' })).toBeInTheDocument();
    expect(axisLabels(container)).toEqual(['182']);
    expect(screen.queryByText(/second weigh-in/)).not.toBeInTheDocument();
  });

  it('draws two or more distinct weights as before, labelled at the top and bottom', () => {
    const { container } = renderTab([weighIn('2026-11-20', 182), weighIn('2026-11-25', 181), weighIn('2026-11-30', 180.5)]);
    expect(
      screen.getByRole('img', { name: 'Body weight from 2026-11-20 to 2026-11-30, between 180.5 and 182 lbs' }),
    ).toBeInTheDocument();
    expect(axisLabels(container)).toEqual(['182', '180.5']);
    expect(container.querySelectorAll('svg circle')).toHaveLength(3);
    expect(screen.queryByText(/second weigh-in/)).not.toBeInTheDocument();
  });
});
