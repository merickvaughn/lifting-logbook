import { redirect } from 'next/navigation';

/** Settings → Complexes became Settings → Groups (#1742); an old link or bookmark still lands. */
export default function ComplexesPage() {
  redirect('/settings/groups');
}
