import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { PICKER_LIFT_NAMES } from "@lifting-logbook/core";
import type { EquipmentItem } from "@lifting-logbook/types";
import { fetchEquipment, fetchMacrocycleDashboard, fetchLiftCatalog, fetchTrainingMaxes } from "@/lib/api";
import { getActiveProgram } from "@/lib/active-program";
import { OnboardingFlow } from "./OnboardingFlow";

export const metadata: Metadata = {
  title: "Get Started — Lifting Logbook",
  description: "Discover your training maxes and choose a program.",
};

export default async function OnboardingPage() {
  const program = await getActiveProgram();

  // Skip onboarding if a macrocycle already exists — send the user directly to their
  // current macrocycle view. This handles users who land on /onboarding with an existing
  // macrocycle (e.g. via the "Get Started" link, a browser back, or after the pre-#594
  // redirect-swallow bug left them stuck here).
  // fallback-covered-by: apps/web/app/(authed)/onboarding/page.test.tsx
  const existingDashboard = await fetchMacrocycleDashboard(program).catch(() => null);
  if (existingDashboard) redirect(`/macrocycle/${existingDashboard.macrocycleNum}`);

  // A lifter with training maxes but no current macrocycle, such as after an import's Replace
  // removed it, starts the next one from /macrocycle: this flow would write new maxes over the
  // stored ones (#1550). A failed read throws rather than risk that.
  if ((await fetchTrainingMaxes(program)).length > 0) redirect("/macrocycle");

  // The catalog (built-in + the user's custom lifts) powers the add-a-lift
  // picker on the "Enter Lifts" step. getLifts keys off the authenticated user
  // and ignores the :program param, so the active-program default is safe even
  // before a macrocycle exists.
  //
  // On fetch failure we fall back to the full built-in PICKER_LIFT_NAMES (every
  // catalog lift, #2117) rather than a short default list: it keeps the add-a-lift
  // picker fully searchable
  // even when the API is down, so users can add any catalog lift while entering
  // their training maxes. The failure is logged rather than swallowed so the
  // upstream catalog-fetch failure is observable (#458).
  // Fallback coverage (docs/standards/error-fallback-test-coverage.md, option b):
  // page.test.tsx asserts the fallback catalog is the full built-in list.
  // fallback-covered-by: apps/web/app/(authed)/onboarding/page.test.tsx
  const catalogRead = fetchLiftCatalog(program).catch((e: unknown) => {
    console.error(
      "OnboardingPage: lift catalog fetch failed, falling back to built-in PICKER_LIFT_NAMES",
      e,
    );
    return [...PICKER_LIFT_NAMES];
  });

  // The equipment step opens on a list saved before. If it can't be read the flow leaves the step
  // out (undefined), since saving from a wrong start would replace that list (#2287).
  // fallback-covered-by: apps/web/app/(authed)/onboarding/page.test.tsx
  const equipmentRead = fetchEquipment().then(
    (r): EquipmentItem[] | null | undefined => r.equipment,
    (e: unknown) => {
      console.error("OnboardingPage: equipment fetch failed, leaving out the equipment step", e);
      return undefined;
    },
  );

  const [catalog, equipment] = await Promise.all([catalogRead, equipmentRead]);

  return <OnboardingFlow catalog={catalog} equipment={equipment} />;
}
