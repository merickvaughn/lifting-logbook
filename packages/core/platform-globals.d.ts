// Platform globals that non-test core source uses beyond ES2020, for tsconfig.typecheck.json only
// (#1640). That check runs with no @types, so a Node global is a type error; anything core may use
// on every platform it runs on (Node, the browser, React Native's Hermes engine) is declared here,
// with only the members core uses.
//
// The test check (tsconfig.spec.json) gets these from Node's types, and so does the build
// (tsconfig.json), only because `src/utils/parser/parseCsvText.ts` imports csv-parse, whose
// declarations reference Node's types. Node's declarations would clash with this file, so this
// file sits outside `src` and neither config includes it.
//
// Core uses none at present. `URL` was declared here until #1649: React Native's global `URL` is a
// partial polyfill (getters only, a constructor that doesn't validate), so core parses links
// itself in `src/utils/httpUrl.ts`. Don't declare `URL` again; use `parseHttpUrl`.

export {};
