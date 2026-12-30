'use client';

import Link from 'next/link';
import { useCallback, useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react';
import {
  convertWeight,
  daysLeft,
  focusSettingsFor,
  formatWeight,
  nextStart,
  rangeLabel,
} from '@lifting-logbook/core';
import type {
  BodyWeightResponse,
  EquipmentItem,
  FocusBlockResponse,
  FocusBlockStatus,
  FocusBlockSummaryResponse,
  FocusTarget,
  PhaseSetting,
  PhaseStretchResponse,
  WeightUnit,
} from '@lifting-logbook/types';
import {
  FOCUS_AREAS,
  FOCUS_TARGETS,
} from '@lifting-logbook/types/values';
import { PHASE_SETTING_LABELS, stretchLabel } from '@/lib/phases';
import { formatDay } from '@lifting-logbook/view-models/supplements';
import {
  createFocusBlock,
  deleteFocusBlock,
  fetchEquipment,
  fetchFocusBlocks,
  fetchFocusBlockSummary,
} from '@/lib/client-api';
import { withEquipmentFallback } from '@/lib/equipment-timeout';
import {
  autoRollSource,
  barPlacement,
  blockWeek,
  calendarWindow,
  focusLanes,
  monthTicks,
  todayOffset,
  type CalendarWindow,
  type DatedPhase,
} from '@/lib/focusCalendar';
import { SelectOptions } from '@/components/form/Select';
import { focusAreaColor, focusTargetOptions } from '@/lib/focusDisplay';
import { localToday } from '@/lib/calendarDay';
import {
  FOCUS_PROGRESSION_LABELS,
  nextMonthName,
  OVERLAP_LABELS,
  RENEW_WINDOW_DAYS,
  runLabel,
  SELECTION_LABELS,
  shortDate,
} from '@lifting-logbook/view-models';
import { logClientError } from '@/lib/log-client-error';
import ConfirmRemove from '../programs/focus/ConfirmRemove';
import styles from './FocusCalendar.module.css';

const STATUS_LABELS: Record<FocusBlockStatus, string> = {
  active: 'Active',
  ended: 'Ended',
  queued: 'Queued',
};

type Selection = { kind: 'phase'; index: number } | { kind: 'block'; id: string } | { kind: 'stretch'; id: string };

interface Props {
  phases: DatedPhase[];
  unit: WeightUnit;
  /** The lifter's weigh-ins, all of them: the window is only known here (#1631). */
  bodyWeights?: BodyWeightResponse[];
  /** The page couldn't read the weigh-ins, which the Body weight row says. */
  bodyWeightsFailed?: boolean;
  /**
   * The lifter's diet and training phase stretches (#1564), all of them: the window is only known
   * here. Null when the page couldn't read them, which the two phase rows say. (Unlike body
   * weights, failure is null rather than a separate flag: the rows show either the stretches or
   * the failure, never both, so one prop can't disagree with itself. Left out, it means none.)
   */
  phaseStretches?: readonly PhaseStretchResponse[] | null;
}

const NO_BODY_WEIGHTS: BodyWeightResponse[] = [];
const NO_PHASE_STRETCHES: PhaseStretchResponse[] = [];

function placementStyle(start: string, end: string, view: CalendarWindow): CSSProperties | null {
  const placement = barPlacement(start, end, view);
  return placement && { left: `${placement.left}%`, width: `${placement.width}%` };
}

function Dot({ area }: { area: FocusTarget }) {
  return <span className={styles.dot} style={{ background: focusAreaColor(area) }} aria-hidden="true" />;
}

export default function FocusCalendar({
  phases,
  unit,
  bodyWeights = NO_BODY_WEIGHTS,
  bodyWeightsFailed = false,
  phaseStretches = NO_PHASE_STRETCHES,
}: Props) {
  // Set after mount: the server doesn't know the user's calendar day (ADR-039 §5), and
  // rendering it on the server would mismatch on hydration.
  const [today, setToday] = useState<string | null>(null);
  const [blocks, setBlocks] = useState<FocusBlockResponse[] | null>(null);
  const [loadError, setLoadError] = useState(false);
  const [selection, setSelection] = useState<Selection | null>(null);
  /** The focus block just removed, named for the message that says so (#2452). */
  const [removed, setRemoved] = useState<string | null>(null);
  const focusHeading = useRef<HTMLHeadingElement>(null);
  const select = (next: Selection) => {
    setRemoved(null);
    setSelection(next);
  };

  // Only the latest fetch may land, so a slow earlier one can't bring back a cancelled block.
  const latestLoad = useRef(0);
  const shownDay = useRef<string | null>(null);

  const load = useCallback(async (day: string) => {
    const request = ++latestLoad.current;
    try {
      const fresh = await fetchFocusBlocks(day);
      if (request !== latestLoad.current) return;
      setBlocks(fresh);
      setLoadError(false);
    } catch (err) {
      logClientError('fetchFocusBlocks', err, { today: day });
      if (request === latestLoad.current) setLoadError(true);
    }
  }, []);

  // Reads the day again when the tab comes back, so a page left open past midnight moves on.
  useEffect(() => {
    const sync = () => {
      const day = localToday();
      if (day === shownDay.current) return;
      shownDay.current = day;
      setToday(day);
      void load(day);
    };
    const onVisible = () => {
      if (document.visibilityState === 'visible') sync();
    };
    sync();
    document.addEventListener('visibilitychange', onVisible);
    return () => document.removeEventListener('visibilitychange', onVisible);
  }, [load]);

  if (!today) {
    return (
      <main className={styles.page}>
        <h1 className={styles.title}>Calendar</h1>
        <p className={styles.sub}>Loading…</p>
      </main>
    );
  }

  const view = calendarWindow(today);
  const lanes = blocks ? focusLanes(blocks, view) : [];
  const todayLeft = `${todayOffset(today, view)}%`;
  const ticks = monthTicks(view);
  const grid = (
    <>
      {ticks.map((tick) => (
        <span key={tick.start} className={styles.gridLine} style={{ left: `${tick.left}%` }} aria-hidden="true" />
      ))}
      <span className={styles.todayLine} style={{ left: todayLeft }} aria-hidden="true" />
    </>
  );

  const programInView = phases.some((p) => barPlacement(p.start, p.end, view));
  const hasBars = programInView || lanes.length > 0;
  const selectedPhase = selection?.kind === 'phase' ? phases[selection.index] : undefined;
  const selectedBlock =
    selection?.kind === 'block' ? blocks?.find((b) => b.id === selection.id) : undefined;
  const selectedStretch =
    selection?.kind === 'stretch' ? phaseStretches?.find((s) => s.id === selection.id) : undefined;

  return (
    <main className={styles.page}>
      <h1 className={styles.title}>Calendar</h1>
      <p className={styles.sub}>
        The program and focus blocks run on separate timelines.{hasBars && ' Tap a bar for details.'}
      </p>

      <div className={styles.gantt}>
        <div className={`${styles.row} ${styles.headRow}`}>
          <span className={styles.label} />
          <div className={styles.track}>
            {ticks.map((tick, i) => (
              // As wide as its month, so a "Jan ’27" with no room on one line wraps the year.
              <span
                key={tick.start}
                className={styles.month}
                style={{ left: `${tick.left}%`, width: `${(ticks[i + 1]?.left ?? 100) - tick.left}%` }}
              >
                {tick.label}
              </span>
            ))}
            <span className={styles.todayLabel} style={{ left: todayLeft }}>
              Today
            </span>
          </div>
        </div>

        <div className={styles.row}>
          <div className={styles.label}>
            <h2 className={styles.rowHeading}>Program</h2>
          </div>
          <div className={styles.track}>
            {grid}
            {!programInView && (
              <span className={styles.trackNote}>
                <span>
                  {phases.length === 0 ? (
                    <>
                      No current macrocycle. <Link href="/programs">Choose a program</Link>
                    </>
                  ) : (
                    'No program phases in this window.'
                  )}
                </span>
              </span>
            )}
            {phases.map((phase, index) => {
              const style = placementStyle(phase.start, phase.end, view);
              if (!style) return null;
              const selected = selectedPhase === phase;
              const deload = phase.type === 'deload';
              return (
                <button
                  key={`${phase.name}-${phase.start}`}
                  type="button"
                  className={[styles.bar, styles.program, deload && styles.deload, selected && styles.selected]
                    .filter(Boolean)
                    .join(' ')}
                  style={style}
                  aria-label={`${phase.name}, ${runLabel(phase.start, phase.end)}`}
                  aria-pressed={selected}
                  title={phase.name}
                  onClick={() => select({ kind: 'phase', index })}
                >
                  {deload ? '' : phase.name}
                </button>
              );
            })}
          </div>
        </div>

        {(['diet', 'training'] as const).map((setting) => (
          <PhaseRow
            key={setting}
            setting={setting}
            stretches={phaseStretches}
            view={view}
            grid={grid}
            selectedId={selection?.kind === 'stretch' ? selection.id : null}
            onSelect={(id) => select({ kind: 'stretch', id })}
          />
        ))}

        <BodyWeightRow entries={bodyWeights} failed={bodyWeightsFailed} view={view} unit={unit} grid={grid} />

        <h2 ref={focusHeading} tabIndex={-1} className={styles.divider}>
          Focus
        </h2>
        {lanes.map((lane) => (
          <div className={styles.row} key={lane.series}>
            <div className={styles.label}>
              <h3 className={styles.laneHeading}>{lane.label}</h3>
            </div>
            <div className={styles.track}>
              {grid}
              {lane.blocks.map((block) => {
                const placed = placementStyle(block.rangeStart, block.rangeEnd, view);
                if (!placed) return null;
                const selected = selectedBlock?.id === block.id;
                const style = { ...placed, '--area-color': focusAreaColor(block.area) } as CSSProperties;
                return (
                  <button
                    key={block.id}
                    type="button"
                    className={[styles.bar, styles[block.status], selected && styles.selected]
                      .filter(Boolean)
                      .join(' ')}
                    style={style}
                    aria-label={`${block.area} focus block, ${rangeLabel(block)}, ${block.status}`}
                    aria-pressed={selected}
                    title={`${block.area} · ${rangeLabel(block)}`}
                    onClick={() => select({ kind: 'block', id: block.id })}
                  >
                    {block.area}
                  </button>
                );
              })}
            </div>
          </div>
        ))}
        {blocks && lanes.length === 0 && (
          <p className={styles.empty}>
            No focus blocks yet. <Link href="/programs/focus">Add one in Programs</Link>.
          </p>
        )}
        {!blocks && !loadError && <p className={styles.empty}>Loading focus blocks…</p>}
        {loadError && (
          <p className={styles.error} role="alert">
            {blocks
              ? // A refresh after a save or a day change: what's shown is still good.
                'Couldn’t refresh the calendar. Reload the page to see the latest.'
              : 'Couldn’t load your focus blocks. Reload the page to try again.'}
          </p>
        )}
      </div>

      <div className={styles.legend} aria-hidden="true">
        <span>
          <i className={`${styles.swatch} ${styles.active}`} />
          Active
        </span>
        <span>
          <i className={`${styles.swatch} ${styles.ended}`} />
          Ended
        </span>
        <span>
          <i className={`${styles.swatch} ${styles.queued}`} />
          Queued
        </span>
        <span>
          <i className={styles.swatchToday} />
          Today
        </span>
      </div>

      {/* Always in the page, so a screen reader hears it change. */}
      <div role="status">{removed && <p className={styles.hint}>Removed the {removed} focus block.</p>}</div>

      {selectedPhase && <PhaseDetail phase={selectedPhase} />}
      {selectedStretch && <StretchDetail stretch={selectedStretch} />}
      {selectedBlock && blocks && (
        <BlockDetail
          key={selectedBlock.id}
          block={selectedBlock}
          blocks={blocks}
          today={today}
          unit={unit}
          onChanged={async (apply, gone) => {
            // Shown at once, so the result doesn't depend on the refetch succeeding.
            setBlocks((current) => current && apply(current));
            if (gone) {
              // The button that had focus goes with the card, so focus moves to the lanes' heading.
              focusHeading.current?.focus();
              setRemoved(`${gone.area} (${rangeLabel(gone)})`);
              setSelection(null);
            }
            await load(today);
          }}
        />
      )}
    </main>
  );
}

/**
 * A Diet phase or Training phase row (#1564): each of the lifter's stretches of that setting as a
 * band labelled with its value. An open stretch runs to the view's end. A band is a button, like
 * the other bars: tapping it shows its dates and where to change it, which a phone can't hover
 * for. `stretches` is null when the page couldn't read them.
 */
function PhaseRow({
  setting,
  stretches,
  view,
  grid,
  selectedId,
  onSelect,
}: {
  setting: PhaseSetting;
  stretches: readonly PhaseStretchResponse[] | null;
  view: CalendarWindow;
  grid: ReactNode;
  selectedId: string | null;
  onSelect: (id: string) => void;
}) {
  const bands = (stretches ?? [])
    .filter((s) => s.setting === setting)
    .map((s) => ({ stretch: s, style: placementStyle(s.startDate, s.endDate ?? view.end, view) }))
    .filter((b): b is { stretch: PhaseStretchResponse; style: CSSProperties } => b.style !== null);

  return (
    <div className={styles.row}>
      <div className={styles.label}>
        <h2 className={styles.rowHeading}>{PHASE_SETTING_LABELS[setting]}</h2>
      </div>
      <div className={styles.track}>
        {grid}
        {bands.length === 0 && (
          <span className={styles.trackNote}>
            <span>
              {stretches === null ? (
                'Couldn’t load your phases.'
              ) : (
                <>
                  None in view. <Link href="/settings/phases">Add in Settings</Link>
                </>
              )}
            </span>
          </span>
        )}
        {bands.map(({ stretch, style }) => {
          const label = stretchLabel(stretch);
          const name = `${label}, ${stretchSpan(stretch)}`;
          const selected = stretch.id === selectedId;
          return (
            <button
              key={stretch.id}
              type="button"
              className={[styles.phaseBand, selected && styles.selected].filter(Boolean).join(' ')}
              style={style}
              aria-label={name}
              aria-pressed={selected}
              title={name}
              onClick={() => onSelect(stretch.id)}
            >
              {label}
            </button>
          );
        })}
      </div>
    </div>
  );
}

/**
 * The Body weight row (#1631): a line through the weigh-ins in view, on the calendar's date axis,
 * so a program phase sits above the weight that went with it. Each weight shows in the preferred
 * unit. It sits under the Diet phase and Training phase rows (#1564).
 */
function BodyWeightRow({
  entries,
  failed,
  view,
  unit,
  grid,
}: {
  entries: BodyWeightResponse[];
  failed: boolean;
  view: CalendarWindow;
  unit: WeightUnit;
  grid: ReactNode;
}) {
  const inView = entries
    .filter((e) => e.date >= view.start && e.date <= view.end)
    .sort((a, b) => a.date.localeCompare(b.date))
    .map((e) => ({
      ...e,
      shown: convertWeight(e.weight, e.unit, unit),
      label: formatWeight(e.weight, e.unit, unit),
    }));
  const lightest = inView.reduce((a, e) => (e.shown < a.shown ? e : a), inView[0]);
  const heaviest = inView.reduce((a, e) => (e.shown > a.shown ? e : a), inView[0]);
  const low = lightest?.shown;
  const high = heaviest?.shown;
  const points = inView.map((e) => ({
    // The same placement as the Today line: the middle of the day.
    x: todayOffset(e.date, view),
    // Highest at the top; a single weight, or all equal, sits in the middle.
    y: high === low ? 50 : ((high - e.shown) / (high - low)) * 100,
    title: `${shortDate(e.date)}: ${e.label}`,
  }));
  // Dated as the bars are, so a screen reader hears one format across the calendar.
  const lineLabel =
    inView.length === 0
      ? ''
      : inView.length === 1
        ? `Body weight, 1 weigh-in on ${shortDate(lightest.date)}, ${lightest.label}`
        : `Body weight, ${inView.length} weigh-ins, ${runLabel(inView[0].date, inView[inView.length - 1].date)}, between ${lightest.label} and ${heaviest.label}`;

  return (
    <div className={styles.row}>
      <div className={styles.label}>
        <h2 className={styles.rowHeading}>Body weight</h2>
      </div>
      <div className={styles.track}>
        {grid}
        {points.length === 0 ? (
          <span className={styles.trackNote}>
            <span>{failed ? 'Couldn’t load your weigh-ins.' : 'No weigh-ins in this window.'}</span>
          </span>
        ) : (
          <div className={styles.weightPlot}>
            <svg
              className={styles.weightLine}
              viewBox="0 0 100 100"
              preserveAspectRatio="none"
              role="img"
              aria-label={lineLabel}
            >
              <polyline points={points.map((p) => `${p.x},${p.y}`).join(' ')} vectorEffect="non-scaling-stroke" />
            </svg>
            {points.map((p) => (
              <span
                key={p.title}
                className={styles.weightPoint}
                style={{ left: `${p.x}%`, top: `${p.y}%` }}
                title={p.title}
                aria-hidden="true"
              />
            ))}
          </div>
        )}
      </div>
    </div>
  );
}

/**
 * A stretch's dates: "Dec 1 – Jan 31, 2025", or "Feb 1, 2025 onward" when it has no end. A closed
 * range uses `runLabel`, as every other bar on the calendar does, rather than Settings → Phases'
 * "Dec 1, 2024 to Jan 31, 2025": on this page it should read like the bars beside it.
 */
function stretchSpan(stretch: PhaseStretchResponse): string {
  return stretch.endDate === null ?
      `${formatDay(stretch.startDate)} onward`
    : runLabel(stretch.startDate, stretch.endDate);
}

/** The card for a tapped diet or training phase band (#1564): its dates and where to change it. */
function StretchDetail({ stretch }: { stretch: PhaseStretchResponse }) {
  const setting = PHASE_SETTING_LABELS[stretch.setting];
  return (
    <section className={styles.card} aria-label={`Selected ${setting.toLowerCase()}`}>
      <h2 className={styles.detailTitle}>
        {stretchLabel(stretch)} · {setting.toLowerCase()}
      </h2>
      <p className={styles.hint}>
        {stretchSpan(stretch)}
        {stretch.endDate === null && ', with no end date yet'}
      </p>
      <Link href="/settings/phases">Change it in Settings → Phases</Link>
    </section>
  );
}

function PhaseDetail({ phase }: { phase: DatedPhase }) {
  return (
    <section className={styles.card} aria-label="Selected program span">
      <h2 className={styles.detailTitle}>{phase.name}</h2>
      <p className={styles.hint}>
        {runLabel(phase.start, phase.end)} · {phase.weeks} {phase.weeks === 1 ? 'week' : 'weeks'}
      </p>
    </section>
  );
}

interface BlockDetailProps {
  block: FocusBlockResponse;
  blocks: FocusBlockResponse[];
  today: string;
  unit: WeightUnit;
  /**
   * Called after a change is saved with how it changes the list, which is applied before the
   * refetch; `gone` is the selected focus block when the change removed it.
   */
  onChanged: (
    apply: (blocks: FocusBlockResponse[]) => FocusBlockResponse[],
    gone: FocusBlockResponse | null,
  ) => Promise<void>;
}

function BlockDetail({ block, blocks, today, unit, onChanged }: BlockDetailProps) {
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function remove() {
    setBusy(true);
    setError(null);
    try {
      // Deleting a queued focus block also stops the one it rolls from creating it again.
      await deleteFocusBlock(block.id);
      await onChanged((current) => {
        // The API also sets the focus block this one rolled from to prompt; mirror that.
        const source = autoRollSource(block, current);
        return current
          .filter((b) => b.id !== block.id)
          .map((b) => (b.id === source?.id ? { ...b, onEnd: 'prompt' as const } : b));
      }, block);
    } catch (err) {
      logClientError('deleteFocusBlock', err, { blockId: block.id });
      setError('Couldn’t remove this focus block. Please try again.');
      setBusy(false);
    }
  }

  const source = block.status === 'queued' ? autoRollSource(block, blocks) : undefined;

  return (
    <section className={styles.card} aria-label="Selected focus block">
      <h2 className={styles.detailTitle}>
        <Dot area={block.area} />
        {block.area} · {rangeLabel(block)}{' '}
        <span className={`${styles.statusPill} ${block.status === 'active' ? styles.statusActive : ''}`}>
          {STATUS_LABELS[block.status]}
        </span>
      </h2>
      <p className={styles.hint}>
        {runLabel(block.rangeStart, block.rangeEnd)} ·{' '}
        {block.period === 'macrocycle' ?
          'for the macrocycle'
        : `${block.period}, ${block.align === 'calendar' ? 'calendar-aligned' : 'custom start'}`}
      </p>

      {block.status === 'ended' && <BlockSummary blockId={block.id} unit={unit} />}

      {block.status === 'active' && (
        <ActiveDetail block={block} blocks={blocks} today={today} onChanged={onChanged} />
      )}

      {block.status === 'queued' && (
        <>
          <p className={styles.hint}>
            {source
              ? `Auto-rolls from ${source.area} when it ends. Removing it turns that off.`
              : `Queued. Starts ${shortDate(block.rangeStart)}.`}
          </p>
          <ConfirmRemove
            label="Remove this focus block"
            name={`${block.area} (${rangeLabel(block)})`}
            buttonName={`Remove this focus block: ${block.area} (${rangeLabel(block)})`}
            danger
            busy={busy}
            onConfirm={() => void remove()}
          />
        </>
      )}
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </section>
  );
}

function ActiveDetail({
  block,
  blocks,
  today,
  onChanged,
}: Pick<BlockDetailProps, 'block' | 'blocks' | 'today' | 'onChanged'>) {
  const { week, weeks } = blockWeek(block, today);
  // Core's expandRollovers skips an auto-roll with no next area, so that one prompts too.
  const rolls = block.onEnd === 'autoroll' && block.nextArea !== null;
  // A macrocycle block ends with the program; the next macrocycle's setup chooses what follows (#2672).
  const showRenew =
    !rolls &&
    block.period !== 'macrocycle' &&
    daysLeft(block, today) <= RENEW_WINDOW_DAYS &&
    !blocks.some((b) => b.series === block.series && b.status === 'queued');

  return (
    <>
      <div className={styles.progressRow}>
        <div className={styles.progressTrack}>
          <div
            className={styles.progressFill}
            style={{ width: `${(week / weeks) * 100}%`, background: focusAreaColor(block.area) }}
          />
        </div>
        <span className={styles.hint}>
          Week {week} of {weeks}
        </span>
      </div>
      <dl className={styles.kv}>
        <dt>Selection</dt>
        <dd>{SELECTION_LABELS[block.selection]}</dd>
        <dt>On overlap</dt>
        <dd>{OVERLAP_LABELS[block.overlap]}</dd>
        <dt>Progression</dt>
        <dd>{FOCUS_PROGRESSION_LABELS[block.progression]}</dd>
        <dt>Pool</dt>
        <dd>{block.pool.length > 0 ? block.pool.map((p) => p.lift).join(', ') : 'Empty'}</dd>
        <dt>When it ends</dt>
        <dd>
          {rolls ? `Auto-roll to ${block.nextArea}`
          : block.period === 'macrocycle' ? 'Let it end'
          : 'Prompt me'}
        </dd>
      </dl>
      {showRenew && <RenewPrompt block={block} today={today} onChanged={onChanged} />}
      <Link className={styles.button} href={`/programs/focus?block=${encodeURIComponent(block.id)}`}>
        Edit in Programs
      </Link>
    </>
  );
}

/**
 * The lifter's equipment, which a renewal into a new area picks its lifts from (#2289); undefined
 * with no saved list. A failed or slow read gives undefined too, so the new pool is every lift, as
 * on the other screens that read it.
 */
function readOwnedEquipment(series: string): Promise<readonly EquipmentItem[] | undefined> {
  // fallback-covered-by: apps/web/app/(authed)/calendar/FocusCalendar.test.tsx
  return withEquipmentFallback(
    fetchEquipment().then((r) => r.equipment ?? undefined),
    undefined,
    (err) => logClientError('fetchEquipment', err, { series }),
    () => console.warn('[RenewPrompt] equipment read slow, using every lift'),
  );
}

function RenewPrompt({ block, today, onChanged }: Pick<BlockDetailProps, 'block' | 'today' | 'onChanged'>) {
  // Read when the prompt shows, not by the page, which most visits never open this on (#2552). By
  // the time the lifter picks an area and presses Queue it has usually landed.
  const ownedRead = useRef<Promise<readonly EquipmentItem[] | undefined> | null>(null);
  useEffect(() => {
    ownedRead.current ??= readOwnedEquipment(block.series);
  }, [block.series]);
  const others = focusTargetOptions(block.area);
  const [pick, setPick] = useState<FocusTarget>(
    block.nextArea && block.nextArea !== block.area ?
      block.nextArea
    : (FOCUS_AREAS.find((a) => a !== block.area) ?? block.area),
  );
  const [dismissed, setDismissed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  if (dismissed) return null;

  const start = nextStart(block);
  const left = daysLeft(block, today);

  async function queue(area: FocusTarget) {
    setBusy(true);
    setError(null);
    try {
      // Only a new area picks lifts; the same area keeps this block's.
      const owned = area === block.area ? undefined : await (ownedRead.current ??= readOwnedEquipment(block.series));
      // The successor joins this series and keeps its priority, as an auto-roll successor
      // does, so it takes over this lane when this one ends.
      const created = await createFocusBlock(
        {
          series: block.series,
          priority: block.priority,
          area,
          period: block.period,
          align: block.align,
          start,
          overlap: block.overlap,
          deload: block.deload,
          timer: block.timer,
          onEnd: block.onEnd,
          nextArea: block.nextArea,
          ...(area === block.area ?
            { selection: block.selection, progression: block.progression, pool: block.pool }
          : focusSettingsFor(area, block, owned)),
        },
        today,
      );
      // Idempotent: a refetch that landed first may already include it.
      await onChanged((current) => [...current.filter((b) => b.id !== created.id), created], null);
    } catch (err) {
      logClientError('createFocusBlock', err, { series: block.series, area });
      setError('Couldn’t queue the next focus block. Please try again.');
      setBusy(false);
    }
  }

  return (
    <div className={styles.prompt}>
      <p className={styles.promptTitle}>
        <Dot area={block.area} />
        {block.area} ({rangeLabel(block)}) {left === 0 ? 'ends today' : `ends in ${left} ${left === 1 ? 'day' : 'days'}`}
      </p>
      <p className={styles.hint}>Choose what follows. A summary of volume and PRs appears when it ends.</p>
      <div className={styles.promptButtons}>
        <button type="button" className={`${styles.button} ${styles.primary}`} onClick={() => queue(block.area)} disabled={busy}>
          Renew for {block.period === 'quarterly' ? 'next quarter' : nextMonthName(block)}
        </button>
        <span className={styles.pickNext}>
          <select
            className={styles.select}
            aria-label="Next focus area or quality"
            value={pick}
            onChange={(e) => setPick(FOCUS_TARGETS.find((a) => a === e.target.value) ?? pick)}
            disabled={busy}
          >
            <SelectOptions options={others} />
          </select>
          <button type="button" className={styles.button} onClick={() => queue(pick)} disabled={busy}>
            Queue
          </button>
        </span>
        <button type="button" className={`${styles.button} ${styles.ghost}`} onClick={() => setDismissed(true)} disabled={busy}>
          Let it end
        </button>
      </div>
      {error && (
        <p className={styles.error} role="alert">
          {error}
        </p>
      )}
    </div>
  );
}

/** Two decimals at most, so a difference of decimal weights shows no float noise. */
const WEIGHT_DELTA = new Intl.NumberFormat('en-US', { maximumFractionDigits: 2 });

function prDelta(pr: FocusBlockSummaryResponse['prs'][number], unit: WeightUnit): string {
  return pr.weight > pr.previousWeight
    ? `+${WEIGHT_DELTA.format(pr.weight - pr.previousWeight)} ${unit}`
    : `+${pr.reps - pr.previousReps} ${pr.reps - pr.previousReps === 1 ? 'rep' : 'reps'}`;
}

function BlockSummary({ blockId, unit }: { blockId: string; unit: WeightUnit }) {
  const [summary, setSummary] = useState<FocusBlockSummaryResponse | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let current = true;
    fetchFocusBlockSummary(blockId).then(
      (result) => {
        if (current) setSummary(result);
      },
      (err: unknown) => {
        logClientError('fetchFocusBlockSummary', err, { blockId });
        if (current) setFailed(true);
      },
    );
    return () => {
      current = false;
    };
  }, [blockId]);

  if (failed) {
    return (
      <p className={styles.error} role="alert">
        Couldn’t load this focus block’s summary.
      </p>
    );
  }
  if (!summary) return <p className={styles.hint}>Loading summary…</p>;

  return (
    <div className={styles.summary}>
      <dl className={styles.summaryGrid}>
        <div>
          <dt>Sessions</dt>
          <dd>{summary.sessions}</dd>
        </div>
        <div>
          <dt>Sets</dt>
          <dd>{summary.sets}</dd>
        </div>
        <div>
          <dt>Volume</dt>
          <dd>
            {summary.volume.toLocaleString('en-US')} {unit}
          </dd>
        </div>
      </dl>
      <h3 className={styles.summaryLabel}>PRs</h3>
      {summary.prs.length > 0 ? (
        <ul className={styles.prList}>
          {summary.prs.map((pr) => (
            <li key={pr.lift}>
              {pr.lift}: {pr.weight} {unit} × {pr.reps} ({prDelta(pr, unit)})
            </li>
          ))}
        </ul>
      ) : (
        <p className={styles.hint}>No PRs in this focus block.</p>
      )}
    </div>
  );
}
