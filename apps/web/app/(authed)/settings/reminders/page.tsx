import type { Metadata } from 'next';
import { sectionTitle } from '../sections';
import RemindersForm from './RemindersForm';

export const metadata: Metadata = { title: sectionTitle('/settings/reminders') };

export default function RemindersPage() {
  return <RemindersForm />;
}
