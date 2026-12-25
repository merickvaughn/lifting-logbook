'use client';

import { useEffect, useRef, type MouseEvent } from 'react';
import buttons from '@/components/button.module.css';
import styles from './history.module.css';

/** The index of the x nearest `at`; the first of a tie. */
export function nearestIndex(xs: readonly number[], at: number): number {
  return xs.reduce((best, x, i) => (Math.abs(x - at) < Math.abs((xs[best] ?? x) - at) ? i : best), 0);
}

/**
 * The index of the date nearest a click or tap on a chart, by its place along the time axis, so a
 * thumb needn't land on a point (#2991). `xs` are the dates' x in the chart's viewBox, `viewWidth` its width.
 */
export function pickFromClick(event: MouseEvent<SVGSVGElement>, viewWidth: number, xs: readonly number[]): number {
  const box = event.currentTarget.getBoundingClientRect();
  const at = box.width > 0 ? ((event.clientX - box.left) / box.width) * viewWidth : viewWidth;
  return nearestIndex(xs, at);
}

/** The picked date's index: `picked` when it is one of `dates`, else the newest (#2991). */
export function pickedIndex(dates: readonly string[], picked: string | undefined): number {
  const at = picked === undefined ? -1 : dates.indexOf(picked);
  return at >= 0 ? at : dates.length - 1;
}

/** A dashed line across the chart at the picked date's x (#2991). */
export function ChartGuide({ x, height }: { x: number; height: number }) {
  // Clear of the date labels along the bottom.
  return <line x1={x} x2={x} y1={4} y2={height - 18} className={styles.chartGuide} />;
}

/**
 * A ring around a picked date's point, round or square to match it (#2939, #2991). Drawn as a
 * `rect` either way, so the chart's `circle`s stay its points.
 */
export function PickedRing({ cx, cy, square = false }: { cx: number; cy: number; square?: boolean }) {
  return (
    <rect
      x={cx - 7}
      y={cy - 7}
      width={14}
      height={14}
      rx={square ? 0 : 7}
      className={styles.chartPointPicked}
      data-picked=""
    />
  );
}

/**
 * The picked date's values in words, and buttons that step to the next date either way (#2991).
 * The line is a polite live region, so a step is announced. A button at its end is marked disabled
 * but keeps focus, so a keyboard user isn't dropped to the page.
 */
export function ChartReadout({
  dates,
  picked,
  onPick,
  text,
}: {
  /** Oldest first. */
  dates: readonly string[];
  picked: number;
  onPick: (date: string) => void;
  /** The picked date and its values, as the line shows them. */
  text: string;
}) {
  const step = (by: number) => {
    const next = dates[picked + by];
    if (next !== undefined) onPick(next);
  };
  // A pick made on the chart can leave this line below the screen: bring it into view, but not
  // when the chart first shows the newest date (#2991).
  const box = useRef<HTMLDivElement>(null);
  const shown = useRef(false);
  useEffect(() => {
    if (shown.current) box.current?.scrollIntoView?.({ block: 'nearest' });
    shown.current = true;
  }, [picked]);
  return (
    <div ref={box} className={styles.chartReadout}>
      <p aria-live="polite" className={styles.chartReadoutText}>
        {text}
      </p>
      <p className={styles.chartReadoutHint}>Tap the chart or use these buttons to read another date; a dashed line marks it.</p>
      <button type="button" className={buttons.button} aria-disabled={picked <= 0} onClick={() => step(-1)}>
        <span aria-hidden="true">‹ </span>Earlier date
      </button>
      <button type="button" className={buttons.button} aria-disabled={picked >= dates.length - 1} onClick={() => step(1)}>
        Later date<span aria-hidden="true"> ›</span>
      </button>
    </div>
  );
}
