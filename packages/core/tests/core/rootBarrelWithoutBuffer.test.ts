import { spawnSync } from "node:child_process";
import * as path from "node:path";

/**
 * The root barrel of `@lifting-logbook/core` must not load `csv-parse` (#1618). Its CommonJS build
 * calls the global `Buffer`, which React Native's Hermes engine doesn't have, so the mobile app
 * could not use core at all. CSV parsing lives behind `@lifting-logbook/core/csv` instead.
 *
 * csv-parse calls `Buffer.from` as it loads (`dist/cjs/sync.cjs`, its byte-order-mark table), so
 * loading it without `Buffer` throws. The test asserts both that the barrel loads and that no
 * csv-parse file was loaded, the second in case a later csv-parse defers that call. Loading the
 * `/csv` entry in the same child is the known-bad case: it must throw and show csv-parse loaded,
 * which shows both checks can fail.
 *
 * It runs in a child process (tests/support/rootBarrelWithoutBufferChild.js) so the module registry
 * starts empty and the global `Buffer` can be removed without affecting the Jest worker.
 */
type LoadResult = { error: string | null; csvParseFiles: string[] };
type ChildResult = { bufferRemoved: boolean; rootBarrel: LoadResult; csvEntry: LoadResult };

describe("root barrel without a global Buffer (#1618)", () => {
  let result: ChildResult;

  beforeAll(() => {
    const child = spawnSync(
      process.execPath,
      [path.join(__dirname, "..", "support", "rootBarrelWithoutBufferChild.js")],
      { encoding: "utf8" },
    );
    if (child.status !== 0) {
      throw new Error(`child exited ${child.status}: ${child.stderr}`);
    }
    result = JSON.parse(child.stdout.trim().split("\n").pop() ?? "");
  }, 60_000);

  it("removes Buffer before loading core", () => {
    expect(result.bufferRemoved).toBe(true);
  });

  it("loads the root barrel without throwing", () => {
    expect(result.rootBarrel.error).toBeNull();
  });

  it("does not load csv-parse from the root barrel", () => {
    expect(result.rootBarrel.csvParseFiles).toEqual([]);
  });

  it("fails both checks for the /csv entry, which does load csv-parse", () => {
    expect(result.csvEntry.error).toMatch(/Buffer is not defined/);
    expect(result.csvEntry.csvParseFiles.length).toBeGreaterThan(0);
  });
});
