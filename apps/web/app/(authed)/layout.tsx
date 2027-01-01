import { auth } from '@clerk/nextjs/server';
import { redirect } from 'next/navigation';
import { Suspense } from 'react';
import { SkipTarget } from '@/components/SkipLink';
import TimeZoneCookie from '@/components/TimeZoneCookie';
import AppNav from './AppNav';
import ScrollToTopOnNavigate from './ScrollToTopOnNavigate';
import SetOutboxSender from './SetOutboxSender';
import UnfinishedWorkoutReminder from './UnfinishedWorkoutReminder';
import WorkoutInProgressBar from './WorkoutInProgressBar';

/**
 * Defense-in-depth auth guard for all protected routes.
 *
 * Adds a server-side `auth()` check at the layout level so a middleware
 * misconfiguration (see #382/#383) no longer opens protected pages.
 * The middleware (`apps/web/middleware.ts`) is the first line of defense;
 * this is the second. Do not remove without a replacement layer — see #384.
 *
 * `DEV_AUTH_TOKEN` mirrors the middleware's escape hatch so mock-API dev
 * mode still works, but is hard-gated to non-production environments here
 * so a misconfigured production env var cannot bypass auth.
 */
export default async function AuthedLayout({
  children,
}: {
  children: React.ReactNode;
}) {
  // The reminder for a workout left unfinished (#3395), loaded beside the page, never ahead of it.
  const reminder = (
    <Suspense fallback={null}>
      <UnfinishedWorkoutReminder />
    </Suspense>
  );
  // Bracket access on NODE_ENV defeats Next.js's SWC transform that would
  // otherwise inline the build-time value and make the runtime check unreachable.
  if (
    process.env['NODE_ENV'] !== 'production' &&
    process.env.DEV_AUTH_TOKEN
  ) {
    return (
      <>
        <AppNav />
        <WorkoutInProgressBar />
        {reminder}
        {/* Mock-API dev mode has one user. */}
        <SetOutboxSender owner="dev" />
        <ScrollToTopOnNavigate />
        <TimeZoneCookie />
        <SkipTarget>{children}</SkipTarget>
      </>
    );
  }
  const { userId } = await auth();
  if (!userId) redirect('/sign-in');
  return (
    <>
      <AppNav />
      <WorkoutInProgressBar />
      {reminder}
      <SetOutboxSender owner={userId} />
      <ScrollToTopOnNavigate />
      <TimeZoneCookie />
      <SkipTarget>{children}</SkipTarget>
    </>
  );
}
