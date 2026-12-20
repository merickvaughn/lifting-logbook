# Proposal: Strength Qualities — Tag Lifts, Focus on a Quality, and Suggest a Focus Block from a Training Phase

**Status:** `shipped`
**Date:** 2026-12-13
**Issue:** [#2306](https://github.com/merickvaughn/lifting-logbook/issues/2306)

---

## Problem

The owner wants to train specific strength qualities, such as power, grip or rotational strength,
either as primary programming or as a [focus block](2026-10-24-focus-work-accessory-blocks.md).
The app can't express this. A focus block targets one of eight muscle areas, so a month of power
work has to be filed under "Glutes" or "Back", and its default pool offers that area's accessories,
not power lifts. A [training phase](2026-12-03-diet-and-training-phases.md) can say "Power" or
"Strength", but it is only a label: nothing connects it to which lifts are trained. The catalog
gained 20 lifts for these qualities in
[#2298](https://github.com/merickvaughn/lifting-logbook/issues/2298), but nothing in the app knows
which quality each lift trains, so the lifter has to remember it. This serves J2 (know what to do
next session) and J3 (track whether a block moved what it targeted).

## Proposed Solution

### 1. Strength qualities

A new `StrengthQuality` value set in `packages/types`, with plain definitions mirrored in
`docs/glossary.md` and the in-app glossary:

| # | Quality | Plain definition | Source |
|---|---|---|---|
| 1 | Maximal strength | The most force you can produce, shown as a 1–5 rep max | Suchomel, Nimphius & Stone 2016, https://doi.org/10.1007/s40279-016-0486-0 |
| 2 | Power | Force × speed: heavy loads moved fast, or light loads and bodyweight moved very fast | Cormie, McGuigan & Newton 2011, https://doi.org/10.2165/11537690-000000000-00000 |
| 3 | Isometric strength | Force against a load that doesn't move | Oranchuk et al. 2019, https://doi.org/10.1111/sms.13375 |
| 4 | Eccentric strength | Force while the muscle lengthens under load (the lowering) | Douglas et al. 2017, https://doi.org/10.1007/s40279-016-0628-4 |
| 5 | Strength endurance | Repeating submaximal efforts: high reps or long sets | Campos et al. 2002, https://doi.org/10.1007/s00421-002-0681-6 |
| 6 | Grip | Hand and forearm strength in holding and hanging | Leong et al. 2015, https://doi.org/10.1016/S0140-6736(14)62000-6 |
| 7 | Unilateral and stability | Single-limb strength, and resisting unwanted movement | Speirs et al. 2016, https://doi.org/10.1519/JSC.0000000000001096 |
| 8 | Rotational | Producing rotation fast, and resisting it | Szymanski et al. 2007, https://doi.org/10.1519/R-18415.1 |

The research behind the list, with each lift's reason and source, is in the engineering journal at
`sessions/lifting-logbook/reports/2026-12-13-strength-type-lifts.md`.

### 2. Every catalog lift carries its qualities

`CatalogLift` gains `qualities: readonly StrengthQuality[]`, set on every built-in lift (for
example Power Clean: Power, Maximal strength; Dead Hang: Grip, Isometric strength; Pallof Press:
Rotational, Isometric strength). A lift may carry none (Cable Curl). A catalog test requires the
field on every entry, so a lift added later can't skip it. Weekly set counts, overlap checks and
import are unchanged: qualities are a tag, not a muscle.

### 3. A focus block can target a quality instead of an area

A focus block targets **one** thing: a muscle area, as today, or a strength quality. The setup
page's area picker lists the muscle areas (eight today; the physique explorer, #2218, proposes
three more) and then the eight qualities, under two headings. For a
quality block:

- The default pool is the first three catalog lifts tagged with that quality, in catalog order,
  of either role (most power and maximal-strength lifts are role-`compound`).
- The block's default progression follows its lifts: `manual` when a default lift is on `manual`
  (isometric, grip and most power lifts), otherwise `double` as today.
- Overlap with the day's program still comes from each lift's muscles, so a Power block on a
  squat day still flags the squat overlap.
- Auto-roll, end behaviour, the daily focus guide and focus summaries work unchanged.

Storage: `focus_block.area` stays one column; its CHECK constraint and DTO accept the eight
quality values as well. The column is renamed in code only if review finds `area` misleading;
the API field keeps its name for compatibility. Export and restore carry the value as written.

### 4. A training phase suggests a matching focus block

Each training phase maps to a quality: Strength and Peaking → Maximal strength, Power → Power.
Hypertrophy and Maintenance map to none, and get no suggestion. (If the conditioning phase from
[#2083](https://github.com/merickvaughn/lifting-logbook/issues/2083) is a training phase by then,
it maps to Strength endurance.) The suggestion appears in two places, and the lifter confirms
every block:

- **The phase form.** Saving a Strength, Peaking or Power phase offers "Also start a Power focus
  block from this phase's start?". A focus block runs one month or one quarter from a start date
  rather than between two dates, so the offer prefills the phase's start date with `custom`
  alignment, and a quarter when the phase lasts at least ten weeks or has no end date, otherwise a
  month. Auto-roll can carry the block on if the phase runs longer. Declining saves only the phase.
- **The Focus page.** While a mapped phase covers today, or starts within the look-ahead (14 days
  unless the lifter sets another, 0 to 60, in Settings → Phases), and no focus
  block for its quality overlaps it, the Focus page shows a card offering the same block. The card
  can be dismissed for that phase; the dismissal is stored with the phase stretch so it doesn't
  return.

This stays inside the PRD non-goal "Automated programming generation": the app suggests a block
the lifter chose the phase for, prefills it, and never creates it without a confirmation, as the
[physique explorer](2026-12-13-physique-explorer.md) does for measurements.

### Sequence

1. Types, glossary entry and catalog tags (core only).
2. Quality focus blocks: migration for the CHECK constraint, DTO, default pool and progression,
   setup page, mobile parity where focus setup exists.
3. Phase suggestions: the phase-form offer, the Focus page card and the stored dismissal.

## Acceptance Criteria

- [ ] `StrengthQuality` lists the eight qualities. Check: a `packages/types` test asserts the list.
- [ ] Every catalog lift has a `qualities` array, and the tags match the research report. Check: a `liftCatalog.test.ts` case fails when an entry lacks the field, and spot checks assert Power Clean, Dead Hang and Pallof Press.
- [ ] A focus block can be created for a quality, and its default pool is the first three lifts tagged with it. Check: `pool.test.ts` asserts the Power, Grip and Rotational pools; an API e2e test creates a Grip block and reads it back.
- [ ] The database accepts a quality as a focus block's target and still rejects an unknown value. Check: a DB e2e test inserts a Power block and fails to insert `Speed`.
- [ ] A quality block whose default lifts include a `manual` lift defaults to the `manual` progression. Check: a core test on the Grip block's defaults.
- [ ] Overlap detection for a quality block still uses muscles. Check: a `plan.test.ts` case where a Power block's Jump Squat flags overlap on a Back Squat day.
- [ ] Saving a Power training phase offers a Power focus block starting on the phase's start date, a quarter for a phase of ten weeks or more (or open-ended) and a month otherwise, and declining saves only the phase. Check: a web component test for the phase form.
- [ ] The Focus page shows the suggestion card while a mapped phase covers today or starts within the lifter's look-ahead (14 days by default) and no block for its quality overlaps it, and not after it is dismissed. Check: view-model tests for each condition and a Playwright test for show, confirm and dismiss.
- [ ] Hypertrophy and Maintenance phases produce no suggestion. Check: view-model test.
- [ ] `docs/glossary.md` and the in-app glossary define **Strength quality**. Check: both files contain the entry.
- [ ] Export and restore carry a quality block. Check: the existing focus export/restore test gains a Power block.

## Out of Scope

- Tagging **custom** lifts with qualities. A custom lift can still be put in a quality block's pool by hand. Follow-up if wanted.
- A `rotation` or `jump` movement tag. The catalog marks rotational lifts with hip rotation and no pattern today (#2298); a new tag changes the movement-profile type and its tests, and is its own decision.
- Generating whole programs from a quality, and any change to how a program's main lifts are chosen.
- Equipment filtering of quality pools. A separate session is working on an available-equipment setting; once it exists, quality pools should respect it.
- Combining a quality with an area in one block ("Power for Glutes"). The owner chose one target per block.

## Open Questions

1. Should a quality block's pool exclude lifts already planned that day as program lifts (a Power block offering Power Clean on a day the program already has it)? Today's area blocks rely on overlap detection rather than exclusion.
2. Should the 14-day look-ahead for the Focus page card be a setting, or fixed? Decided: a setting, 0 to 60 days, 14 by default (Settings → Phases, `user_settings.phaseSuggestionDays`).

## References

- [Focus work proposal](2026-10-24-focus-work-accessory-blocks.md), [ADR-039](../adr/ADR-039-focus-block-persistence.md) (focus block persistence)
- [Diet and training phases proposal](2026-12-03-diet-and-training-phases.md)
- [ADR-036](../adr/ADR-036-muscle-group-defaults-and-fractional-set-counts.md) (catalog muscle defaults)
- The primary sources in the quality table above
