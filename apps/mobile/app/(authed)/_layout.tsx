import { Stack } from 'expo-router';

/**
 * Signed-in screens, the same route group as apps/web/app/(authed)/ (ADR-050 decision 1). A
 * group adds nothing to the path, so `(authed)/index.tsx` is `/`. Sign-in gating lands with
 * #2049.
 */
export default function AuthedLayout() {
  return <Stack screenOptions={{ headerShown: false }} />;
}
