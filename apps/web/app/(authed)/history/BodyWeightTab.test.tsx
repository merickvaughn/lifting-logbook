import { act, fireEvent, render, screen } from '@testing-library/react';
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

// Edit and Delete sit in one group with a gap, so stacked on a phone they never touch (#2966).
describe('BodyWeightTab weigh-in buttons', () => {
  it('puts each row Edit and Delete in one group', () => {
    renderTab([weighIn('2026-12-01', 182), weighIn('2026-12-05', 181)]);
    for (const date of ['2026-12-01', '2026-12-05']) {
      const edit = screen.getByRole('button', { name: `Edit weigh-in of ${date}` });
      const del = screen.getByRole('button', { name: `Delete weigh-in of ${date}` });
      expect(edit.parentElement).toBe(del.parentElement);
      expect(edit.parentElement?.tagName).toBe('SPAN');
    }
  });
});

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
    expect(axisLabels(container)).toEqual(['182 lbs', '2026-12-01', '2026-12-09']);
    expect(screen.queryByText(/second weigh-in/)).not.toBeInTheDocument();
  });

  it('draws two or more distinct weights, labelled with their unit and the first and last dates (#2864)', () => {
    const { container } = renderTab([weighIn('2026-11-20', 182), weighIn('2026-11-25', 181), weighIn('2026-11-30', 180.5)]);
    expect(
      screen.getByRole('img', { name: 'Body weight from 2026-11-20 to 2026-11-30, between 180.5 and 182 lbs' }),
    ).toBeInTheDocument();
    expect(axisLabels(container)).toEqual(['182 lbs', '180.5 lbs', '2026-11-20', '2026-11-30']);
    expect(container.querySelectorAll('svg circle')).toHaveLength(3);
    expect(screen.queryByText(/second weigh-in/)).not.toBeInTheDocument();
  });
});

// Any weigh-in's date and weight can be read from the chart, by tap, click or keyboard (#2991).
describe('BodyWeightTab chart readout', () => {
  const entries = [weighIn('2026-11-20', 182), weighIn('2026-11-25', 181), weighIn('2026-11-30', 180.5)];
  const readout = () => screen.getByText(/^2026-11-\d\d: /);
  const ring = (container: HTMLElement) => container.querySelector('svg rect[data-picked]');

  it('reads the newest weigh-in first, in a live line, with Later at its end', () => {
    const { container } = renderTab(entries);
    expect(readout()).toHaveTextContent('2026-11-30: 180.5 lbs');
    expect(readout()).toHaveAttribute('aria-live', 'polite');
    expect(screen.getByRole('button', { name: 'Later date' })).toHaveAttribute('aria-disabled', 'true');
    expect(screen.getByRole('button', { name: 'Earlier date' })).toHaveAttribute('aria-disabled', 'false');
    // The ring sits on the newest point, the last of the chart's 600 wide, 48 from its right.
    expect(ring(container)).toHaveAttribute('x', String(600 - 48 - 7));
  });

  it('steps to an earlier and a later weigh-in, and stays put at the ends', () => {
    const { container } = renderTab(entries);
    const earlier = screen.getByRole('button', { name: 'Earlier date' });
    fireEvent.click(earlier);
    expect(readout()).toHaveTextContent('2026-11-25: 181 lbs');
    fireEvent.click(earlier);
    expect(readout()).toHaveTextContent('2026-11-20: 182 lbs');
    expect(earlier).toHaveAttribute('aria-disabled', 'true');
    // A press at the end changes nothing, and the button keeps focus.
    earlier.focus();
    fireEvent.click(earlier);
    expect(readout()).toHaveTextContent('2026-11-20: 182 lbs');
    expect(earlier).toHaveFocus();
    expect(ring(container)).toHaveAttribute('x', String(72 - 7));
    fireEvent.click(screen.getByRole('button', { name: 'Later date' }));
    expect(readout()).toHaveTextContent('2026-11-25: 181 lbs');
  });

  it('says what the dashed line is, and brings the line into view after a pick on the chart only', () => {
    const scroll = jest.fn();
    Element.prototype.scrollIntoView = scroll;
    const { rerender } = renderTab(entries);
    expect(screen.getByText(/a dashed line marks it/)).toBeInTheDocument();
    // Neither a step from the buttons beside the line nor a new weigh-in moves the page.
    fireEvent.click(screen.getByRole('button', { name: 'Earlier date' }));
    rerender(
      <BodyWeightTab entries={[...entries, weighIn('2026-12-02', 180)]} onSaved={jest.fn()} onDeleted={jest.fn()} unit="lbs" />,
    );
    expect(scroll).not.toHaveBeenCalled();
    fireEvent.click(screen.getByRole('img', { name: /^Body weight from/ }));
    expect(scroll).toHaveBeenCalledWith({ block: 'nearest' });
    delete (Element.prototype as Partial<Element>).scrollIntoView;
  });

  it('picks the weigh-in nearest a tap or click on the chart', () => {
    renderTab(entries);
    const chart = screen.getByRole('img', { name: /^Body weight from/ });
    jest.spyOn(chart, 'getBoundingClientRect').mockReturnValue({ left: 100, width: 600 } as DOMRect);
    // 2026-11-25 is in the middle, at 312; a tap at 290 is nearest it, not on it.
    fireEvent.click(chart, { clientX: 100 + 290 });
    expect(readout()).toHaveTextContent('2026-11-25: 181 lbs');
    fireEvent.click(chart, { clientX: 100 + 10 });
    expect(readout()).toHaveTextContent('2026-11-20: 182 lbs');
  });
});

