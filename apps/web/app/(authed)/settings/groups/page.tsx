import { fetchBarbellComplexes, fetchCustomLifts, fetchSavedGroups } from '@/lib/api';
import ComplexesEditor from './ComplexesEditor';
import SavedGroupsEditor from './SavedGroupsEditor';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';
import { toCustomLiftName } from '@/lib/liftNames';

/** A list that couldn't be read, or `null` in its place so its section says so. */
function orNull<T>(list: Promise<T>, what: string): Promise<T | null> {
  // fallback-covered-by: apps/web/app/(authed)/settings/groups/page.test.tsx
  return list.catch((err: unknown) => {
    console.error(`[GroupsPage] ${what} fetch failed, showing that section as not loaded`, err);
    return null;
  });
}

/** In place of an editor whose list couldn't be read, so the other section still works. */
function NotLoaded({ heading, what }: { heading: string; what: string }) {
  return (
    <section>
      <h2>{heading}</h2>
      <p role="alert">Couldn’t load your {what}. Reload the page to try again.</p>
    </section>
  );
}

/**
 * Settings → Groups (#1742): the lifter's complexes and their saved supersets and circuits. Each
 * list is read on its own, so one that fails shows a message in its section while the other works.
 */
export const metadata: Metadata = { title: sectionTitle('/settings/groups') };

export default async function GroupsPage() {
  const [complexes, savedGroups, customLifts] = await Promise.all([
    orNull(fetchBarbellComplexes(), 'complexes'),
    orNull(fetchSavedGroups(), 'saved groups'),
    // Custom lifts only widen the lift choices, so the page still renders with the catalog's
    // when they can't be read. Deleted ones too, which name a member stored by id but are never
    // offered (#1293).
    // fallback-covered-by: apps/web/app/(authed)/settings/groups/page.test.tsx
    fetchCustomLifts({ includeArchived: true }).catch((err: unknown) => {
      console.error('[GroupsPage] custom lifts fetch failed, offering catalog lifts only', err);
      return [];
    }),
  ]);
  const lifts = customLifts.map(toCustomLiftName);
  return (
    <>
      {complexes === null ?
        <NotLoaded heading="Complexes" what="complexes" />
      : <ComplexesEditor initialComplexes={complexes} customLifts={lifts} />}
      {savedGroups === null ?
        <NotLoaded heading="Supersets and circuits" what="supersets and circuits" />
      : <SavedGroupsEditor initialGroups={savedGroups} customLifts={lifts} />}
    </>
  );
}
