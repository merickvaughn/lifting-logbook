const base = require('../../jest.config.base.js');

// #807: apps/web suites load jsdom + React + the full @lifting-logbook/core barrel,
// so each Jest worker's footprint is much larger than packages/core's. Under a full
// `npm test -w @lifting-logbook/web` parallel run on Windows, several such workers
// accumulate heap and one can OOM at load — most visibly the CSV-heavy onboarding
// suites (StepImport/StepLifts). jest.config.base.js gates its worker-memory
// mitigation to Node >= 24 (transpile-only ts-jest, #651, stopped packages/core from
// OOMing on Node 20/22), but web is heavy enough to OOM on Node 20 too. Re-apply the
// same #419 pair here for EVERY win32 Node: cap parallelism at 50% of CPUs and recycle
// any worker whose RSS passes 512 MB before it picks up the next file. Base's win32
// `testTimeout` is preserved (spread first); Linux CI is unaffected (not win32).
const webWin32Memory =
  process.platform === 'win32'
    ? { workerIdleMemoryLimit: '512MB', maxWorkers: '50%' }
    : {};

/** @type {import('ts-jest').JestConfigWithTsJest} */
module.exports = {
  ...base,
  testEnvironment: 'jsdom',
  // Restore every jest.spyOn before each test, so a spy a failed test never restored (a
  // console.error silenced for one test, say) can't leak into the next one (#926).
  restoreMocks: true,
  setupFilesAfterEnv: [...(base.setupFilesAfterEnv ?? []), '<rootDir>/jest.setup.ts'],
  testMatch: ['**/*.test.ts', '**/*.test.tsx'],
  transform: {
    // ts-jest runs transpile-only here: tsconfig.spec.json sets isolatedModules, so
    // each test file is transpiled without type-checking (fast — see issue #651).
    // This also sidesteps the #421 @testing-library/jest-dom matcher-augmentation
    // type error (previously softened with diagnostics.warnOnly): transpile-only emits
    // no type diagnostics from the test run at all. Tests still run and pass at runtime
    // (jest.setup.ts loads jest-dom).
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '\\.module\\.css$': 'identity-obj-proxy',
    '^@src/core$': '<rootDir>/../../packages/core/src/index.ts',
    '^@src/core/(.*)$': '<rootDir>/../../packages/core/src/$1',
    '^@lifting-logbook/api-client$': '<rootDir>/../../packages/api-client/src/index.ts',
    '^@lifting-logbook/core$': '<rootDir>/../../packages/core/src/index.ts',
    '^@lifting-logbook/core/csv$': '<rootDir>/../../packages/core/src/csv.ts',
    '^@lifting-logbook/types$': '<rootDir>/../../packages/types/src/index.ts',
    '^@lifting-logbook/types/values$': '<rootDir>/../../packages/types/src/values.ts',
    '^@lifting-logbook/types/response-schemas$': '<rootDir>/../../packages/types/src/response-schemas.ts',
    '^@lifting-logbook/view-models$': '<rootDir>/../../packages/view-models/src/index.ts',
    '^@lifting-logbook/view-models/import$': '<rootDir>/../../packages/view-models/src/import.ts',
    '^@lifting-logbook/view-models/manageLifts$': '<rootDir>/../../packages/view-models/src/manageLifts.ts',
    '^@lifting-logbook/view-models/measurements$': '<rootDir>/../../packages/view-models/src/measurements.ts',
    '^@lifting-logbook/view-models/physique$': '<rootDir>/../../packages/view-models/src/physique.ts',
    '^@lifting-logbook/view-models/nonCycle$': '<rootDir>/../../packages/view-models/src/nonCycle.ts',
    '^@lifting-logbook/view-models/trainingMaxes$': '<rootDir>/../../packages/view-models/src/trainingMaxes.ts',
    '^@lifting-logbook/view-models/strengthGoals$': '<rootDir>/../../packages/view-models/src/strengthGoals.ts',
    '^@lifting-logbook/view-models/importUndo$': '<rootDir>/../../packages/view-models/src/importUndo.ts',
    '^@lifting-logbook/view-models/importWizard$': '<rootDir>/../../packages/view-models/src/importWizard.ts',
    '^@lifting-logbook/view-models/writeFailure$': '<rootDir>/../../packages/view-models/src/writeFailure.ts',
    '^@lifting-logbook/view-models/dashboard$': '<rootDir>/../../packages/view-models/src/dashboard.ts',
    '^@lifting-logbook/view-models/history$': '<rootDir>/../../packages/view-models/src/history.ts',
    '^@lifting-logbook/view-models/phases$': '<rootDir>/../../packages/view-models/src/phases.ts',
    '^@lifting-logbook/view-models/focus$': '<rootDir>/../../packages/view-models/src/focus.ts',
    '^@lifting-logbook/view-models/calendar$': '<rootDir>/../../packages/view-models/src/calendar.ts',
    '^@lifting-logbook/view-models/userPrograms$': '<rootDir>/../../packages/view-models/src/userPrograms.ts',
    '^@lifting-logbook/view-models/programBrowse$': '<rootDir>/../../packages/view-models/src/programBrowse.ts',
    '^@lifting-logbook/view-models/volume$': '<rootDir>/../../packages/view-models/src/volume.ts',
    '^@lifting-logbook/view-models/programEditor$': '<rootDir>/../../packages/view-models/src/programEditor.ts',
    '^@lifting-logbook/view-models/onboarding$': '<rootDir>/../../packages/view-models/src/onboarding.ts',
    '^@lifting-logbook/view-models/groupsEditor$': '<rootDir>/../../packages/view-models/src/groupsEditor.ts',
    '^@lifting-logbook/view-models/focusWorkout$': '<rootDir>/../../packages/view-models/src/focusWorkout.ts',
    '^@lifting-logbook/view-models/timer$': '<rootDir>/../../packages/view-models/src/timer.ts',
    // Test fixtures shared with view-models' own tests; not a package export (#3149).
    '^@lifting-logbook/view-models/test-support/(.*)$': '<rootDir>/../../packages/view-models/src/$1.test-support.ts',
    '^@lifting-logbook/view-models/settingsSections$': '<rootDir>/../../packages/view-models/src/settingsSections.ts',
    '^@lifting-logbook/view-models/unitSettings$': '<rootDir>/../../packages/view-models/src/unitSettings.ts',
    '^@lifting-logbook/view-models/scheduleSettings$': '<rootDir>/../../packages/view-models/src/scheduleSettings.ts',
    '^@lifting-logbook/view-models/dataExport$': '<rootDir>/../../packages/view-models/src/dataExport.ts',
    '^@lifting-logbook/view-models/supplements$': '<rootDir>/../../packages/view-models/src/supplements.ts',
    '^@lifting-logbook/view-models/physiqueSettings$': '<rootDir>/../../packages/view-models/src/physiqueSettings.ts',
    '^@lifting-logbook/view-models/weighInNotes$': '<rootDir>/../../packages/view-models/src/weighInNotes.ts',
    '^@/(.*)$': '<rootDir>/$1',
    // `server-only` throws under Jest; stubbed so server-side lib modules
    // (lib/loadWorkoutPlan.ts, lib/preferences.ts) can be tested directly.
    '^server-only$': '<rootDir>/__mocks__/server-only.js',
  },
  // win32-only worker-memory mitigation (#807); spread last so it applies on every
  // win32 Node without disturbing base's win32 testTimeout. No-op off win32.
  ...webWin32Memory,
};
