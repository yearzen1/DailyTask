import { describe, expect, it } from "vitest";

import { materializePlan, validatePlan, type SinglePlan } from "./plan";

function single(overrides: Partial<SinglePlan> = {}): SinglePlan {
  return {
    kind: "single",
    typeId: "voluntary",
    anchor: "2026-12-14",
    name: "跑步",
    everyDays: 1,
    end: null,
    ...overrides,
  };
}

describe("validatePlan", () => {
  it("accepts a complete single task", () => {
    expect(validatePlan(single())).toBeNull();
  });

  it("rejects a blank name, missing type, bad anchor and reversed deadline", () => {
    expect(validatePlan(single({ name: "   " }))).toBe("empty-name");
    expect(validatePlan(single({ typeId: "" }))).toBe("missing-type");
    expect(validatePlan(single({ anchor: "" }))).toBe("bad-anchor");
    expect(validatePlan(single({ anchor: "2026-13-01" }))).toBe("bad-anchor");
    expect(validatePlan(single({ anchor: "2026/12/14" }))).toBe("bad-anchor");
    expect(validatePlan(single({ end: "2026-12-13" }))).toBe(
      "end-before-start",
    );
  });

  it("allows an end date equal to the start", () => {
    expect(
      validatePlan(single({ end: "2026-12-14" })),
    ).toBeNull();
  });
});

describe("materializePlan", () => {
  it("trims the name and produces one task input", () => {
    expect(
      materializePlan(
        single({
          name: "  跑步  ",
          everyDays: 3,
          end: "2027-01-01",
        }),
      ),
    ).toEqual([
      {
        name: "跑步",
        typeId: "voluntary",
        startDate: "2026-12-14",
        endDate: "2027-01-01",
        everyDays: 3,
      },
    ]);
  });

  it("normalizes everyDays into 1..365", () => {
    expect(materializePlan(single({ everyDays: 0 }))[0].everyDays).toBe(1);
    expect(materializePlan(single({ everyDays: 999 }))[0].everyDays).toBe(365);
    expect(
      materializePlan(single({ everyDays: Number.NaN }))[0].everyDays,
    ).toBe(1);
  });
});
