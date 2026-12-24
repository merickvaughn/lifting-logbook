import { act, render, screen } from '@testing-library/react';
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

// The chart's viewBox is as wide as it renders, so a phone doesn't scale its labels down (#2863).
describe('BodyWeightTab chart width', () => {
  const original = globalThis.ResizeObserver;
  afterEach(() => {
    globalThis.ResizeObserver = original;
  });

  it('draws at 600 units wide until it is measured', () => {
    const { container } = renderTab([weighIn('2026-12-01', 182), weighIn('2026-12-09', 181)]);
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 600 200');
  });

  it('takes the rendered width as its viewBox width, and spreads the points across it', () => {
    let report: ((width: number) => void) | undefined;
    globalThis.ResizeObserver = class {
      constructor(private readonly callback: ResizeObserverCallback) {}
      observe() {
        report = (width) => this.callback([{ contentRect: { width } } as ResizeObserverEntry], this as unknown as ResizeObserver);
      }
      unobserve() {}
      disconnect() {}
    } as unknown as typeof ResizeObserver;
    const { container } = renderTab([weighIn('2026-12-01', 182), weighIn('2026-12-09', 181)]);
    act(() => report?.(340));
    expect(container.querySelector('svg')).toHaveAttribute('viewBox', '0 0 340 200');
    // The last point sits at the right padding of the measured width, not of 600.
    expect(container.querySelectorAll('svg circle')[1]).toHaveAttribute('cx', String(340 - 48));
  });
});
