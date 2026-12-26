# Proposal: Maintenance Body-Weight Range

**Status:** `accepted`
**Date:** 2026-12-23
**Issue:** [#2867](https://github.com/merickvaughn/lifting-logbook/issues/2867)

---

## Problem

A lifter who wants to stay in a body-weight band has nowhere to say so. The app records weigh-ins
(History → Measurements), physique measurements (the Physique page) and diet phases, but holds no
goal or target body weight: the only goals are per-lift strength goals, and a diet phase stores
dates and nothing else. The [body-weight history proposal](2026-12-03-body-weight-history.md) left
goal weights out of scope. So the weigh-in chart has no reference line, nothing notices a drift out
of the band, and nothing connects that drift to starting a Cut or a Bulk.

The owner asked for this on 2026-12-23: a maintenance range with a top of 175 lb and, for now, a
bottom of 160 lb. Their past weigh-ins are being imported from chin-up notes at the same time, so
the chart will have the history a band needs.

## Proposed Solution

**One maintenance range per lifter**, set on Physique settings (`/settings/physique`) beside the
check thresholds and age. It has a bottom and a top, both required, in lb or kg, stored as entered.
Clearing it removes the range. To compare, the range and each weigh-in are converted to kg; every
message shows weights in the lifter's preferred unit. The range is what a Diet maintenance phase
aims to stay within, so that phase holds back neither suggestion below, and the glossary entry says
so. Owner decisions, 2026-12-23:

| # | Decision | Chosen | Rejected |
|---|---|---|---|
| 1 | What the range does | All four uses below | A chart band alone |
| 2 | Scope | One range per lifter, whatever phase is active | A range per diet phase; a lifter range plus phase targets |
| 3 | A provisional edge | No marking: the bottom is stored as 160 and changed later | An optional edge; a "not sure yet" flag that silences that edge |
| 4 | Which weight is compared | The smoothed trend weight | The latest weigh-in; the trend held past the edge for N days |
| 5 | Where it shows | Set on Physique settings; flagged on Physique and under the chart | Set on History → Measurements; Physique only |

**What the range does:**

1. **A band on the body-weight chart.** History → Measurements shades the range behind the weight
   line, in the lifter's unit, so each weigh-in reads against it.
2. **A flag when the trend is outside it.** The comparison uses the trend weight, the exponentially
   weighted moving average the weight projection already computes in core
   (`TREND_SMOOTHING_FACTOR`, 0.1: each day moves the trend a tenth of the way to that day's
   weigh-in), moved out of `weightProjection.ts` into an exported function so both features share
   it. A single heavy day doesn't flag; a real drift does, a week or two later. The flag shows on
   the Physique page as a body-weight finding beside the four checks, and under the chart: "Trend
   176.2 lb, 1.2 lb above your 160–175 lb range." With no weigh-in in the last
   `MAX_WEIGH_IN_AGE_DAYS` (14), there is no current trend and nothing is flagged.
3. **A diet-phase suggestion.** A trend above the top suggests a Cut; below the bottom, a Bulk. The
   suggestion opens the phase form with that phase starting today. None is shown while a diet phase
   already heading that way is active (a Cut while above, a Bulk while below); a Diet maintenance
   phase holds back neither. It can be dismissed,
   like the training-phase focus-block suggestion (#2478); a dismissal holds until the trend comes
   back inside the range, so the next drift asks again.
4. **A target in the weight projection.** Once the projection card
   ([#2039](https://github.com/merickvaughn/lifting-logbook/issues/2039)) ships, it says when the
   projected trend enters or leaves the range at the current rate, and draws the band on its chart.

**Delivery**, as sub-issues of this proposal's issue, in order:

1. Storage, API and settings: the range on `user_settings`, `GET`/`PUT` through the existing
   settings route, the Physique settings form, the data export.
2. The shared trend function in core, the chart band and the out-of-range flag on both pages.
3. The Cut and Bulk suggestion and its dismissal.
4. The projection target, after #2039.

## Acceptance Criteria

- [ ] The lifter can save, change and clear a range on Physique settings in lb or kg, and a bottom
  that isn't below the top, or a value outside the catalog's weigh-in bounds (20 to 1000 lb, or the
  same in kg, as `PUT /body-weight` applies them), is refused with a message: a web form test for save, change, clear and each refusal, and an
  API e2e test for the refusals.
- [ ] The range is stored per user, as entered, and another user can't read or set it: an API e2e
  test and a DB e2e test under the restricted application role.
- [ ] The data export carries the range: the export database test reads it back from
  `logbook.json`.
- [ ] Core exports one trend-weight function that the weight projection and the range check both
  call, with unchanged projection results: core unit tests, including the existing projection
  tests passing untouched.
- [ ] The History → Measurements body-weight chart shades the range in the lifter's unit, and draws
  none without a range: a web component test for both, and the band visible in a Playwright
  screenshot.
- [ ] A trend above the top, below the bottom, or inside the range flags above, below or nothing,
  on the Physique page and under the chart, and a trend older than 14 days flags nothing: view-model
  tests for each case, and a component test on each page.
- [ ] One weigh-in past an edge, with the trend still inside, flags nothing: a view-model test.
- [ ] A range entered in lb is compared correctly with weigh-ins entered in kg, and the flag shows
  the lifter's preferred unit: a view-model test with mixed units.
- [ ] A trend above the range suggests a Cut and below it a Bulk, opening the phase form with that
  phase starting today; an active Cut (above) or Bulk (below) shows none: view-model tests for each
  case and a Playwright test for show and accept.
- [ ] A dismissed suggestion stays dismissed across a reload until the trend re-enters the range,
  then a later drift suggests again: a view-model test for the re-arm, an API e2e test for the
  stored dismissal, and a Playwright test for dismiss and reload.
- [ ] The weight projection card says when the projected trend enters or leaves the range, and
  draws the band: a view-model test and a component test, after #2039 ships.
- [ ] `docs/spec/` gains entries for the range, the flag and the suggestion, and
  `docs/glossary.md` defines the maintenance range and trend weight: the spec traceability check
  lists them.
- [ ] The owner's range is set to 160–175 lb once part 1 reaches production, and shows on Physique
  settings and the chart: a screenshot on the issue.

## Out of Scope

- **A range per diet phase, or a target weight on a Cut or Bulk.** The owner chose one range per
  lifter; phase targets can be proposed later.
- **Marking an edge as provisional.** The owner chose to store 160 plainly and change it later.
- **Calorie advice.** The suggestion names a phase; the calorie target belongs to
  [#2041](https://github.com/merickvaughn/lifting-logbook/issues/2041).
- **Starting a phase automatically.** The lifter confirms every phase.
- **Body-fat or lean-mass ranges.**
- **Notifications** outside the app's pages.
- **The mobile app**, which gets the view-model and can show the flag in a later change.

## References

- [Body-weight history proposal](2026-12-03-body-weight-history.md): weigh-ins per lifter, the chart.
- [Diet and training phases proposal](2026-12-03-diet-and-training-phases.md): Cut, Bulk, Recomp,
  Maintenance.
- [Weight projection proposal](2026-12-10-weight-projection.md): the smoothed trend weight.
- [Physique explorer proposal](2026-12-13-physique-explorer.md): the checks, settings and findings.
- [#2478](https://github.com/merickvaughn/lifting-logbook/issues/2478): the focus-block suggestion
  and its dismissal, the pattern the Cut and Bulk suggestion follows.
- J. S. Hunter, "The Exponentially Weighted Moving Average," *Journal of Quality Technology* 18(4),
  1986, pp. 203–210: the smoothing the trend weight uses.
