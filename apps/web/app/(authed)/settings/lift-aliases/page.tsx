import { fetchLiftAliases } from '@/lib/api';
import LiftAliasesList from './LiftAliasesList';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';

export const metadata: Metadata = { title: sectionTitle('/settings/lift-aliases') };

export default async function LiftAliasesPage() {
  return <LiftAliasesList initialAliases={await fetchLiftAliases()} />;
}
