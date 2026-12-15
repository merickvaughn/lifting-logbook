'use client';

import { useId, useState } from 'react';
import type { PhysiqueFindingView, PhysiqueRegionId, PhysiqueRegionView } from '@lifting-logbook/view-models/physique';
import { findingDomId } from './ids';
import styles from './physique.module.css';

interface Shape {
  region: PhysiqueRegionId;
  x: number;
  y: number;
  width: number;
  height: number;
}

/** A shape on both figures; `side` limbs mirror between them. */
const trunk = (region: PhysiqueRegionId, y: number, width: number, height: number): Shape => ({
  region,
  x: 60 - width / 2,
  y,
  width,
  height,
});

/** A limb's two shapes: `near` is the one on the viewer's left. */
function limb(near: PhysiqueRegionId, far: PhysiqueRegionId, x: number, y: number, width: number, height: number): Shape[] {
  return [
    { region: near, x, y, width, height },
    { region: far, x: 120 - x - width, y, width, height },
  ];
}

/**
 * Each figure's shapes in a 120 × 240 box. The front figure faces the viewer, so the lifter's
 * right side is on the viewer's left; the back figure is seen from behind, so it is the other way.
 */
function figureShapes(view: 'front' | 'back'): Shape[] {
  const [nearSide, farSide] = view === 'front' ? (['right', 'left'] as const) : (['left', 'right'] as const);
  const limbs = (name: 'upper_arm' | 'forearm' | 'thigh' | 'calf', x: number, y: number, w: number, h: number) =>
    limb(`${name}_${nearSide}`, `${name}_${farSide}`, x, y, w, h);
  return [
    trunk('neck', 28, 16, 10),
    trunk('shoulders', 38, 60, 12),
    trunk(view === 'front' ? 'chest' : 'back', 50, 48, 30),
    trunk('waist', 80, 44, 22),
    trunk('hips', 102, 48, 20),
    ...limbs('upper_arm', 14, 50, 16, 40),
    ...limbs('forearm', 10, 92, 16, 40),
    ...limbs('thigh', 37, 124, 21, 52),
    ...limbs('calf', 39, 180, 17, 50),
  ];
}

/**
 * The body map (proposal section 6): a front and a back figure, each area shaded by whether it has
 * a finding. It is never the only way in (WCAG 1.1.1, 1.4.1, 2.1.1): every area is also a labelled
 * button beside the figures, saying its findings in words, which a keyboard reaches with Tab; the
 * figures are hidden from assistive technology and only repeat the buttons for a pointer. An area
 * with a finding is hatched as well as tinted, and the chosen one has a heavier outline. Choosing
 * an area lists its findings, each linking to the same finding in the ranked list below.
 */
export default function PhysiqueBodyMap({
  regions,
  findings,
}: {
  regions: readonly PhysiqueRegionView[];
  findings: readonly PhysiqueFindingView[];
}) {
  const [selected, setSelected] = useState<PhysiqueRegionId | null>(null);
  const hatch = `physique-hatch-${useId().replace(/:/g, '')}`;
  const byId = new Map(regions.map((r) => [r.id, r] as const));
  const chosen = selected === null ? undefined : byId.get(selected);
  /** A shape and its button do the same: choose the area, or let it go when it is already chosen. */
  const toggle = (id: PhysiqueRegionId) => setSelected((current) => (current === id ? null : id));

  const shapeClass = (id: PhysiqueRegionId) =>
    [
      styles.shape,
      byId.get(id)?.largest ? styles.shapeFinding : '',
      selected === id ? styles.shapeSelected : '',
    ].join(' ');

  const figure = (view: 'front' | 'back') => (
    <figure className={styles.figure}>
      <svg viewBox="0 0 120 244" className={styles.figureSvg} aria-hidden="true" focusable="false">
        <circle cx="60" cy="15" r="12" className={styles.head} />
        {figureShapes(view).map((shape) => (
          <g key={shape.region} data-region={shape.region} onClick={() => toggle(shape.region)}>
            <rect x={shape.x} y={shape.y} width={shape.width} height={shape.height} rx="5" className={shapeClass(shape.region)} />
            {byId.get(shape.region)?.largest && (
              <rect
                x={shape.x}
                y={shape.y}
                width={shape.width}
                height={shape.height}
                rx="5"
                fill={`url(#${hatch})`}
                className={styles.hatchFill}
              />
            )}
          </g>
        ))}
        <text x="4" y="242" className={styles.sideMark}>
          {view === 'front' ? 'R' : 'L'}
        </text>
        <text x="116" y="242" textAnchor="end" className={styles.sideMark}>
          {view === 'front' ? 'L' : 'R'}
        </text>
      </svg>
      <figcaption className={styles.figcaption}>{view === 'front' ? 'Front' : 'Back'}</figcaption>
    </figure>
  );

  return (
    <div className={styles.map}>
      {/* The hatching, defined apart from the figures, so the key's swatches keep it if the figures are hidden. */}
      <svg className={styles.srOnly} aria-hidden="true" focusable="false">
        <defs>
          <pattern id={hatch} width="6" height="6" patternUnits="userSpaceOnUse" patternTransform="rotate(45)">
            <line x1="0" y1="0" x2="0" y2="6" className={styles.hatchLine} />
          </pattern>
        </defs>
      </svg>
      <div className={styles.figures}>
        {figure('front')}
        {figure('back')}
      </div>
      <div className={styles.key}>
        <p className={styles.muted}>
          Choose an area to see its findings. An area with a finding is hatched and says how many it has.
        </p>
        <ul className={styles.keyList} aria-label="Body map areas">
          {regions.map((region) => (
            <li key={region.id}>
              <button
                type="button"
                className={`${styles.keyButton} focus-ring`}
                aria-pressed={selected === region.id}
                data-region={region.id}
                onClick={() => toggle(region.id)}
              >
                <svg viewBox="0 0 16 16" className={styles.swatch} aria-hidden="true" focusable="false">
                  <rect x="1" y="1" width="14" height="14" rx="3" className={shapeClass(region.id)} />
                  {region.largest && (
                    <rect x="1" y="1" width="14" height="14" rx="3" fill={`url(#${hatch})`} className={styles.hatchFill} />
                  )}
                </svg>
                {region.text}
              </button>
            </li>
          ))}
        </ul>
      </div>
      <div className={styles.panel} aria-live="polite">
        {chosen && (
          <>
            <h3 className={styles.subheading}>{chosen.label}</h3>
            {chosen.findingIds.length === 0 ?
              <p className={styles.muted}>No findings for this area.</p>
            : <ul className={styles.panelList}>
                {chosen.findingIds.map((id) => {
                  const finding = findings.find((f) => f.id === id);
                  if (finding === undefined) return null;
                  return (
                    <li key={id}>
                      <a href={`#${findingDomId(id)}`}>
                        {finding.title}: {finding.checkLabel}
                      </a>{' '}
                      — {finding.summary}
                    </li>
                  );
                })}
              </ul>
            }
          </>
        )}
      </div>
    </div>
  );
}
