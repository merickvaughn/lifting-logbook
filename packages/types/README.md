# @lifting-logbook/types

Shared TypeScript types for Lifting Logbook: the domain vocabulary and the REST API's request and
response shapes. The API, the web app, `@lifting-logbook/api-client`, `@lifting-logbook/core` and
the mobile app all depend on it, so a contract change here is checked against every consumer by
`npm run typecheck`.

## Entry points

Three entries, built to `dist/`. The main one, `@lifting-logbook/types`, is
[`src/index.ts`](src/index.ts). It re-exports the types of these files with `export type *`, so its
compiled JavaScript exports nothing and an import from it is always erased (#1664):

| # | File | What it holds |
|---|---|---|
| 1 | [`src/domain.ts`](src/domain.ts) | Domain types and constants, such as `MACROCYCLE_STATUSES` |
| 2 | [`src/api.ts`](src/api.ts) | REST request and response types (`*Request`, `*Response`) |
| 3 | [`src/analytics.ts`](src/analytics.ts) | Analytics types |
| 4 | [`src/focus.ts`](src/focus.ts) | Focus block types |
| 5 | [`src/progression.ts`](src/progression.ts) | Progression types |
| 6 | [`src/supplements.ts`](src/supplements.ts) | Supplement types |
| 7 | [`src/google-sheet.ts`](src/google-sheet.ts) | Google Sheets link and import types |
| 8 | [`src/errors.ts`](src/errors.ts) | The API error contract: `ApiErrorBody` and the `ApiErrorCode` union, grouped by status (ADR-053) |
| 9 | [`src/phases.ts`](src/phases.ts) | Diet and training phase types and constants (`DietPhase`, `TrainingPhase`, `PHASES_BY_SETTING`) and the `/phases` request and response types (#1562) |
| 10 | [`src/equipment.ts`](src/equipment.ts) | Available-equipment types and constants (`EquipmentItem`, `EquipmentSetup`, `EQUIPMENT_ITEMS`, `EQUIPMENT_IMPLIES`) (#2286) |
| 11 | [`src/physique.ts`](src/physique.ts) | Physique explorer types and constants: the Physique settings and age request and response types, the `GET /physique` response, and `PHYSIQUE_FRAME_AREAS`, `PHYSIQUE_RATIO_IDS`, `PHYSIQUE_CHECK_IDS`, `PHYSIQUE_SETTING_KINDS`, `PHYSIQUE_SETTINGS_LIMITS` and `AGE_LIMITS` (#2275) |
| 12 | [`src/strength-qualities.ts`](src/strength-qualities.ts) | The eight strength qualities a lift can train (`STRENGTH_QUALITIES`, `StrengthQuality`) (#2306) |

A response type with a domain counterpart is derived from it rather than written out again:
`LiftRecordResponse` is `Serialized<LiftRecord>` (each `Date` becomes its ISO string) with the
fields the wire adds or reshapes (#987). The domain type lives here, not in `@lifting-logbook/core`,
because core depends on this package; core re-exports each one where it used to declare it
(`models/`, `services/maxes/updateMaxes.ts` for `MaxReductionFlag`, and
`utils/mapper/fuzzyColumnMapper.ts` for `ColumnMapping`). Change a field in one place, and
`packages/core/tests/core/models/wireTypes.test.ts` fails the root `npm run typecheck` if that
changes a response *type*. It pins each one to a snapshot interface, so a deliberate wire change
means updating that snapshot too.

The second entry, `@lifting-logbook/types/values` ([`src/values.ts`](src/values.ts)), is where the
same files' runtime values are imported from: constants, lookup tables and guards such as
`WEEK_TYPES`, `SCHEDULE_LIMITS` and `isValidSchedule`. Each is still defined once, beside the types
derived from it. Importing a value from the main entry is a type error ("cannot be used as a value
because it was exported using 'export type'"), so the compiler points at the import to change. A
new entry needs a `moduleNameMapper` line in each workspace's `jest.config.js` and a `paths` line in
the `tsconfig` files that map the main entry, as `values` and `response-schemas` have.

The third entry, `@lifting-logbook/types/response-schemas`
([`src/response-schemas.ts`](src/response-schemas.ts)), holds the zod schemas that
`@lifting-logbook/api-client` checks responses against, and `findResponseMismatch`
([ADR-056](../../docs/adr/ADR-056-api-response-validation.md)). Each schema is checked against its
response type at compile time, so change both together. It's a separate entry so that importing
a value from `values` doesn't load zod.

## Testing

```bash
npm run typecheck -w @lifting-logbook/types
npm run lint -w @lifting-logbook/types
npm test -w @lifting-logbook/types
```

The package has no Jest tests (`jest --passWithNoTests`). Its one test is compile-time:
[`src/response-schemas.typetest.ts`](src/response-schemas.typetest.ts), which `typecheck` runs,
fails if the schema drift check stops catching a field on one side only (#1794). Its contracts are
otherwise exercised by the consumers' type checks and tests, so run `npm run typecheck` at the
repo root after changing one.

## Import rules

- **One dependency, `zod`, and only in `src/response-schemas.ts`.** Don't import any other
  package, workspace or not, and don't import `zod` from a file the main entry re-exports.
- **No Node built-ins or DOM globals in `src`**, so it runs on React Native's Hermes engine.
  TypeScript enforces both halves: `tsconfig.base.json` sets `"lib": ["ES2020"]`, so a DOM global
  is a type error, and `tsconfig.json` sets `"types": []`, so a Node global or built-in is one too
  ([#1640](https://github.com/merickvaughn/lifting-logbook/issues/1640)).
- Keep it to types and plain constants: logic belongs in `@lifting-logbook/core`. The response
  schemas are the exception, because the API's tests and the client must share them.
