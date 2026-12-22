import { notFound, redirect } from 'next/navigation';
import Link from 'next/link';
import {
  buildMuscleTargetResolver,
  complexIdOf,
  defaultMuscleTargetsFor,
  isSameLift,
  lookupByLift,
} from '@lifting-logbook/core';
import type { LiftMetadataResponse } from '@lifting-logbook/types';
import { fetchAllLiftMetadata, fetchWorkout } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import LiftEditor from '@/components/LiftEditor';
import { lifterDemoUrlFor, otherLinkedNames } from '@/lib/lifterDemoUrl';
import { plannedLiftName } from '@/lib/liftNames';
import { FROM_WORKOUT, liftVideoLinkPath, workoutAtLiftPath } from '@/lib/liftVideoLink';
import { readCustomLiftNames } from '@/lib/loadWorkoutPlan';
import { movedWorkoutPath } from '@/lib/macrocycleUrl';
import type { Metadata } from 'next';
import { pageTitle, titleNumber } from '@/lib/page-title';
import { liftTitleName } from '@/lib/loadWorkoutPlan';

export async function generateMetadata({ params }: { params: Promise<{ macrocycleNum: string; workoutNum: string; lift: string }> }): Promise<Metadata> {
  const { workoutNum, lift } = await params;
  const workout = `Workout ${titleNumber(workoutNum)}`;
  return {
    title: pageTitle(`Edit Lift: ${await liftTitleName(decodeURIComponent(lift))}`, workout),
  };
}

export default async function EditLiftPage({
  params,
  searchParams,
}: {
  params: Promise<{ macrocycleNum: string; workoutNum: string; lift: string }>;
  searchParams: Promise<{ from?: string | string[] }>;
}) {
  const { macrocycleNum: macrocycleNumParam, workoutNum: workoutNumParam, lift: liftParam } = await params;
  const macrocycleNum = Number(macrocycleNumParam);
  const workoutNum = Number(workoutNumParam);

  if (!Number.isInteger(macrocycleNum) || !Number.isInteger(workoutNum) || workoutNum < 1) {
    notFound();
  }

  const lift = decodeURIComponent(liftParam);
  // Opened by the workout's Change link (#2293), which it goes back to; otherwise from Manage Lifts.
  const fromWorkout = (await searchParams).from === FROM_WORKOUT;

  // The metadata API answers for any lift name, so it can't say a lift is unknown (#1190).
  // A lift is editable here when this workout plans it, which is where Manage Lifts links
  // from. fetchWorkout returns null only for a 404; any other failure throws to the error
  // boundary, as does a failed metadata fetch.
  //
  // The metadata is read from the whole list rather than the single-lift GET (#1017): before
  // #1017 this page saved a multi-word lift under its URL-encoded name ("Bench%20Press"). Read
  // through the list, such a row fills the editor until the real name has a row of its own, so
  // saving carries its values forward, and the API then retires it.
  const program = await getActiveProgram();
  const workout = await fetchWorkout(program, workoutNum);
  // A complex slot (#1495) has no lift metadata of its own.
  if (complexIdOf(lift) !== undefined || !workout || !workout.lifts.some((planned) => isSameLift(planned.lift, lift))) {
    notFound();
  }
  const moved = movedWorkoutPath(
    fromWorkout
      ? liftVideoLinkPath(macrocycleNum, workoutNum, lift)
      : `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts/edit/${liftParam}`,
    macrocycleNum,
    workout.macrocycleNum,
  );
  if (moved) redirect(moved);

  // The heading shows a lift stored under a custom lift's id or a catalog id by its name, as
  // Manage Lifts lists it (#1807); the editor and its writes keep the stored `lift`.
  const [rows, customLiftsRead] = await Promise.all([fetchAllLiftMetadata(), readCustomLiftNames('EditLiftPage')]);
  // fallback-covered-by: the 'when the custom-lift read fails' tests in ./page.test.tsx
  const customLifts = customLiftsRead ?? [];
  const liftName = plannedLiftName(workout.lifts, customLifts)(lift);
  // The legacy row is the one stored under exactly the name the old editor saved, the same row
  // the API retires on save.
  const encoded = encodeURIComponent(lift);
  const own =
    rows.find((meta) => meta.lift === lift) ?? (encoded === lift ? undefined : rows.find((meta) => meta.lift === encoded));
  // With no row of its own, the lift follows the one under its other spelling (as
  // `loadProgressionPlans` finds it), and a save gives it a row that outranks that one. Filling the
  // form from what applies now keeps a save of the link alone from blanking the rest (#2293).
  const row = own ?? lookupByLift(rows.map((meta) => [meta.lift, meta] as const))(lift);
  const metadata: LiftMetadataResponse = {
    ...(row ?? emptyMetadata(lift)),
    lift,
    // The link the workouts show for the lift, under whichever of its names it is stored.
    demoUrl: lifterDemoUrlFor(rows, customLifts)(lift) ?? null,
  };
  // The names a changed link is cleared from. None when the custom lifts couldn't be read: one
  // named like a catalog lift would look like it, and lose its own link.
  const otherLinks = customLiftsRead ? otherLinkedNames(rows, customLiftsRead, lift) : [];
  // The muscles the lift counts toward now, which are the ones a save writes: its own row's, else
  // what the set counts resolve, which cross fewer names than the rest (`lookupByStoredId`).
  // Resolved here, since the resolver is a closure and can't cross to the client.
  const muscles = buildMuscleTargetResolver(own ? [metadata] : rows.filter((meta) => isSameLift(meta.lift, lift)))(lift);
  const defaultMuscles = defaultMuscleTargetsFor(lift) ?? null;

  const workoutHref = fromWorkout ? workoutAtLiftPath(macrocycleNum, workoutNum, lift) : undefined;

  return (
    <div style={{ maxWidth: '600px', margin: '0 auto', padding: '1.5rem 1rem' }}>
      <Link
        href={workoutHref ?? `/macrocycle/${macrocycleNum}/workout/${workoutNum}/detail/manage-lifts`}
        // At least 24px tall, the smallest target size (WCAG 2.2, 2.5.8; #2282).
        style={{
          display: 'inline-flex',
          alignItems: 'center',
          minHeight: '24px',
          fontSize: '0.875rem',
          color: 'var(--color-accent-text)',
          textDecoration: 'none',
        }}
      >
        {workoutHref ? '← Back to workout' : '← Back to Manage Lifts'}
      </Link>

      <h1 style={{ marginTop: '1rem', marginBottom: '1.5rem', fontSize: '1.25rem', fontWeight: 600 }}>
        Edit Lift: {liftName}
      </h1>

      <LiftEditor
        program={program}
        macrocycleNum={macrocycleNum}
        workoutNum={workoutNum}
        initialMetadata={metadata}
        muscles={muscles}
        defaultMuscles={defaultMuscles}
        otherLinks={otherLinks}
        {...(workoutHref !== undefined && { workoutHref })}
      />
    </div>
  );
}

function emptyMetadata(lift: string): LiftMetadataResponse {
  return {
    lift,
    muscleGroups: [],
    secondaryMuscleGroups: [],
    substitutions: [],
    foundational: false,
    progression: null,
    progressionIncrement: null,
    repsLow: null,
    repsHigh: null,
    demoUrl: null,
  };
}
