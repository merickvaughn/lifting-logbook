import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import { lookupLift } from '@lifting-logbook/core';
import type { CustomLiftResponse } from '@lifting-logbook/types';
import { fetchCustomLifts, fetchLiftCatalog, fetchWorkout } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { liftListing } from '@/lib/liftNames';
import { MACROCYCLE_ID_PARAM, movedWorkoutPath, withMacrocycleId } from '@/lib/macrocycleUrl';
import { CUSTOM_LIFTS_TIMEOUT_MS } from '@/lib/timerPlan';
import { withTimeout } from '@/lib/with-timeout';
import LiftPicker from './LiftPicker';
import styles from './pick.module.css';

export default async function LiftPickerPage({
  params,
  searchParams,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string }>;
  searchParams: Promise<{ action?: string; replacing?: string; occurrence?: string; [MACROCYCLE_ID_PARAM]?: string }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam } = await params;
  const { action, replacing, occurrence: occurrenceParam, [MACROCYCLE_ID_PARAM]: linkedId } = await searchParams;
  // Which occurrence of `replacing` Manage Lifts linked from (#1637); a missing or malformed one is the first.
  const occurrence = Number(occurrenceParam);
  const replacingOccurrence = Number.isInteger(occurrence) && occurrence > 0 ? occurrence : undefined;

  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  const validAction = action === 'replace' ? 'replace' : 'add';
  const program = await getActiveProgram();
  // The write sends the macrocycle's id (#1198). Manage Lifts links here with it, so the
  // workout is read only for a link without one, such as a bookmark.
  const [catalog, macrocycleId, replacingName] = await Promise.all([
    fetchLiftCatalog(program),
    linkedId ?? currentMacrocycleId(program, macrocycleNum, workoutNum, validAction, replacing, replacingOccurrence),
    validAction === 'replace' && replacing !== undefined ? nameOf(replacing) : undefined,
  ]);

  const backHref = `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts`;
  const title = validAction === 'replace' ? `Replace ${replacingName ?? 'lift'}` : 'Add Lift';

  return (
    <main className={styles.container}>
      <Link href={backHref} className={styles.backLink}>
        ← Back to Manage Lifts
      </Link>

      <header className={styles.header}>
        <h1 className={styles.title}>{title}</h1>
      </header>

      <LiftPicker
        program={program}
        macrocycleNum={macrocycleNum}
        macrocycleId={macrocycleId}
        workoutNum={workoutNum}
        action={validAction}
        replacing={replacing}
        replacingOccurrence={replacingOccurrence}
        catalog={catalog}
        backHref={backHref}
      />
    </main>
  );
}

/**
 * What to show the replaced lift as: a program row can store a custom lift's id or a catalog id
 * (#1780). The replace request keeps the stored `lift`. A reserved name can't be a custom lift's,
 * so it reads no custom lifts, as `loadWorkoutPlan` decides. The read is bounded like that
 * loader's, since it only names the title; failed or slow, a custom lift's id shows as itself.
 */
async function nameOf(lift: string): Promise<string> {
  if (lookupLift(lift, [{ name: lift }]).custom === undefined) return liftListing([lift], [])(lift);
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/manage-lifts/pick/page.test.tsx
  const read = fetchCustomLifts().catch((err: unknown): CustomLiftResponse[] => {
    console.error('[LiftPickerPage] custom lifts fetch failed, showing the replaced lift as stored', err);
    return [];
  });
  // fallback-covered-by: apps/web/app/(authed)/macrocycle/[macrocycleNum]/workout/[workoutNum]/detail/manage-lifts/pick/page.test.tsx
  const customLifts = await withTimeout(read, CUSTOM_LIFTS_TIMEOUT_MS, [], () =>
    console.warn('[LiftPickerPage] custom lifts fetch slow, showing the replaced lift as stored'),
  );
  return liftListing([lift], customLifts)(lift);
}

/**
 * The id of the macrocycle the workout is read from. A URL naming another number redirects
 * there, keeping the picker's query.
 */
async function currentMacrocycleId(
  program: string,
  macrocycleNum: number,
  workoutNum: number,
  action: 'add' | 'replace',
  replacing: string | undefined,
  replacingOccurrence: number | undefined,
): Promise<string | undefined> {
  const workout = await fetchWorkout(program, workoutNum);
  if (!workout) notFound();
  const moved = movedWorkoutPath(
    `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts/pick`,
    macrocycleNum,
    workout.macrocycleNum,
  );
  if (moved) {
    const query = new URLSearchParams({
      action,
      ...(replacing !== undefined && { replacing }),
      ...(replacingOccurrence !== undefined && { occurrence: String(replacingOccurrence) }),
    });
    redirect(withMacrocycleId(`${moved}?${query.toString()}`, workout.macrocycleId));
  }
  return workout.macrocycleId;
}
