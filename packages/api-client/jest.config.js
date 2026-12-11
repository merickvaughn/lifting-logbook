const base = require('../../jest.config.base.js');
module.exports = {
  ...base,
  // tsconfig.json declares only the platform globals the client may use (#1619); the tests need
  // Node's, Jest's and the DOM's.
  transform: {
    '^.+\\.tsx?$': ['ts-jest', { tsconfig: '<rootDir>/tsconfig.spec.json' }],
  },
  moduleNameMapper: {
    '^@lifting-logbook/types$': '<rootDir>/../types/src/index.ts',
    '^@lifting-logbook/types/values$': '<rootDir>/../types/src/values.ts',
    '^@lifting-logbook/types/response-schemas$': '<rootDir>/../types/src/response-schemas.ts',
  },
};
