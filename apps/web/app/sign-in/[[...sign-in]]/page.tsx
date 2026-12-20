import { GoogleOneTap, SignIn } from '@clerk/nextjs';
import type { Metadata } from 'next';
import { SKIP_TARGET_ID } from '@/lib/focus-main';
import { pageTitle } from '@/lib/page-title';

export const metadata: Metadata = { title: pageTitle('Sign in') };

// In dev-auth mode (DEV_AUTH_TOKEN set) the root layout intentionally does NOT mount
// <ClerkProvider> (#834), so <SignIn/> — a Clerk client component that requires a
// <ClerkProvider> ancestor — would throw and crash this route. /sign-in is a dead route
// in that mode anyway: middleware.ts bypasses clerkMiddleware() (never redirecting here)
// and app/page.tsx skips its auth() redirect, so nothing routes a user to it. Render a
// short notice instead of crashing. The DEV_AUTH_TOKEN read mirrors the root layout's
// guard and is dynamic (the root layout forces dynamic rendering for the whole tree, so
// this is evaluated per request, not inlined at build time). Real-Clerk mode
// (staging/production or a real local pk_ key) renders <SignIn/> exactly as before.
export default function Page() {
  if (process.env.DEV_AUTH_TOKEN) {
    return (
      <main id={SKIP_TARGET_ID} tabIndex={-1} style={{ display: 'flex', justifyContent: 'center', paddingTop: '4rem' }}>
        <p style={{ maxWidth: '32rem', textAlign: 'center' }}>
          Dev-auth mode is active (<code>DEV_AUTH_TOKEN</code> is set), so Clerk sign-in is
          bypassed and this page is not used. Unset <code>DEV_AUTH_TOKEN</code> and configure
          a real Clerk publishable key to use the sign-in flow.
        </p>
      </main>
    );
  }

  // Clerk's free plan fixes sessions at 7 days, so the lifter signs in weekly. Google One
  // Tap makes that one click for a browser already signed in to Google (#1646). It needs
  // the production instance's custom Google credentials, so it isn't expected to work on
  // staging's development instance.
  // <main>, so the root layout's skip link has somewhere to go (#2252).
  return (
    <main id={SKIP_TARGET_ID} tabIndex={-1} style={{ display: 'flex', justifyContent: 'center', paddingTop: '4rem' }}>
      <GoogleOneTap />
      <SignIn />
    </main>
  );
}
