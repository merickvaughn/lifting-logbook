# Proposal: Weight Projection

**Status:** `accepted`
**Date:** 2026-12-10
**Issue:** [#1871](https://github.com/merickvaughn/lifting-logbook/issues/1871)

---

## Problem

The logbook records weigh-ins ([#1605](https://github.com/merickvaughn/lifting-logbook/issues/1605))
and body measurements, including body-fat % ([#1853](https://github.com/merickvaughn/lifting-logbook/issues/1853)),
but it can't say where the lifter's weight is heading. The owner wants to see projected weight a
week, a month, a quarter and a year out. The projection should allow for how often they lift and,
once an activity tracker is connected, for how much activity they do and of what kind.

A fixed 3500 kcal/lb extrapolation gets the year badly wrong, because expenditure falls as weight
falls ([Hall and Chow](https://pmc.ncbi.nlm.nih.gov/articles/PMC3880593)). It also ignores what
lifting changes most: how much of the loss is fat and how much is lean tissue.

## Proposed Solution

A **weight projection card** on History → Measurements, next to the weigh-in chart it extends. It
shows:

- a horizon made of a count and a unit: a number (default 1) beside a Week / Month / Quarter / Year
  switch, so "6 weeks", "3 months" or "2 quarters" all work. The horizon is capped at 3 years
  (156 weeks, 36 months, 12 quarters, 3 years), past which the range is too wide to mean much; a
  larger count shows the cap and says why. The last horizon used is remembered;
- the projected trend weight at that horizon with a likely range, the change, and the weekly rate;
- a chart of the last six weeks of trend weight and weigh-ins, then a dashed projection inside a
  shaded range that widens with the horizon;
- how the projected loss splits between fat and lean tissue, given the lifter's logged lifting days
  a week;
- once tracker data exists, one optional "What if I eat N kcal a day" field;
- the active diet phase ([#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560)) as a
  label, for example "During your Cut". Phases never hide the card;
- before there's enough history, a progress bar that says what is missing and roughly when the
  projection will appear.

The approved mockup is the one from the 2026-12-10 design session: the card above, and the
not-enough-history state.

**Weigh-ins first, tracker data later.** The mobile app is a placeholder with no sign-in yet
([#1617](https://github.com/merickvaughn/lifting-logbook/issues/1617)), so Health Connect data can't
reach the API until the mobile phase gets that far. The first PRs project from the weigh-in trend
alone, which already supports the dynamic model, the fat and lean split, and the widening range.
The tracker adds two things when it lands: changes in activity move the projection, and the "what
if" field gets an absolute intake to work from.

### Model

1. **Trend weight.** Smooth weigh-ins with an exponentially weighted moving average so day-to-day
   water swings don't drive the projection. Weigh-ins are stored and computed in kg and shown in
   the lifter's unit.
2. **Energy balance.** Over a trailing window, the rate of energy stored is the trend slope times
   the energy density of the tissue gained or lost. With tracker data, **effective intake = tracker
   total expenditure + energy stored**. A steady tracker error appears in both the inferred intake
   and the projected expenditure, so it cancels: only *changes* in activity move the projection.
3. **Dynamic, not linear.** Expenditure falls as weight falls, so the projection steps day by day
   and recomputes the deficit as weight changes, after Hall's model
   ([Hall et al., Lancet 2011](https://www.nih.gov/node/21751),
   [model appendix](https://www.niddk.nih.gov/-/media/Files/BWP/Hall_Lancet_Web_Appendix.pdf)).
   Week and month stay close to linear; quarter and year don't.
4. **Composition of the change.** A Forbes-style partition sets the lean share of a change from the
   current fat mass ([Hall 2008](https://pmc.ncbi.nlm.nih.gov/articles/PMC2376744)). Body-fat % from
   #1853, when present, sets the starting fat mass; otherwise a default with a wider range.
   Lifting frequency from the app's own logged workouts lowers the lean share during a deficit
   ([Sardeli et al. 2018](https://pmc.ncbi.nlm.nih.gov/articles/PMC5946208)). The size of that
   shift is a model parameter, set and documented in the core PR, not a measured constant.
5. **Uncertainty.** The range comes from the residual scatter of weigh-ins around the trend and the
   uncertainty of the slope, and widens with the horizon.
6. **Minimum history.** 14 days of weigh-ins before any projection, and 14 days of tracker data
   before activity or the "what if" field apply. The window length, smoothing factor and minimums
   are constants in one place, to be tuned against the owner's data.

### Energy figures

| # | Figure | Value | Source |
|---|---|---|---|
| 1 | Fat mass, energy density | 39.5 MJ/kg ≈ 9,440 kcal/kg | [Hall 2008](https://pmc.ncbi.nlm.nih.gov/articles/PMC2376744), also the Body Weight Planner [appendix](https://www.niddk.nih.gov/-/media/Files/BWP/Hall_Lancet_Web_Appendix.pdf) |
| 2 | Lean tissue, energy density | 7.6 MJ/kg ≈ 1,816 kcal/kg | Same |
| 3 | Skeletal muscle, resting burn | 13 kcal/kg/day | Elia M., "Organ and tissue contribution to metabolic rate", in Kinney and Tucker (eds.), *Energy Metabolism: Tissue Determinants and Cellular Corollaries*, Raven Press, 1992, pp. 61–79; checked across adulthood by [Wang et al. 2010](https://pmc.ncbi.nlm.nih.gov/articles/PMC2980962) (12.6 for adults over 50) |

Issue #1871 gave fat as about 7,700 kcal/kg. That is the 3500 kcal/lb rule converted to kg, and it
describes adipose *tissue*, which includes water and other components. A Forbes-style partition
splits the change into fat *mass* and lean mass, so the model uses 9,440 kcal/kg for fat.

Muscle's resting burn is small: 2 kg of added muscle is about 26 kcal a day. The card doesn't claim
more. Lifting's large effect is on the composition of loss (row 2 against row 1).

### Data and sources

| # | Store | Key fields | Uniqueness |
|---|---|---|---|
| 1 | `daily_energy` | user, date, source, active kcal, resting kcal, steps | user + date + source |
| 2 | `activity_session` | user, source, external id, start, type, duration, active kcal | user + source + external id |
| 3 | `calorie_target` | user, start date, optional end date, kcal/day | no overlap; dated stretches like #1560 |

Every source writes through one port, `IActivitySource`, so a later Garmin API, file upload or
manual-entry adapter writes the same rows. The first adapter is Android Health Connect, read by the
Expo app from `ActiveCaloriesBurnedRecord`, `BasalMetabolicRateRecord`,
`TotalCaloriesBurnedRecord` and `ExerciseSessionRecord`
([data types](https://developer.android.com/health-and-fitness/guides/health-connect/plan/data-types)).
It needs a development build with a native Health Connect module, not Expo Go.

**A logged workout is the source of truth for a lifting session.** A tracker strength session that
overlaps a logged workout counts as that session, not as an extra one.

### Where the code lives

A pure projection function in `packages/core`; the card's data shaped in `packages/view-models`, so
the web card and a later mobile card share one output; storage and the projection endpoint in
`apps/api`.

### Privacy and observability

Energy and activity data is health data (special-category data under
[GDPR Art. 9](https://eur-lex.europa.eu/eli/reg/2016/679/oj)). Logs and spans carry counts and
kinds, never calorie or weight values, and are keyed on `user_tag`. Download My Data includes the
new rows. Disconnecting a source deletes its synced rows on request.

### Pull requests

One sub-issue per PR. Order: 1 any time; 2 → 3 → 4; 5 after 2 and 3; 6 after 4 and 5; 7 after 5, the
Health Connect field spike, and mobile sign-in.

| # | Sub-issue | PR | Depends on |
|---|---|---|---|
| 1 | [#2036](https://github.com/merickvaughn/lifting-logbook/issues/2036) | PRD: lift the wearable non-goal and narrow the nutrition one, with a changelog entry | — |
| 2 | [#2037](https://github.com/merickvaughn/lifting-logbook/issues/2037) | Core: the projection model | — |
| 3 | [#2038](https://github.com/merickvaughn/lifting-logbook/issues/2038) | API and view-model: the weigh-in projection endpoint | 2 |
| 4 | [#2039](https://github.com/merickvaughn/lifting-logbook/issues/2039) | Web: the projection card on History → Measurements | 3 |
| 5 | [#2040](https://github.com/merickvaughn/lifting-logbook/issues/2040) | API: energy, activity and calorie-target storage behind `IActivitySource`; the projection uses them | 2, 3 |
| 6 | [#2041](https://github.com/merickvaughn/lifting-logbook/issues/2041) | Web: the "what if" field and activity in the card | 4, 5 |
| 7 | [#2042](https://github.com/merickvaughn/lifting-logbook/issues/2042) | Mobile: Health Connect sync | 5, the field spike, #1617 sign-in |

## Acceptance Criteria

- [ ] `docs/PRD.md` Non-Goals no longer lists wearable integration, narrows nutrition tracking to
  "no food or macro logging", and its Changelog has a Material entry for this change. Check: read
  both sections on `main`.
- [ ] A `packages/core` unit test: the yearly projection loses less weight than a fixed 3500 kcal/lb
  extrapolation of the same starting deficit.
- [ ] A `packages/core` unit test: for the same deficit, more lifting days a week project a smaller
  scale-weight loss and a larger fat share of it.
- [ ] A `packages/core` unit test: with constant activity, adding a constant calorie offset to every
  tracker day leaves the projected weight unchanged.
- [ ] A `packages/core` unit test: below 14 days of weigh-ins the function returns a
  not-enough-history result naming what is missing.
- [ ] An API e2e test: `GET` the projection for a user with 28 days of weigh-ins returns week,
  month, quarter and year points with ranges; a second user gets nothing of the first user's.
- [ ] An API DB e2e test posts two days of `daily_energy` from one source, posts one again with new
  values, and reads back two rows, one updated; a second user reads back nothing.
- [ ] An API test asserts that an energy sync logs counts and that no log line contains a calorie
  value.
- [ ] The data-export test's Download My Data JSON contains the daily energy rows, the activity
  sessions and the calorie targets, without `userId`.
- [ ] A `packages/core` unit test: the projection takes any horizon in days up to 3 years, and
  "3 months" ends on the same date as three successive 1-month steps.
- [ ] A web component test: the card shows each of the four units, a count of 3 with the month
  unit projects to 3 months out, a count past the 3-year cap shows the cap and its reason, the
  range widens with the horizon, the phase label when a phase is active, and the not-enough-history state below the
  minimum.
- [ ] A Health Connect field-spike comment on #1871 lists which Garmin fields reach Health Connect
  on the owner's phone, before the mobile sync PR starts.

## Out of Scope

- Food or macro logging. The only intake input is one optional daily calorie target.
- Garmin's own Health API, which is
  [limited to approved business developers](https://developer.garmin.com/gc-developer-program/health-api).
- A home-screen card. The card lives on History → Measurements only.
- Hiding the card outside a Cut. Phases label it, never gate it.
- iOS HealthKit. The Health Connect adapter is Android only; the port leaves room for another.

## Open Questions

1. **Field spike:** which Garmin fields reach Health Connect on the owner's phone? Are active and
   resting calories both written, and are strength sessions written as exercise sessions? Gates PR 7.
2. The trailing-window length, the smoothing factor and the minimum history, tuned against the
   owner's real data in PR 2.
3. How much a lifting day lowers the lean share of loss. Set in PR 2 from the literature, with the
   reasoning recorded there.

## References

- Hall K. D., [What is the required energy deficit per unit weight loss?](https://pmc.ncbi.nlm.nih.gov/articles/PMC2376744), *Int J Obes* 2008.
- Hall K. D. et al., Lancet 2011, [NIH announcement](https://www.nih.gov/node/21751) and [model appendix](https://www.niddk.nih.gov/-/media/Files/BWP/Hall_Lancet_Web_Appendix.pdf).
- Hall K. D. and Chow C. C., [Time to correctly predict the amount of weight loss with dieting](https://pmc.ncbi.nlm.nih.gov/articles/PMC3880593).
- Elia M., "Organ and tissue contribution to metabolic rate", 1992 (book chapter, cited above).
- Wang Z. et al., [Specific metabolic rates of major organs and tissues across adulthood](https://pmc.ncbi.nlm.nih.gov/articles/PMC2980962), *Am J Clin Nutr* 2010.
- Sardeli A. V. et al., [Resistance training prevents muscle loss induced by caloric restriction in obese elderly individuals](https://pmc.ncbi.nlm.nih.gov/articles/PMC5946208), *Nutrients* 2018.
- Android, [Health Connect data types](https://developer.android.com/health-and-fitness/guides/health-connect/plan/data-types).
- Garmin, [Health API](https://developer.garmin.com/gc-developer-program/health-api).
- [GDPR, Regulation (EU) 2016/679](https://eur-lex.europa.eu/eli/reg/2016/679/oj), Art. 9.
