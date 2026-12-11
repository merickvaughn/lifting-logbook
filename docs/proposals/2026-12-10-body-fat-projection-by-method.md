# Proposal: Body-Fat Percentage Projection by Method

**Status:** `draft`
**Date:** 2026-12-10
**Issue:** [#2069](https://github.com/merickvaughn/lifting-logbook/issues/2069)

---

## Problem

The Weight Projection card ([#1871](https://github.com/merickvaughn/lifting-logbook/issues/1871), proposal [PR #2043](https://github.com/merickvaughn/lifting-logbook/pull/2043)) projects trend weight up to 3 years ahead, with a likely range and a fat/lean split. It does not show where body-fat percentage is heading, which is the number many lifters actually track. The app also stores body-fat readings with no record of how they were measured. Readings from different methods are not interchangeable, and two methods on the same date would collide.

## Proposed Solution

Add a projected body-fat percentage, with a likely range, to the existing Weight Projection card on History → Measurements. It uses the same horizon as projected weight. Record the method behind each body-fat reading, add two methods the app calculates from tape measurements, and let the user filter by method. There is no new card.

### Body-fat methods

Each `body_fat` reading carries a method. Existing readings become "not recorded".

| # | Method | Source of the value |
|---|---|---|
| 1 | US Navy tape method | Calculated by the app from circumferences and height; the women's equation also uses hips ([Hodgdon and Beckett 1984, men](https://apps.dtic.mil/sti/pdfs/ADA143890.pdf); [women](https://apps.dtic.mil/sti/pdfs/ADA146456.pdf); [Hodgdon and Friedl 1999](https://apps.dtic.mil/sti/pdfs/ADA370158.pdf)) |
| 2 | Relative Fat Mass | Calculated by the app: 64 − 20 × height/waist + 12 × (0 for the male formula, 1 for the female formula) ([Woolcott and Bergman 2018](https://link.springer.com/10.1038/s41598-018-29362-1)) |
| 3 | Calipers (skinfold) | Entered |
| 4 | DEXA (dual-energy X-ray absorptiometry) | Entered |
| 5 | Air displacement (Bod Pod) | Entered |
| 6 | Underwater weighing | Entered |
| 7 | Bioelectrical impedance (smart scale or handheld) | Entered or imported |
| 8 | 3D body scan | Entered |
| 9 | Visual estimate | Entered |
| 10 | Not recorded | Existing readings only |

The two calculated methods are separate, filterable methods. Their values are computed on read and never stored. A calculated method is available once a complete set of its tape measurements exists, and its reading date is the date of the newest complete set.

Estimates based on BMI (body mass index) are excluded. They need age, which the app does not store. In the Relative Fat Mass study, BMI also predicted DXA (the same scan as DEXA) body fat much worse: root mean squared error 7.04%, against 3.51% for Relative Fat Mass ([Woolcott and Bergman 2018](https://link.springer.com/10.1038/s41598-018-29362-1)).

### One method at a time (owner decision)

- The projection starts from one method's readings. Methods are never mixed, because results from different methods are not interchangeable ([PMC8912681](https://pmc.ncbi.nlm.nih.gov/articles/PMC8912681); [Frija-Masson et al. 2021](https://pmc.ncbi.nlm.nih.gov/articles/PMC8122302) found three consumer scales all underestimated body fat against DXA).
- The default method is the method of the newest reading. The user can pick another.
- When more than one method has been used, a method filter appears. It switches the projection's starting reading and the body-fat history together.
- Differences between methods are shown as they are. The app does not try to remove them.

### Body-fat formula setting (owner decision)

The calculated methods need to know which sex-specific formula to use. An optional profile setting in UserSettings is asked for only when a calculated method is first used:

- Label: "Body-fat formula: male / female"
- Note: "These formulas were developed on groups of men and women. For most people, pick your sex at birth. If hormone therapy has changed your body composition, neither is validated for you; pick the one that matches your results from other methods, or use another method."
- It can be changed at any time. If it is left blank, the calculated methods are unavailable and all other methods still work.
- The app does not ask about gender identity. It asks only for the formula, following the National Academies' guidance to collect sex data only where sex traits are relevant ([National Academies 2022](https://nap.nationalacademies.org/read/26424), read only as a search summary). Hormone therapy changes body composition, and we found no formula validated for transgender people ([European Journal of Clinical Nutrition, 2026](https://www.nature.com/articles/s41430-026-01849-5), read only as a search summary).

### Projection model (proposed defaults; the owner has not ruled on these)

- **Core output.** Each projection point gains a body-fat percentage with a low and high bound. For each scenario it is computed as one consistent body, with fat mass and weight taken from the same scenario, so correlated errors are handled. It is not made by dividing separate weight and fat-mass ranges. The view-model only formats it.
- **Starting point.** The core model in [PR #2061](https://github.com/merickvaughn/lifting-logbook/pull/2061) (#2037) applies a body-fat input at the as-of date whatever the reading's age. Under this proposal, a reading older than the as-of date is carried forward to that date using the weight-trend change since the reading and the same fat/lean partition ([Hall 2008](https://pmc.ncbi.nlm.nih.gov/articles/PMC2376744)). The card shows the method and the reading's date.
- **Reading error in the range.** The range includes the method's typical reading error. Today the reading's own measurement error is part of no range. Each method has a constant with a citation, set in the core PR. A method with no citable figure uses the largest cited figure, and the code says so.
- **No usable reading.** If no reading is recorded and a calculated method lacks tape measurements or the formula setting, no body-fat percentage is shown. The card says how to add a reading. The weight projection is unchanged.

### Illustrative output

From running the #2037 model, before reading error is added, on a sample of 90 kg, losing 0.35 kg per week, lifting 3 days per week:

| # | Horizon | Body fat, measured 25% start |
|---|---|---|
| 1 | 1 week | 24.7% |
| 2 | 1 month | 23.7% |
| 3 | 1 quarter | 21.3% |
| 4 | 1 year | 12.6% |

With an assumed start (25%, range 15–35%, as in #2037), the 1-year value is also 12.6%, with a range of about 3–24%. The built card's ranges will be wider, since they add each method's reading error.

### Scope of work

| # | Work | Issue | Depends on | Contents |
|---|---|---|---|---|
| 1 | Core | #2070 | #2037 | The two formulas; body-fat percentage points and range; carry-forward; per-method error constants with citations |
| 2 | API and data | #2071 | #2070 (calculated series) | Method field on `body_fat`; uniqueness changed so two methods can share a date; existing rows set to "not recorded"; formula setting; calculated series on read; Download My Data; reversible migration |
| 3 | Web entry and filter | #2072 | #2071 | Method on the entry form; method filter on History → Measurements |
| 4 | Endpoint and view-model | Amend #2038 | #2070, #2071 | Takes a method; returns the available methods and body-fat points; no values in logs or spans; view-model formats without recalculating |
| 5 | Card | Amend #2039 | #2038 | Body-fat percentage and range; method filter; no-reading prompt; formula prompt |
| 6 | Health Connect import | Amend #2059 | #2071 | Imported readings tagged bioelectrical impedance, with a note that the source is assumed |

### Privacy

Body fat and the formula choice are health data. No values and no formula choice appear in logs or spans. They are never sent to any language model. They are included in Download My Data and removed on account deletion.

## Acceptance Criteria

- [ ] US Navy and Relative Fat Mass formulas match worked examples computed by hand from the published equations, each test citing its source (`npm test -w @lifting-logbook/core`). Example for Relative Fat Mass: height 180 cm and waist 90 cm give 24% with the male formula and 36% with the female formula.
- [ ] The formula setting picks the coefficients: the same measurements give different results for male and female, and the women's Navy equation uses hips (`npm test -w @lifting-logbook/core`).
- [ ] Two `body_fat` readings with different methods on the same date are both stored and returned. A second reading with the same method on that date replaces the first, as today (`npm test -w @lifting-logbook/api`).
- [ ] The migration sets existing `body_fat` rows to "not recorded" and has a working down migration (`npm test -w @lifting-logbook/api`, database end-to-end suite).
- [ ] With no method requested, the endpoint uses the method of the newest reading. Requesting another method switches both the projection start and the body-fat history to that method's readings only (`npm test -w @lifting-logbook/api`).
- [ ] With no usable reading, the endpoint returns no body-fat points and unchanged weight points. The card shows how to add a reading (`npm test -w @lifting-logbook/api` and `npm test -w @lifting-logbook/web`).
- [ ] With the formula setting blank, calculated methods are not offered and other methods still project. Choosing a calculated method shows the formula prompt with the label and note above (`npm test -w @lifting-logbook/api` and `npm test -w @lifting-logbook/web`).
- [ ] Each point's body-fat range is wider when the method's error constant is larger, all else equal. A method with no cited figure uses the largest cited constant (`npm test -w @lifting-logbook/core`).
- [ ] Each point's percentage, low and high come from per-scenario fat mass and weight, not from dividing separate ranges (`npm test -w @lifting-logbook/core`).
- [ ] A reading older than the as-of date is carried forward using the weight-trend change and the fat/lean partition. The card shows the method and reading date (`npm test -w @lifting-logbook/core` and `npm test -w @lifting-logbook/web`).
- [ ] A second user cannot see or change the first user's readings, calculated values or formula setting, under the restricted database identity (`npm test -w @lifting-logbook/api`).
- [ ] Download My Data includes each reading's method and the formula setting. Account deletion removes them (`npm test -w @lifting-logbook/api`).
- [ ] Captured log output and span attributes for the body-fat and projection requests contain no body-fat values and no formula choice (`npm test -w @lifting-logbook/api`).
- [ ] The view-model formats percentage and range without recalculating them (`npm test -w @lifting-logbook/view-models`).
- [ ] The card's projected body fat has a text alternative stating the method, the start, and the value and range at each horizon (`npm test -w @lifting-logbook/web`).

## Out of Scope

- Estimates based on BMI.
- Mixing or calibrating readings across methods.
- Storing sex, birth date or gender identity.
- A separate body-fat card.
- Storing calculated values.

## Open Questions

1. **Waist definitions differ.** The women's Navy equation measures at the narrowest point. Relative Fat Mass uses the top of the hip bone. The app's `natural_waist` hint says "at the navel". Should the app add measurement kinds or change the hint text?
2. **Cited error for each method.** Which figure does each method use? The 3–4 point figure for the Navy equations comes from a search summary and must be checked against the Hodgdon reports in the core PR. Relative Fat Mass has 3.51% against DXA. Several entered methods may have no citable figure.

## References

1. Weight Projection: issue https://github.com/merickvaughn/lifting-logbook/issues/1871; proposal PR https://github.com/merickvaughn/lifting-logbook/pull/2043; core model PR https://github.com/merickvaughn/lifting-logbook/pull/2061
2. Hall KD. 2008. Fat/lean partition. https://pmc.ncbi.nlm.nih.gov/articles/PMC2376744
3. Hodgdon JA, Beckett MB. 1984. US Navy equations, men. https://apps.dtic.mil/sti/pdfs/ADA143890.pdf
4. Hodgdon JA, Beckett MB. 1984. US Navy equations, women. https://apps.dtic.mil/sti/pdfs/ADA146456.pdf
5. Hodgdon JA, Friedl KE. 1999. Review of Department of Defense body-fat equations. https://apps.dtic.mil/sti/pdfs/ADA370158.pdf
6. Woolcott OO, Bergman RN. 2018. Relative Fat Mass. https://link.springer.com/10.1038/s41598-018-29362-1
7. Frija-Masson J et al. 2021. Consumer smart scales compared with DXA. https://pmc.ncbi.nlm.nih.gov/articles/PMC8122302
8. Lopez-Gonzalez D et al. 2022. Body composition assessment in Mexican children and adolescents, part 1 (methods "are not interchangeable"; not an adult sample). https://pmc.ncbi.nlm.nih.gov/articles/PMC8912681
9. European Journal of Clinical Nutrition, 2026, on hormone therapy and body composition (page not read; search summary only). https://www.nature.com/articles/s41430-026-01849-5
10. National Academies of Sciences, Engineering, and Medicine. 2022. Measuring sex, gender identity, and sexual orientation (page not read; search summary only). https://nap.nationalacademies.org/read/26424
