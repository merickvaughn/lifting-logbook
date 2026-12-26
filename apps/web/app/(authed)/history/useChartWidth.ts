'use client';

import { useCallback, useRef, useState } from 'react';

/**
 * The rendered width of a chart's SVG, in CSS pixels, for use as its viewBox width, so one SVG unit
 * is one pixel and its labels show at their font size on a phone rather than scaled down (#2863).
 * Until the SVG is measured (server render, tests, no ResizeObserver) the width is `fallback`.
 */
export function useChartWidth(fallback: number): [(svg: SVGSVGElement | null) => void, number] {
  const [width, setWidth] = useState(fallback);
  const observer = useRef<ResizeObserver | null>(null);
  const ref = useCallback((svg: SVGSVGElement | null) => {
    observer.current?.disconnect();
    observer.current = null;
    if (!svg || typeof ResizeObserver === 'undefined') return;
    observer.current = new ResizeObserver(([entry]) => {
      const measured = Math.round(entry?.contentRect.width ?? 0);
      if (measured > 0) setWidth(measured);
    });
    observer.current.observe(svg);
  }, []);
  return [ref, width];
}
