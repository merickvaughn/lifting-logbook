const base = require('../../jest.config.base.js');
module.exports = {
  ...base,
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  // Workspace dependencies resolve to source, as in apps/web, so the tests need no upstream build.
  moduleNameMapper: {
    '^@src/core$': '<rootDir>/../core/src/index.ts',
    '^@src/core/(.*)$': '<rootDir>/../core/src/$1',
    '^@lifting-logbook/core$': '<rootDir>/../core/src/index.ts',
    '^@lifting-logbook/core/csv$': '<rootDir>/../core/src/csv.ts',
    '^@lifting-logbook/types$': '<rootDir>/../types/src/index.ts',
    '^@lifting-logbook/types/values$': '<rootDir>/../types/src/values.ts',
  },
  // Base caps workers on Windows only from Node 24; cap them here on every Node, as for
  // apps/mobile, whose tests run beside these (#3227).
  ...(process.platform === 'win32' ? { maxWorkers: 4 } : {}),
};
