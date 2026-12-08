import Link from 'next/link';
import SettingsNav from './SettingsNav';
import styles from './settings.module.css';

export default function SettingsLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  return (
    <main className={styles.page}>
      <header>
        <h1>Settings</h1>
        <SettingsNav />
        <Link href="/macrocycle" className={styles.backLink}>
          ← Back to macrocycle
        </Link>
      </header>
      {children}
    </main>
  );
}
