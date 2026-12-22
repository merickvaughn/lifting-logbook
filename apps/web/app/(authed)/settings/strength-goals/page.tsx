import { fetchCustomLifts, fetchLatestBodyWeight, fetchStrengthGoals, fetchTrainingMaxes } from '@/lib/api';
import { getActiveProgram } from '@/lib/active-program';
import { getPreferredUnit } from '@/lib/preferences';
import { toCustomLiftName } from '@/lib/liftNames';
import StrengthGoalsForm from './StrengthGoalsForm';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';

export const metadata: Metadata = { title: sectionTitle('/settings/strength-goals') };

export default async function StrengthGoalsPage() {
  const program = await getActiveProgram();
  const [maxes, goals, bodyWeight, preferredUnit, customLifts] = await Promise.all([
    fetchTrainingMaxes(program),
    fetchStrengthGoals(program),
    fetchLatestBodyWeight(),
    getPreferredUnit(),
    // Custom lifts only name a custom lift's goal or card, so the page still renders, with
    // stored ids for those names, when they can't be read. Deleted ones too, whose goal keeps
    // their id (#2568).
    // fallback-covered-by: apps/web/app/(authed)/settings/strength-goals/page.test.tsx
    fetchCustomLifts({ includeArchived: true })
      .then((lifts) => lifts.map(toCustomLiftName))
      .catch((err: unknown) => {
        console.error('[StrengthGoalsPage] custom lifts fetch failed, showing custom lifts by id', err);
        return [];
      }),
  ]);

  return (
    <StrengthGoalsForm
      program={program}
      trainingMaxes={maxes}
      goals={goals}
      bodyWeight={bodyWeight}
      preferredUnit={preferredUnit}
      customLifts={customLifts}
    />
  );
}
