# Proposal: Physique Explorer — Find Lagging Areas from Measurements and Suggest a Focus Block

**Status:** `shipped`
**Date:** 2026-12-13
**Issue:** [#2218](https://github.com/merickvaughn/lifting-logbook/issues/2218)

---

## Problem

[Focus blocks](2026-10-24-focus-work-accessory-blocks.md) let the Consistent Intermediate Lifter
bring up a lagging area for a month or a quarter, but the lifter has to decide which area lags by
eye. [Body measurements](2026-12-08-body-measurement-tracking.md) are now recorded, including left
and right limbs, yet the app does nothing with them beyond a chart, and that proposal kept every
computed figure out of scope. So the lifter has the numbers that could say "your left arm is 4%
smaller than your right" or "your calves haven't grown in six months while your thighs have", and
still picks the next focus block by guesswork. This serves job J3 (track progress within a block):
whether a focus block moved the area it targeted is only visible if the area was measured before
and after.

## Proposed Solution

A **physique explorer**: a Physique page, on web and mobile, that reads the lifter's measurements,
flags areas that look out of balance, and, for each finding, offers to start a focus block for that
area today or at the start of the next macrocycle. The lifter confirms every block; the explorer
never creates one on its own, which keeps it inside the PRD's non-goal "Automated programming
generation" (the lifter configures, the app applies the math).

### 1. New measurement kinds

The measurement catalog (`packages/core/src/measurements/catalog.ts`) gains:

| # | Kind | Group | Left/right | How it is taken |
|---|---|---|---|---|
| 1 | Flexed upper arm | circumference | yes | Around the peak of the biceps with the elbow bent and the arm flexed. The existing Upper arm kind becomes relaxed only, and its hint drops "or flexed". |
| 2 | Back width | static (point to point) | no | Across the back at the widest part of the lats, armpit fold to armpit fold, arms relaxed. |
| 3 | Mid-thigh | circumference | yes | Around the thigh at a set distance above the top of the kneecap. The lifter records the distance once in settings (default 15 cm / 6 in) so every reading uses the same point. |
| 4 | Wrist | static | no | Around the wrist just above the wrist bone (toward the hand), the smallest point. Frame size; does not change with training. |
| 5 | Ankle | static | no | Around the narrowest point of the ankle, above the ankle bones. Frame size. |

The existing Calf kind already uses a reproducible landmark (the fullest part), so it is kept as is.

### 2. Skinfolds

A new **skinfold** measurement group holds the seven Jackson-Pollock sites: chest, midaxillary,
triceps, subscapular, abdomen, suprailiac and thigh, each with an ISO-style how-to hint. Skinfolds
are stored in millimetres, a new unit for the catalog (`mm`, entered and shown as mm whatever the
length-unit setting). With all seven sites recorded on one date, the app calculates body fat with
the Jackson-Pollock seven-site equation and the Siri equation, as a new **calculated** body-fat
method beside the US Navy and Relative Fat Mass methods of the
[body-fat projection proposal](2026-12-10-body-fat-projection-by-method.md). It uses the existing
male/female body-fat formula setting and needs the lifter's age, asked once when the method is
first used.

Skinfolds also correct limb sizes for fat. The triceps skinfold gives a corrected upper-arm muscle
size by the arm muscle circumference of Gurney and Jelliffe (1973), the step Heymsfield et al. (1982) build
on. The thigh skinfold gives a
corrected mid-thigh muscle size by extending the same geometric correction (muscle circumference =
circumference − π × skinfold) to the thigh; that paper covers the arm only, so the thigh form is an
extension and the page labels it as one. Areas without a skinfold site are compared on raw size, and
the page says so.

### 3. Four checks

Each check produces **findings**: one area, how far it is from its reference, and the numbers
behind it.

| # | Check | Flags | Needs |
|---|---|---|---|
| 1 | Left/right difference | A limb whose sides differ by more than the threshold (default 3%) on the newest date with both sides | Both sides of one limb kind on one date |
| 2 | Proportion to frame | An area below a set share (default 90%) of the frame-scaled reference size computed from height, wrist and ankle (Casey Butt's maximum-muscular-potential formulas) | Height, wrist, ankle and the area's circumference |
| 3 | Ratio between areas | A ratio outside its reference band: shoulders to waist, chest to waist, upper arm to calf, mid-thigh to calf | Both measurements on one date |
| 4 | Change over time | An area that has grown less than the threshold (default 1%) over the window (default 3 months) while body weight held or rose, using fat-corrected sizes where a skinfold exists | Readings at the start and end of the window, each with a weigh-in no more than 14 days before it ([#2355](https://github.com/merickvaughn/lifting-logbook/issues/2355)) |

Every threshold, window and reference has a cited default, shown on the page beside the finding,
and a **Physique** settings section lets the lifter change each one or turn a check off. The
references are conventions about proportion, not health norms, and the page says so.

### 4. Findings to focus areas

Each finding maps to a focus area. Focus blocks gain three areas, so every measured area has one:

| # | Measurement | Focus area |
|---|---|---|
| 1 | Shoulders | Shoulders |
| 2 | Back width | Back |
| 3 | Chest | Chest |
| 4 | Upper arm, flexed upper arm | Biceps and Triceps, both offered |
| 5 | Forearm | **Forearms** (new; muscle group Forearms) |
| 6 | Mid-thigh, thigh | **Quads** and **Hamstrings** (new; muscle groups Quads and Hamstrings), both offered |
| 7 | Calf | Calves |
| 8 | Hips | Glutes |
| 9 | Natural waist | None: a waist finding is shown for information and offers no focus block |

The three new areas need catalog accessories, at least two each with the area's muscle group as a
primary muscle, following the catalog-first rule in `CLAUDE.md`.

### 5. Suggesting a focus block

Each finding with a focus area has **Start a focus block**. It opens the existing focus setup page
with a new block pre-filled: the area, the default pool for that area, and a start date the lifter
picks from two choices:

- **Today**: a custom-aligned block starting today.
- **Next macrocycle**: a custom-aligned block starting the day after the current macrocycle's last
  scheduled workout. With no scheduled workouts, the lifter picks the date.

Focus blocks stay on their own calendar timeline, as their proposal decided; "next macrocycle" is
only how the start date is chosen. Nothing is saved until the lifter presses Save on the setup page.
When the area already has an active or queued focus block, the finding says so and links to it
instead.

### 6. The Physique page

Linked from History → Measurements and from the navigation:

- **Body map.** A front and back figure with each area shaded by its largest finding. Tapping an
  area shows its findings. The figure is not the only way to read it: every area is also in the
  list and table below, the shading has a text label and is not colour alone, and the map is
  keyboard operable.
- **Findings.** Ranked by size, each naming the check, the numbers, the reference and its source,
  and **Start a focus block**.
- **All areas.** A table of every area's newest figures, its frame reference and its ratios, with
  the date each figure came from.
- **What's missing.** Which measurements would turn on each check, linking to the entry form.
- A line under the findings: "These compare your measurements with proportion conventions. They
  aren't a health assessment." A left/right gap above 10% adds: "A large difference between sides
  can have many causes. If it's new or painful, consider checking with a professional."

The page's figures are computed by a pure function in `packages/core`, served by one API endpoint,
and formatted by a view-model in `packages/view-models` that web and mobile share.

### 7. Data and privacy

Measurements, skinfolds, age and the Physique settings are health data. None of their values appear
in logs or spans, and none are sent to a language model. Download My Data includes the new kinds,
skinfolds, age and the Physique settings; account deletion removes them.

### Delivery plan

Six pull requests under one top-level issue, each closing its own sub-issue:

| # | Pull request | Scope | Depends on |
|---|---|---|---|
| 1 | Measurement kinds and skinfolds | The five new kinds, the skinfold group and `mm` unit, the mid-thigh distance setting, the relaxed-only Upper arm hint, entry form and Measurements tab, export | — |
| 2 | Focus areas | Quads, Hamstrings and Forearms areas, their catalog accessories, glossary | — |
| 3 | Core analysis | The four checks, the area mapping, the fat corrections, the Jackson-Pollock seven-site method, each formula tested against a worked example from its source | 1 |
| 4 | API and view-model | Physique settings and age, the physique endpoint, the shared view-model, OpenAPI | 2, 3 |
| 5 | Web Physique page | Body map, findings, table, missing-data list, settings section, the focus setup pre-fill | 4 |
| 6 | Mobile Physique page | The same page in `apps/mobile` from the shared view-model | 4 |

## Acceptance Criteria

- [ ] The catalog has the flexed upper arm, back width, mid-thigh, wrist and ankle kinds and the seven skinfold sites, with skinfolds in `mm`, and the Upper arm hint no longer mentions flexing (`npm test -w @lifting-logbook/core`).
- [ ] A lifter records each new kind and each skinfold site on History → Measurements, sees them in its chart, and finds them in Download My Data (`npm test -w @lifting-logbook/api`, `npm run test:e2e -w @lifting-logbook/web`).
- [ ] The Jackson-Pollock seven-site method matches a worked example computed by hand from the published equations for each formula setting, each test citing its source (`npm test -w @lifting-logbook/core`).
- [ ] Each of the four checks has unit tests with one input that flags and one that does not, and the frame-reference formulas match a worked example from their source (`npm test -w @lifting-logbook/core`).
- [ ] Changing a threshold or turning a check off in Physique settings changes the findings the endpoint returns (`npm test -w @lifting-logbook/api`).
- [ ] With too few measurements for a check, the endpoint returns no finding for it and the page's What's missing list names the measurements needed (`npm test -w @lifting-logbook/api`, `npm test -w @lifting-logbook/web`).
- [ ] Quads, Hamstrings and Forearms are focus areas, each with at least two catalog accessories whose primary muscle is in the area (`npm test -w @lifting-logbook/core`, the existing `liftCatalog.test.ts` per-area check).
- [ ] Start a focus block opens focus setup pre-filled with the area, its default pool and the chosen start date (today, or the day after the current macrocycle's last scheduled workout), and no focus block exists until the lifter saves (`npm run test:e2e -w @lifting-logbook/web`).
- [ ] A finding for an area with an active or queued focus block links to that block instead of offering a new one (`npm test -w @lifting-logbook/web`).
- [ ] The body map is keyboard operable, every area has a text label, and each area's findings are also in the list and table (`npm run test:e2e -w @lifting-logbook/web` with an axe check).
- [ ] The mobile Physique page shows the same findings as web for the same data, from the shared view-model (`npm test -w @lifting-logbook/view-models`, `npm test -w @lifting-logbook/mobile`).
- [ ] A second user cannot read the first user's physique findings, skinfolds, age or settings, under the restricted database identity (`npm test -w @lifting-logbook/api`, DB e2e).
- [ ] Captured log output and span attributes for the physique and measurement requests contain no measurement values, age or settings (`npm test -w @lifting-logbook/api`).
- [ ] The page shows the not-a-health-assessment line, and a left/right gap above 10% adds the check-with-a-professional line (`npm test -w @lifting-logbook/web`).

## Out of Scope

- Medical, injury or health claims of any kind; the explorer compares proportions, nothing more.
- Progress photos and any image analysis.
- Sending measurements to a language model.
- Creating, queuing or changing a focus block without the lifter saving it.
- Tying focus blocks to macrocycles; they stay on their own calendar timeline.
- Skinfold sites beyond the Jackson-Pollock seven (biceps, calf), and other skinfold equations.
- Judging whether a focus block worked; a later proposal could compare an area before and after its block.

## Open Questions

1. **Frame-reference formulas.** Casey Butt's formulas are published on his own site rather than in
   a journal. The core PR must check each coefficient against the source and record it; if a
   coefficient can't be confirmed, that area's frame check ships off by default.
   **Resolved ([#2350](https://github.com/merickvaughn/lifting-logbook/issues/2350)):** all six were
   checked against an archived copy of his page, and forearm, thigh and calf were corrected to it.
   Every area stays off by default: the formulas predict champion drug-free bodybuilders, so the
   default 90% share would flag nearly everyone.
2. **Ratio reference bands.** Shoulder-to-waist and the other ratios have widely repeated ideals
   (such as 1.618) with no primary source. The core PR either finds a citable source for each band
   or ships it as a lifter-set value with no default.
3. **Sex-specific references.** The frame formulas were written for men. Should the frame check be
   off by default with the female formula setting, or use different references?

## References

- [Proposal: Focus Work — Accessory Focus Blocks](2026-10-24-focus-work-accessory-blocks.md) ([#1053](https://github.com/merickvaughn/lifting-logbook/issues/1053)): focus areas, the calendar timeline and custom start dates.
- [Proposal: Body Measurement Tracking](2026-12-08-body-measurement-tracking.md) ([#1853](https://github.com/merickvaughn/lifting-logbook/issues/1853)): the catalog and its left/right limbs; its Out of Scope excluded computed figures, which this proposal adds.
- [Proposal: Body-Fat Percentage Projection by Method](2026-12-10-body-fat-projection-by-method.md) ([#2069](https://github.com/merickvaughn/lifting-logbook/issues/2069)): calculated methods and the body-fat formula setting.
- [PRD](../PRD.md): job J3 and the non-goal "Automated programming generation".
- Jackson AS, Pollock ML. 1978. Generalized equations for predicting body density of men. *British Journal of Nutrition* 40(3):497–504. https://doi.org/10.1079/BJN19780152
- Jackson AS, Pollock ML, Ward A. 1980. Generalized equations for predicting body density of women. *Medicine and Science in Sports and Exercise* 12(3):175–181. https://pubmed.ncbi.nlm.nih.gov/7402053/
- Siri WE. 1961. Body composition from fluid spaces and density: analysis of methods. In *Techniques for Measuring Body Composition*, National Academy of Sciences, 223–244.
- Gurney JM, Jelliffe DB. 1973. Arm anthropometry in nutritional assessment: nomogram for rapid calculation of muscle circumference and cross-sectional muscle and fat areas. *American Journal of Clinical Nutrition* 26(9):912–915. https://doi.org/10.1093/ajcn/26.9.912
- Heymsfield SB, McManus C, Smith J, Stevens V, Nixon DW. 1982. Anthropometric measurement of muscle mass: revised equations for calculating bone-free arm muscle area. *American Journal of Clinical Nutrition* 36(4):680–690. https://doi.org/10.1093/ajcn/36.4.680
- Butt C. *Your Maximum Muscular Bodyweight and Measurements*. http://www.weightrainer.net/potential.html (author's own site), read from the copy archived on 2015-08-11: https://web.archive.org/web/20150811031821/http://www.weightrainer.net/potential.html (see Open Question 1).
- ISO 8559-1:2017, Size designation of clothes — Part 1: Anthropometric definitions for body measurement. https://www.iso.org/standard/61686.html
