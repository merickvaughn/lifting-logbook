import AppearanceForm from './AppearanceForm';
import type { Metadata } from 'next';
import { sectionTitle } from '../sections';

export const metadata: Metadata = { title: sectionTitle('/settings/appearance') };

export default function AppearancePage() {
  return <AppearanceForm />;
}
