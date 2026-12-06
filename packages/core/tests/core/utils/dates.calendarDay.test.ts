import { calendarDayIn, isIsoDate, parseIsoDate, todayIn, toIsoDate } from "@src/core";

// Zones are passed explicitly; localToday, which reads the host zone, is covered in
// dates.timezone.test.ts.

/** 9:30 pm on 30 October in Los Angeles (PDT, UTC-7): already 31 October in UTC. */
const LA_EVENING = new Date("2026-10-31T04:30:00Z");

describe("toIsoDate", () => {
  it("gives the UTC calendar day of an instant", () => {
    expect(toIsoDate(LA_EVENING)).toBe("2026-10-31");
    expect(toIsoDate(new Date("2026-03-08T00:00:00Z"))).toBe("2026-03-08");
  });

  it("throws on an invalid date, as toISOString does", () => {
    expect(() => toIsoDate(new Date(NaN))).toThrow(RangeError);
  });
});

describe("isIsoDate and parseIsoDate", () => {
  it("accepts a day that exists", () => {
    expect(isIsoDate("2028-02-29")).toBe(true);
    expect(parseIsoDate("2028-02-29").toISOString()).toBe("2028-02-29T00:00:00.000Z");
  });

  it("rejects a year below 100 in parseIsoDate, which the API's date params rely on, but not in isIsoDate", () => {
    expect(() => parseIsoDate("0050-01-15")).toThrow(RangeError);
    expect(isIsoDate("0050-01-15")).toBe(true);
  });

  it.each(["2026-02-30", "2026-13-01", "2026-1-5", "2026-01-05T00:00:00Z", "", "01/05/2026"])(
    "rejects %p",
    (value) => {
      expect(isIsoDate(value)).toBe(false);
      expect(() => parseIsoDate(value)).toThrow(RangeError);
    },
  );
});

describe("calendarDayIn and todayIn", () => {
  it("gives a zone behind UTC its own day late in the evening, not tomorrow", () => {
    expect(calendarDayIn("America/Los_Angeles", LA_EVENING)).toBe("2026-10-30");
    expect(todayIn("America/Los_Angeles", LA_EVENING)).toBe("2026-10-30");
  });

  it("gives a zone ahead of UTC its day once it has started there", () => {
    const lateUtc = new Date("2026-12-31T23:30:00Z");
    expect(calendarDayIn("Pacific/Auckland", lateUtc)).toBe("2027-01-01");
    expect(todayIn("Asia/Tokyo", lateUtc)).toBe("2027-01-01");
  });

  it("falls back to the UTC day for a missing or unknown zone", () => {
    expect(calendarDayIn(undefined, LA_EVENING)).toBe("2026-10-31");
    expect(todayIn("", LA_EVENING)).toBe("2026-10-31");
    expect(todayIn("Not/AZone", LA_EVENING)).toBe("2026-10-31");
  });

  it("reads the current instant by default", () => {
    jest.useFakeTimers({ now: LA_EVENING });
    try {
      expect(todayIn("America/Los_Angeles")).toBe("2026-10-30");
    } finally {
      jest.useRealTimers();
    }
  });
});
