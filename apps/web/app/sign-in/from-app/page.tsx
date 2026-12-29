import type { Metadata } from 'next';
import { redirect } from 'next/navigation';
import { SKIP_TARGET_ID } from '@/lib/focus-main';
import { pageTitle } from '@/lib/page-title';
import { appDestination } from './destination';
import { FromApp } from './FromApp';

export const metadata: Metadata = { title: pageTitle('Signing in') };

/**
 * Where the mobile app sends the browser for a page it doesn't have (#2997):
 * `/sign-in/from-app?to=<path>#ticket=<token>`. Public, under `/sign-in`, since the browser
 * arrives signed out.
 */
export default async function Page({ searchParams }: { searchParams: Promise<{ to?: string | string[] }> }) {
  const to = appDestination((await searchParams).to);
  // Dev-auth mode has no Clerk and no sign-in (see ../[[...sign-in]]/page.tsx): just go on.
  if (process.env.DEV_AUTH_TOKEN) redirect(to);
  return (
    <main id={SKIP_TARGET_ID} style={{ display: 'flex', justifyContent: 'center', paddingTop: '4rem' }}>
      <FromApp to={to} />
    </main>
  );
}
