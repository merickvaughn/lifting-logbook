# Proposal: Program compliance tracking

**Status:** `shipped` (the API and web in PR #3474, the phone in PR #3490; skipping from the phone in #3575)
**Date:** 2026-12-30
**Issue:** [#3339](https://github.com/merickvaughn/lifting-logbook/issues/3339)

---

## Problem

The lifter has no measure of whether they are keeping to their programs. The dashboard's progress
bar divides completed workouts by every workout in the macrocycle, so it reads 25% a quarter of the
way through a perfect run, and the PRD's workout log completion rate is a database query only the
owner can run. A skipped workout keeps an optional free-text reason that nothing counts, so the
same cause (an injury, excessive fatigue) can recur program after program without being noticed,
when it may point at a nutrition problem or at the programming's intensity or volume.

## Proposed Solution

The app measures **compliance**: the share of workouts due in a rolling quarter that were done,
against a goal the lifter sets (90% by default). The dashboard shows it in one line; History shows
the breakdown by skip reason and flags a legitimate reason that recurs across programs, pointing at
nutrition and recovery or at intensity and volume. Skipping a workout asks for a reason from a
fixed list, with the existing note kept.

### Decisions (the owner, 2026-12-29)

| # | Decision | Chosen | Alternatives rejected |
|---|---|---|---|
| 1 | Which workouts compliance counts | A **rolling quarter**: the workouts due in the last 13 weeks (91 days), across macrocycle and program boundaries | Due so far in the current macrocycle; the whole macrocycle (the progress bar's denominator); ended macrocycles only |
| 2 | How a skip with a legitimate reason counts | **Missed, shown apart**: it counts against compliance like any miss, and the figure says how many misses were legitimate | Excluded from the denominator (could keep a recurring injury at 100% and hide it); two figures, raw and adjusted |
| 3 | The skip reasons | **A fixed list plus the optional note**: Injury, Excessive fatigue, Illness, Travel, Schedule conflict, Other. Injury, Excessive fatigue and Illness are **legitimate**; the rest are not. A skip saved before the list keeps its text as the note and has no reason (unclassified) | Every listed reason legitimate; a setting that marks which reasons are legitimate |
| 4 | Where the goal is set | **Per user**, in Settings, default 90% | Per user with a per-program override (a quarter crossing two programs would need a blended goal); per macrocycle |
| 5 | Where compliance shows | **The dashboard and History**: a compact line on the web dashboard (`/macrocycle/<n>`) and the mobile Today tab, such as "86% of workouts done · goal 90%"; the full section on History (web and mobile) | Dashboard only (crowds the page used mid-workout); a new Compliance page |
| 6 | When a reason is flagged as recurring | **The same legitimate reason in 2 or more macrocycles**, over all history. Excessive fatigue and Illness point at nutrition and recovery; Injury and Excessive fatigue point at intensity and volume | Three or more skips for one reason inside the rolling quarter; either condition |

### How it is computed

- **Due:** a workout whose day (its reschedule override, else its scheduled date, as the dashboard
  dates it) falls in the window and before today, plus today's workout once it has sets logged. An
  upcoming workout never counts. The window is the 91 days ending today.
- **Done:** a due workout with sets logged (completed or partly logged, as the dashboard's status).
  Counting a partly logged workout as done is a default the session picked, not one of the
  owner's six decisions; the owner can revise it at PR 1's sign-off.
- **Missed:** every other due workout: no sets and no skip, or skipped. A skip is legitimate when
  its reason is Injury, Excessive fatigue or Illness.
- **Compliance** = done ÷ due, rounded to a whole percent. With nothing due, no figure is shown.
- The calculation is a pure function in `packages/core`, shared by the API, web and mobile.

## Acceptance Criteria

- [ ] A `packages/core` function computes compliance for a window from dated workouts with their
      status and skip reason, and its tests cover: a perfect run reads 100%; an upcoming workout
      never counts; a legitimate skip counts as missed and is counted in `legitimateMisses`; a
      window crossing two macrocycles counts both; nothing due gives no figure
      (`npm test -w @lifting-logbook/core`).
- [ ] Skipping a workout on web and mobile offers the six reasons and the optional note; the API
      stores the reason beside the note, and a skip saved earlier reads with no reason and its text
      as the note (an API e2e test; the web and mobile skip-form tests).
- [ ] Settings on web and mobile has a compliance goal, 1 to 100%, default 90%, saved per user
      (an API e2e test of the settings round trip; the settings form tests).
- [ ] An API endpoint returns the rolling-quarter compliance for the lifter's today: done, due,
      missed, legitimate misses, the goal, per-reason counts and the recurring reasons (an API e2e
      test against the in-memory adapters, and the OpenAPI spec regenerated).
- [ ] The web dashboard and the mobile Today tab show one line: the percentage, the goal, and
      whether it meets it (component tests; a screenshot of each in the PR).
- [ ] History on web and mobile shows the figure, the count of each skip reason across programs,
      and for each reason recurring in 2 or more macrocycles a note naming nutrition and recovery or
      intensity and volume (component tests; a screenshot of each in the PR).
- [ ] The specification catalogue has entries for these requirements and rules, `proposed` while
      this is accepted and `accepted` once shipped (`node scripts/check-spec-traceability.mjs`).

## Out of Scope

- Changing the progress bar, which keeps counting the whole macrocycle.
- Changing the PRD's workout log completion rate query, which measures logging within 24 hours.
- Notifications or reminders when compliance falls below the goal.
- Reading nutrition or sleep data to diagnose a recurring reason; the note only points at them.
- Reclassifying skips saved before the reason list; they stay unclassified.

## Plan

One PR per piece, in order:

1. Core calculation and the reason list (`packages/core`, `packages/types`).
2. API: the reason column, the goal setting and the compliance endpoint (`apps/api`).
3. Web: the skip form's reasons, the Settings goal, the dashboard line and the History section.
4. Mobile: the same on the Today tab, Settings, the skip form and History.

## References

- [docs/domain-model.md](../domain-model.md): the workout statuses and `macrocycle_scheduled_workout`.
- [docs/glossary.md](../glossary.md): program, macrocycle and workout.
- [#2492](https://github.com/merickvaughn/lifting-logbook/issues/2492): the skip reason shown on a workout.
- [#2840](https://github.com/merickvaughn/lifting-logbook/issues/2840): the workout log completion rate's first due day.