// A small change in weight looks small: the axis spans at least 10 lbs or 5 kg (#2864).
describe('BodyWeightTab chart weight axis', () => {
  // The chart is 200 tall with 20 above and below its plot, so the plot is 160 high, centred on 100.
  const heights = (container: HTMLElement) =>
    Array.from(container.querySelectorAll('svg circle')).map((c) => Number(c.getAttribute('cy')));

  it('draws a 1.4 lb change across about a seventh of the plot, centred, not the whole height', () => {
    const { container } = renderTab([weighIn('2026-12-01', 182.4), weighIn('2026-12-09', 181)]);
    const [high, low] = heights(container);
    expect(low - high).toBeCloseTo((1.4 / 10) * 160);
    expect((high + low) / 2).toBeCloseTo(100);
  });

  it('spans at least 5 kg when the unit is kg', () => {
    const { container } = render(
      <BodyWeightTab
        entries={[
          { date: '2026-12-01', weight: 82, unit: 'kg' },
          { date: '2026-12-09', weight: 81, unit: 'kg' },
        ]}
        onSaved={jest.fn()}
        onDeleted={jest.fn()}
        unit="kg"
      />,
    );
    const [high, low] = heights(container);
    expect(low - high).toBeCloseTo((1 / 5) * 160);
    expect(axisLabels(container).slice(0, 2)).toEqual(['82 kg', '81 kg']);
  });

  it('uses the weigh-ins own range when it is wider than the minimum', () => {
    const { container } = renderTab([weighIn('2026-10-01', 200), weighIn('2026-12-01', 170)]);
    expect(heights(container)).toEqual([20, 180]);
  });

  it('puts the highest and lowest labels level with their points, at least 16 apart', () => {
    const { container } = renderTab([weighIn('2026-12-01', 182.4), weighIn('2026-12-09', 182.2)]);
    const [high, low] = Array.from(container.querySelectorAll('svg text'))
      .slice(0, 2)
      .map((t) => Number(t.getAttribute('y')));
    expect(low - high).toBeGreaterThanOrEqual(16);
    expect((high + low) / 2).toBeCloseTo(100);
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

describe('BodyWeightTab chart change (#2996)', () => {
  it('states the change from the first weigh-in to the last, with its unit and as a percentage', () => {
    renderTab([weighIn('2026-11-20', 182.4), weighIn('2026-11-25', 181), weighIn('2026-11-30', 180.5)]);
    expect(screen.getByText(/^Change/)).toHaveTextContent(
      `Change over 10 days, since 2026-11-20: ${String.fromCodePoint(0x2212)}1.9 lbs (${String.fromCodePoint(0x2212)}1%)`,
    );
  });

  it('says no change, and nothing for a single weigh-in', () => {
    const { rerender } = renderTab([weighIn('2026-11-20', 182), weighIn('2026-11-30', 182)]);
    expect(screen.getByText(/^Change/)).toHaveTextContent('Change over 10 days, since 2026-11-20: no change');
    rerender(<BodyWeightTab entries={[weighIn('2026-11-20', 182)]} onSaved={jest.fn()} onDeleted={jest.fn()} unit="lbs" />);
    expect(screen.queryByText(/^Change/)).not.toBeInTheDocument();
  });
});
