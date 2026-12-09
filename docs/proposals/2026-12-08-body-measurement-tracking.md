# Proposal: Body Measurement Tracking

**Status:** `accepted`
**Date:** 2026-12-08
**Issue:** [#1853](https://github.com/merickvaughn/lifting-logbook/issues/1853)

---

## Problem

A lifter can record body weight, but the logbook has nowhere to keep the other numbers that show how training changes the body. Those numbers are arm, thigh and waist size, the measurements used to buy clothes, height and body-fat percentage. The consistent intermediate lifter in [PRD](../PRD.md) already tracks training maxes and progress. Without measurements, they can't tell whether a block of hypertrophy work added size where they meant it to, or whether a cut is losing waist rather than muscle. The [Body-Weight History proposal](./2026-12-03-body-weight-history.md) ([#1605](https://github.com/merickvaughn/lifting-logbook/issues/1605)) left "Other body measures (body fat, waist, photos)" out of scope. This proposal is that follow-on.

Body measurements are not nutrition tracking, so the PRD's non-goal "Nutrition tracking — caloric or macro logging is a separate product category" is unchanged. Wearable and sensor integration stays a non-goal too: every value is entered by hand.

## Proposed Solution

The lifter records dated body measurements on the History page and sees each one's latest value and how it has changed over time.

**What can be measured.** The owner chose all four groups (2026-12-08): training circumferences, clothing sizing, static dimensions and body-fat percentage. A new catalog in `packages/core/src/measurements/catalog.ts` defines each kind with an id, a label, a group, a value type (weight, length or percent), whether it is a limb, whether it has a flat span, a short how-to-measure hint, and lower and upper bounds for validation. The hints follow the definitions in ISO 8559-1:2017.

| # | Group | Kinds |
|---|---|---|
| 1 | Weight | weight |
| 2 | Static | height, arm span |
| 3 | Circumference | neck (collar), shoulders, chest, natural waist (at the navel), hips / seat, upper arm (limb), forearm (limb), thigh (limb), calf (limb) |
| 4 | Clothing | pant waist (where trousers sit), inseam, outseam, sleeve (centre of the back of the neck to the wrist), shoulder width |
| 5 | Composition | body-fat percentage (entered by the lifter, not calculated) |

Where training and clothing measure the same place, the catalog keeps one value. Neck and collar are one measurement. Training hips and clothing seat are one "Hips / seat". Chest serves both.

**Around and flat.** The owner chose to measure chest and waist around the body (2026-12-08). Some
clothing size guides give a *flat* span instead: the width across the front, as a garment is
measured laid flat, roughly half the circumference. The catalog marks four kinds as having a flat
span: chest, natural waist, pant waist and hips / seat. For those, the owner chose (2026-12-08):

- **One stored value, always the circumference.** Flat readings are never stored separately, so
  history can't hold two values for one measurement that disagree.
- **Entry in either form.** Each of the four fields has an Around / Flat toggle, Around by default.
  A value entered as Flat is doubled when saved, and the form shows the circumference it will save
  ("Flat 52 cm → saves 104 cm around") before the lifter submits. Bounds are checked on the
  circumference.
- **Viewing in either form.** The latest-values table has a "Show flat widths" toggle that shows
  those four as half their circumference, marked "flat", for comparing with a size chart that uses
  flat measurements. The chart and every other kind are unaffected.

**Hints as tooltips.** Every field and every latest-values row has an info button that opens its
how-to-measure hint, so it works by tap as well as hover and is announced to screen readers
(WAI-ARIA tooltip pattern). The hints say where the tape goes and how it's held: snug, level, not
compressing. For the four flat-span kinds, the hint also says what a flat measurement means, that
a garment's flat measurement includes ease and so runs larger than half the body's circumference,
and that a size chart's "chest" without the word flat or ½ usually means around. Shoulder width
and the other clothing lengths are point-to-point lengths, and their hints name both end points.

**Sides.** The owner chose one value per limb by default (2026-12-08). Each limb has "add other side", which records left and right separately. A value's side is `none`, `left` or `right`. On one date a
limb has either one `none` value or `left` and `right` values, never both: recording a side
replaces that date's `none` value, recording `none` replaces its sides, and a request that carries
both for one limb is rejected.

**Where it lives.** The owner chose a History → **Measurements** tab that renames and replaces the Body weight tab (2026-12-08). It keeps the weight chart, list and the Chin-up note scan from [`BodyWeightTab.tsx`](../../apps/web/app/(authed)/history/BodyWeightTab.tsx) and [`WeighInNoteScan.tsx`](../../apps/web/app/(authed)/history/WeighInNoteScan.tsx). It adds:

- a dated "Record measurements" form, with fields grouped by catalog group, every field optional, a short how-to-measure hint on each, and "add other side" on limbs;
- a latest-values table that shows the date of each value;
- a chart with a measurement picker that draws one line per side.

**Storage.** The owner chose one table for every measurement, weight included, with one row per value (2026-12-08). A new Prisma model `BodyMeasurement` maps to table `body_measurement`: id, userId, date (`@db.Date`), kind, side, value (Float), unit (lb, kg, in, cm or %) and createdAt. It has `@@unique([userId, date, kind, side])` and an index on `[userId, kind, date]`. `side` is non-null with default `'none'`, because PostgreSQL treats nulls as distinct in a unique index, so a nullable side would let two "no side" values exist for the same date and kind. Every existing `body_weight` row moves into the new table as kind `weight`, side `none`, keeping its unit.

**Length unit.** The owner chose a new in/cm setting that defaults from the weight unit, lb to in and kg to cm (2026-12-08). User settings get a nullable `lengthUnit`; with neither unit set, it reads `in`, matching lb as the app's default weight unit. Each value stores the unit it was entered in, and the display converts. Changing the setting never rewrites stored values.

**Weight keeps its contract.** [`IBodyWeightRepository`](../../apps/api/src/ports/IBodyWeightRepository.ts), the `/body-weight` endpoints in [`body-weight.controller.ts`](../../apps/api/src/body-weight/body-weight.controller.ts) and every caller stay as they are. Those callers are the workout pages, the session-start weigh-in prompt, body-weight-multiple strength goals, the note scan, snapshots and Download My Data. Only the Prisma adapter, [`body-weight.repository.ts`](../../apps/api/src/adapters/prisma/body-weight.repository.ts), changes, to read and write kind `weight` rows. This keeps the move away from features that shipped last week.

**Measurements API.** A new port `IBodyMeasurementRepository` with Prisma and in-memory adapters, and a controller:

| # | Endpoint | Behaviour |
|---|---|---|
| 1 | `GET /measurements?from=&to=&kind=` | The lifter's values in date order, optionally filtered by date range and kind |
| 2 | `PUT /measurements/:date` | Records several of a date's values in one request. Each value sent records or replaces the one stored for its date, kind and side; the date's other values are left alone, so a value is only removed through `DELETE` |
| 3 | `DELETE /measurements/:date/:kind?side=` | Removes one value |

A value is rejected with 400 when it is outside its kind's bounds, when its unit doesn't fit its kind's value type (lb or kg for weight, in or cm for lengths, % for body fat), or when it breaks the one-form-per-limb rule above. The settings endpoint gains `lengthUnit`. The api-client gets matching methods, and `apps/api/openapi/v1.json` is regenerated.

**Privacy.** Body measurements are personal health data. The API logs counts and kinds, never values. They are exported in Download My Data only, through [`user-data-export.repository.ts`](../../apps/api/src/adapters/prisma/user-data-export.repository.ts). The bundle's existing `bodyWeights` key stays exactly as it is, and a new `bodyMeasurements` key, without userId, holds every kind except weight, so no weigh-in appears twice.

**Copy, then drop later.** The first migration copies `body_weight` into `body_measurement` and leaves `body_weight` in place, so the move can be undone. A later PR drops `body_weight` once production reads correctly from the new table.

**Delivery.** Four PRs, each closing a sub-issue of this proposal's issue:

1. Storage and catalog: the catalog, the `BodyMeasurement` model, the copy migration and the re-pointed weight adapter. The existing body-weight, programs, snapshots and data-export DB e2e specs pass with their API and export assertions unchanged.
2. Measurements API: the port, both adapters, the controller, `lengthUnit` on settings, the api-client methods, the export and the regenerated OpenAPI file.
3. Web Measurements tab and the length-unit setting.
4. Drop `body_weight`.

Docs change in the same PRs: [`docs/domain-model.md`](../domain-model.md) says measurements belong to the lifter and are keyed by date, beside the program ladder, and [`docs/user-guide.md`](../user-guide.md) describes the Measurements tab.

## Acceptance Criteria

- [ ] A core catalog test asserts every kind in `packages/core/src/measurements/catalog.ts` has a group, a value type, a hint and bounds, and that exactly upper arm, forearm, thigh and calf are limbs, and that exactly chest, natural waist, pant waist and hips / seat have a flat span.
- [ ] A `packages/view-models` unit test asserts the flat-span helpers: a flat entry of 52 saves 104, a stored 104 shows flat as 52, and a kind without a flat span is rejected by both.
- [ ] `apps/api/prisma/schema.prisma` has a `BodyMeasurement` model with `@@unique([userId, date, kind, side])`, and a migration adding `body_measurement` exists under `apps/api/prisma/migrations/`.
- [ ] A migration DB test seeds two `body_weight` rows, one in lb and one in kg, runs the migration, and finds them in `body_measurement` as kind `weight`, side `none`, with their original units; the test also asserts `body_weight` still exists after this migration.
- [ ] After the adapter move, the existing body-weight e2e spec, `programs.db.e2e.spec.ts`, `snapshots.db.e2e.spec.ts` and `data-export.db.e2e.spec.ts` pass with every `/body-weight` and export assertion unchanged; only their lines that seed, count or list `body_weight` rows directly move to `body_measurement` kind `weight` (amended in PR 1: those lines read the table, not the API).
- [ ] An API DB e2e spec records measurements for a date with `PUT /measurements/:date` and reads them back with `GET /measurements`; a second user's `GET /measurements` returns nothing.
- [ ] The same spec records chest again for that date and finds one chest value with the new number, not two.
- [ ] The same spec records left and right upper arm for one date and gets two values back.
- [ ] The same spec deletes one value with `DELETE /measurements/:date/:kind?side=` and finds only that value gone.
- [ ] The same spec records only chest for a date that already has a weight and an upper arm value, and finds the weight and upper arm unchanged.
- [ ] The same spec records upper arm `none` and then `left` and `right` for one date and finds only the two sides; a request carrying `none` and `left` for one limb gets 400.
- [ ] The same spec sends a chest value of 400, a chest value in `kg`, and a body-fat value in `cm`, gets a 400 response for each, and finds nothing stored.
- [ ] An API DB e2e test records a weigh-in through `PUT /measurements/:date` with kind `weight` and finds it in `GET /body-weight` (one store).
- [ ] A settings test asserts `lengthUnit` reads `in` for a user whose weight unit is lb and `cm` for a kg user when unset, `in` when neither unit is set, and that setting it to the other value is returned on the next read.
- [ ] A data-export test asserts the Download My Data JSON contains `bodyMeasurements` in date order with no entry of kind `weight` and no `userId` field, and `bodyWeights` with the same weigh-ins and shape as before.
- [ ] An API test asserts that recording measurements logs counts and kinds and that no log line contains a recorded value.
- [ ] `npm run openapi:check -w @lifting-logbook/api` passes with the regenerated `apps/api/openapi/v1.json`.
- [ ] A web `HistoryTabs` test asserts a tab reads "Measurements", that no "Body weight" tab remains, and that the weight chart, list and note scan render inside the Measurements tab.
- [ ] A web `MeasurementsTab` test records a session with upper arm split left and right and asserts two values are saved.
- [ ] The same test asserts the latest-values table shows each value's date.
- [ ] The same test picks upper arm in the chart picker and asserts one line per side is drawn.
- [ ] The same test switches the length unit to cm and asserts a stored 15 in value shows as 38.1 cm while the stored value and unit are unchanged.
- [ ] The same test switches chest to Flat, enters 52, sees "saves 104" before submitting, and asserts the saved value is 104; the Around / Flat toggle appears on exactly the four flat-span fields.
- [ ] The same test turns on "Show flat widths" and asserts a stored 104 chest reads 52 marked "flat" while a stored upper arm is unchanged.
- [ ] The same test opens the info button on chest by keyboard and asserts the hint is shown and referenced by the button's `aria-describedby`, and that it mentions both the around and the flat measurement.
- [ ] `npm run test:e2e -w @lifting-logbook/web` passes with the renamed tab.
- [ ] After PR 4, `apps/api/prisma/schema.prisma` has no `BodyWeight` model, and a migration dropping `body_weight` exists under `apps/api/prisma/migrations/`.
- [ ] `docs/domain-model.md` has a section saying measurements belong to the lifter and are keyed by date, beside the program ladder, and `docs/user-guide.md` describes the Measurements tab, the "Record measurements" form, "add other side", the Around / Flat toggle, "Show flat widths" and the length-unit setting.

## Out of Scope

- Progress photos.
- Body-mass index, waist-to-height ratio, lean mass or any other computed figure.
- Goals for measurements.
- Averages or trend lines.
- Smart-scale or health-app sync.
- Measurements in the CSV export or the Google Sheet mirror (this matches weight today).
- Shoe and garment sizes as labels (S/M/L, 10.5) rather than measurements.
- Reminders to measure.
- Garment measurements (the clothes rather than the body), and suggesting a size from a brand's chart.

## Open Questions

- Should the measurements chart overlay diet phases from the [Diet and Training Phases proposal](./2026-12-03-diet-and-training-phases.md) ([#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560)) once it ships? Left for that proposal to decide.

## References

- [Body-Weight History proposal](./2026-12-03-body-weight-history.md) ([#1605](https://github.com/merickvaughn/lifting-logbook/issues/1605)), whose Out of Scope this proposal picks up.
- [Diet and Training Phases proposal](./2026-12-03-diet-and-training-phases.md) ([#1560](https://github.com/merickvaughn/lifting-logbook/issues/1560)).
- [PRD](../PRD.md): job J4 and Non-Goals.
- [Domain model](../domain-model.md).
- Prisma schema reference, `@@unique`: https://www.prisma.io/docs/orm/reference/prisma-schema-reference#unique-1
- Prisma schema reference, `@@index`: https://www.prisma.io/docs/orm/reference/prisma-schema-reference#index
- PostgreSQL documentation, unique indexes and null values: https://www.postgresql.org/docs/current/indexes-unique.html
- WAI-ARIA Authoring Practices, tooltip pattern: https://www.w3.org/WAI/ARIA/apg/patterns/tooltip/
- ISO 8559-1:2017, Size designation of clothes — Part 1: Anthropometric definitions for body measurement, the definitions the how-to-measure hints follow: https://www.iso.org/standard/61686.html
