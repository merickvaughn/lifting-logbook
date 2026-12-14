import { LIFT_CATALOG, liftDemoProblems } from "@src/core";
import type { LiftDemo } from "@lifting-logbook/types";

// The offline format check for catalog how-to videos (#2291). Whether each video is still up
// is the weekly link check's job (#2294), so nothing here touches the network.
describe("catalog how-to videos", () => {
  const demos = LIFT_CATALOG.flatMap((lift) => (lift.demo ? [{ id: lift.id, demo: lift.demo }] : []));

  it("has a video on the five main barbell lifts", () => {
    const withDemo = new Set(demos.map((d) => d.id));
    for (const id of ["back-squat", "bench-press", "deadlift", "overhead-press", "barbell-row"]) {
      expect(withDemo).toContain(id);
    }
  });

  it.each(demos.map((d) => [d.id, d.demo] as const))("%s has a well-formed video", (_id, demo) => {
    expect(liftDemoProblems(demo)).toEqual([]);
  });

  it("gives no two lifts the same video", () => {
    const urls = demos.map((d) => d.demo.url);
    expect(new Set(urls).size).toBe(urls.length);
  });
});

describe("liftDemoProblems", () => {
  const good: LiftDemo = {
    url: "https://www.youtube.com/watch?v=abcdefghijk",
    source: "Squat University",
    durationSec: 120,
  };

  it("accepts a well-formed demo on each allowed host", () => {
    expect(liftDemoProblems(good)).toEqual([]);
    expect(liftDemoProblems({ ...good, url: "https://youtube.com/shorts/abcdefghijk" })).toEqual([]);
    expect(liftDemoProblems({ ...good, url: "https://youtu.be/abcdefghijk" })).toEqual([]);
  });

  it("rejects http", () => {
    expect(liftDemoProblems({ ...good, url: "http://www.youtube.com/watch?v=abcdefghijk" })).toEqual([
      '"http://www.youtube.com/watch?v=abcdefghijk" is not https',
    ]);
  });

  it("rejects a host outside the allowlist", () => {
    expect(liftDemoProblems({ ...good, url: "https://vimeo.com/12345" })).toEqual([
      '"vimeo.com" is not one of youtube.com, www.youtube.com, youtu.be',
    ]);
  });

  it("rejects text that is not a URL, and a scheme other than http or https", () => {
    expect(liftDemoProblems({ ...good, url: "squat video" })).toEqual([
      '"squat video" is not an http or https URL',
    ]);
    expect(liftDemoProblems({ ...good, url: "javascript:alert(1)" })).toEqual([
      '"javascript:alert(1)" is not an http or https URL',
    ]);
  });

  it("rejects a video over two minutes, and a missing or broken length", () => {
    expect(liftDemoProblems({ ...good, durationSec: 121 })).toEqual(["durationSec 121 is over 120"]);
    expect(liftDemoProblems({ ...good, durationSec: 120 })).toEqual([]);
    expect(liftDemoProblems({ ...good, durationSec: 0 })).toEqual(["durationSec 0 is not a positive whole number"]);
    expect(liftDemoProblems({ ...good, durationSec: 90.5 })).toEqual([
      "durationSec 90.5 is not a positive whole number",
    ]);
  });

  it("rejects an empty source", () => {
    expect(liftDemoProblems({ ...good, source: "  " })).toEqual(["source is empty"]);
  });
});
