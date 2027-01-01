import { describe, expect, it } from "vitest";

import {
  addDays,
  diffDays,
  formatDate,
  isDateString,
  logicalToday,
  range,
} from "./date";

describe("logicalToday", () => {
  it.each([[0, 0], [0, 1], [4, 30], [12, 0]])(
    "switches at local %i:%i across the year boundary",
    (dayStartHour, dayStartMinute) => {
      const start = { dayStartHour, dayStartMinute };
      const boundary = new Date(2027, 0, 1, dayStartHour, dayStartMinute);
      expect(logicalToday(new Date(+boundary - 1), start)).toBe("2026-12-31");
      expect(logicalToday(boundary, start)).toBe("2027-01-01");
    },
  );
  it.each([[12, 1], [23, 0], [23, 59]])(
    "starts tomorrow at %i:%i and keeps it through midnight",
    (dayStartHour, dayStartMinute) => {
      const start = { dayStartHour, dayStartMinute };
      const boundary = new Date(2026, 11, 31, dayStartHour, dayStartMinute);
      expect(logicalToday(new Date(+boundary - 1), start)).toBe("2026-12-31");
      expect(logicalToday(boundary, start)).toBe("2027-01-01");
      expect(logicalToday(new Date(2027, 0, 1), start)).toBe("2027-01-01");
    },
  );

  it("treats 03:59 as the previous day when dayStartHour is 4", () => {
    const now = new Date(2026, 10, 2, 3, 59, 0);

    expect(logicalToday(now, { dayStartHour: 4, dayStartMinute: 0 })).toBe("2026-11-01");
  });

  it("treats 04:00 as the new day", () => {
    const now = new Date(2026, 10, 2, 4, 0, 0);

    expect(logicalToday(now, { dayStartHour: 4, dayStartMinute: 0 })).toBe("2026-11-02");
  });

  it("handles dayStartHour = 0", () => {
    const now = new Date(2026, 10, 2, 0, 1, 0);

    expect(logicalToday(now, { dayStartHour: 0, dayStartMinute: 0 })).toBe("2026-11-02");
  });
});

describe("formatDate", () => {
  it("uses local calendar date, not UTC", () => {
    expect(formatDate(new Date(2026, 0, 1, 23, 30, 0))).toBe("2026-01-01");
  });
});

describe("isDateString", () => {
  it("accepts real YYYY-MM-DD dates across leap years", () => {
    expect(isDateString("2026-12-14")).toBe(true);
    expect(isDateString("2028-02-29")).toBe(true);
  });

  it("rejects malformed or impossible dates", () => {
    expect(isDateString("2026-13-01")).toBe(false);
    expect(isDateString("2026-02-30")).toBe(false);
    expect(isDateString("2026/12/14")).toBe(false);
    expect(isDateString("")).toBe(false);
  });
});

describe("addDays", () => {
  it("moves ±1 day across month and year boundaries", () => {
    expect(addDays("2026-11-01", 1)).toBe("2026-11-02");
    expect(addDays("2026-11-01", -1)).toBe("2026-10-31");
    expect(addDays("2026-12-31", 1)).toBe("2027-01-01");
    expect(addDays("2028-02-28", 1)).toBe("2028-02-29");
  });
});

describe("diffDays", () => {
  it("counts calendar days between two dates", () => {
    expect(diffDays("2026-11-05", "2026-11-02")).toBe(3);
    expect(diffDays("2026-11-02", "2026-11-05")).toBe(-3);
    expect(diffDays("2027-01-01", "2026-12-31")).toBe(1);
  });
});

describe("range", () => {
  it("keeps leap days, century boundaries and daylight saving dates consecutive", () => {
    expect(range("2000-02-28", "2000-03-01")).toEqual(["2000-02-28", "2000-02-29", "2000-03-01"]);
    expect(range("2100-02-28", "2100-03-01")).toEqual(["2100-02-28", "2100-03-01"]);
    expect(diffDays("2026-03-09", "2026-03-07")).toBe(2);
    expect(diffDays("2026-11-02", "2026-10-31")).toBe(2);
    expect(addDays("2026-03-08", 1)).toBe("2026-03-09");
  });

  it("returns an inclusive range", () => {
    expect(range("2026-11-01", "2026-11-03")).toEqual([
      "2026-11-01",
      "2026-11-02",
      "2026-11-03",
    ]);
  });

  it("returns empty when start is after end", () => {
    expect(range("2026-11-03", "2026-11-01")).toEqual([]);
  });
});
