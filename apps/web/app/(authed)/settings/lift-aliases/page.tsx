import { fetchLiftAliases } from '@/lib/api';
import LiftAliasesList from './LiftAliasesList';

export default async function LiftAliasesPage() {
  return <LiftAliasesList initialAliases={await fetchLiftAliases()} />;
}
