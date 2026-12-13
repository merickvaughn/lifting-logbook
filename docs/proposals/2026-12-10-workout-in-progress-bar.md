# Proposal: Workout-in-Progress Bar

**Status:** `accepted`
**Date:** 2026-12-10
**Issue:** [#1785](https://github.com/merickvaughn/lifting-logbook/issues/1785)

---

## Problem

A workout in progress is safe to leave: each set is saved when it's logged, unlogged values persist as drafts (#878), and the rest-timer run persists in `localStorage` (`ll.timer.v1`). But only the workout's own pages show that a workout is in progress. A lifter who goes to History, Settings or the dashboard between sets has no link back to the workout and no sign that its timer is still running.

## Decisions

The owner made these four choices on 2026-12-10, one at a time.

| # | Question | Decision | Alternatives rejected |
|---|---|---|---|
| 1 | What counts as "in progress" | A rest-timer run is active: `ll.timer.v1` holds a run. | Today's workout with logged sets: needs an API read on every page and has no clear end. Either signal: more cases to explain for little gain. |
| 2 | Where it shows | A slim bar under the app nav, on every signed-in page. | The timer dock on every page: it pushes content, and its controls belong on the workout. A badge on a nav item: easy to miss, and can't show time. |
| 3 | What it says | The workout's name and the timer's time left in the current phase, linking back to the workout. | A link only: drops the reason to look. Full timer controls: duplicates the dock. |
| 4 | Phone layout | One line; the workout name truncates first, the time never does. | Two lines: takes more of a small screen. Hiding the name: the lifter can't tell which workout. |

Defaults picked without asking:
- The bar is hidden on a page that already shows the workout's timer (the workout's detail page, its timer page, a non-cycle workout's page).
- It ends when the timer run ends: the lifter ends it, it runs past the last set, or the run is cleared.

## How it works

- The workout pages that run the timer (`WorkoutTimerProvider` and the timer page) publish a small record to `localStorage` under `ll.workoutInProgress.v1` whenever the run's phase or pause state changes: the timer's workout key, the workout's title, the page to return to, and when the current phase reaches zero (or the seconds left, while paused). When the run ends they delete it.
- `WorkoutInProgressBar`, in the `(authed)` layout under `AppNav`, shows the record only while `ll.timer.v1` still holds a run for the same workout, so a record left by a crashed tab can't outlive its run. It counts the time down each second from the stored end time, the same wall-clock arithmetic the dial uses, and says "Paused" while paused. It re-reads on navigation, on a same-tab publish and on the browser's `storage` event from other tabs.
- No API call and no server change. Mobile has its own navigation and is out of scope.

## Out of scope

- Restoring which lift the logger showed, per-lift or overview mode, or unsaved complex rounds (the other losses #1785 lists).
- A bar for a workout with logged sets but no running timer.

## References

- Rest timer: [Workout Rest Timer proposal](./2026-08-28-workout-rest-timer.md), `packages/core/src/timer/storage.ts`.
- [WAI-ARIA Authoring Practices: landmark regions](https://www.w3.org/WAI/ARIA/apg/practices/landmark-regions/), for the bar's `nav` landmark name.
