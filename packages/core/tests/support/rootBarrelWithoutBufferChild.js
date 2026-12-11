"use strict";
/**
 * Plain-JS child-process worker for rootBarrelWithoutBuffer.test.ts (#1618). A fresh process
 * gives it an empty module registry, so what it reports is exactly what loading the root barrel
 * pulls in, with no module left over from another test in the same Jest worker.
 *
 * It removes the global `Buffer`, as on React Native's Hermes engine, then loads
 * packages/core/src/index.ts and records whether that threw and whether any `csv-parse` file
 * was loaded. It then loads src/csv.ts, the `@lifting-logbook/core/csv` entry, and records the
 * same, so the test can confirm both checks fail when csv-parse is reached.
 * Results go to stdout as one JSON line.
 */
const Module = require("module");
const path = require("path");
// Registers the .ts require hook and loads `typescript` while `Buffer` still exists.
const { CORE_SRC } = require("./registerTsRequire");

// Core's source imports `@lifting-logbook/types`, whose package entry is a built `dist/` that a
// fresh checkout may not have. Resolve it to source, as jest.config.js's moduleNameMapper does.
const TYPES_SRC = {
  "@lifting-logbook/types": path.join(CORE_SRC, "..", "..", "types", "src", "index.ts"),
  "@lifting-logbook/types/values": path.join(CORE_SRC, "..", "..", "types", "src", "values.ts"),
};
// Records every csv-parse file resolved for loading. require.cache can't be used for this: Node
// drops a module from it when the module throws while loading, as csv-parse does without Buffer.
const csvParseResolved = new Set();
const resolveFilename = Module._resolveFilename;
Module._resolveFilename = function resolveAndRecord(request, ...rest) {
  const file = resolveFilename.call(this, TYPES_SRC[request] ?? request, ...rest);
  if (file.split(path.sep).includes("csv-parse")) csvParseResolved.add(file);
  return file;
};

const loadedCsvParse = () => [...csvParseResolved];

const load = (file) => {
  try {
    require(path.join(CORE_SRC, file));
    return { error: null, csvParseFiles: loadedCsvParse() };
  } catch (err) {
    return { error: String(err && err.stack ? err.stack : err), csvParseFiles: loadedCsvParse() };
  }
};

delete globalThis.Buffer;
const bufferRemoved = typeof globalThis.Buffer === "undefined";
const rootBarrel = load("index.ts");
const csvEntry = load("csv.ts");

process.stdout.write(JSON.stringify({ bufferRemoved, rootBarrel, csvEntry }) + "\n");
