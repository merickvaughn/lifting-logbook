// Platform globals that non-test core source uses beyond ES2020, for tsconfig.typecheck.json only
// (#1640). That check runs with no @types, so a Node global is a type error; anything core may use
// on every platform it runs on (Node, the browser, React Native's Hermes engine) is declared here,
// with only the members core uses.
//
// The build (tsconfig.json) and the test check (tsconfig.spec.json) get these from Node's types,
// which would clash with this file, so they don't include it. It's outside `src` so neither does.
//
// URL: React Native installs its own `URL` as the global, but it is a partial polyfill: getters
// only, and a constructor that doesn't validate. `canonicalProductUrl` assigns `username`,
// `password` and `hash`, which that class doesn't support. Neither caller runs in apps/mobile yet;
// #1649 tracks making them behave the same there.

interface URLSearchParams {
  keys(): IterableIterator<string>;
  delete(name: string): void;
}

interface URL {
  readonly protocol: string;
  readonly hostname: string;
  readonly pathname: string;
  readonly searchParams: URLSearchParams;
  username: string;
  password: string;
  hash: string;
  toString(): string;
}
declare const URL: { prototype: URL; new (url: string): URL };
