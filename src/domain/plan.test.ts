import { describe, expect, it } from "vitest";

import type { RotationGroup, Task } from "./types";
import {
  MAX_ROTATION_MEMBERS,
  buildRotationIndex,
  materializePlan,
  planBadges,
  previewPlan,
  validatePlan,
  type PlanSpec,
  type RotationPlan,
  type SinglePlan,
} from "./plan";

function task(
  id: string,
  intervals: { start: string; end?: string | null; everyDays?: number }[],
): Task {
  return {
    id,
    name: id,
    typeId: "voluntary",
    category: "voluntary",
    intervals: intervals.map((interval, index) => ({
      id: `${id}-${index}`,
      taskId: id,
      start: interval.start,
      end: interval.end ?? null,
      everyDays: interval.everyDays ?? 1,
    })),
    order: 0,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function group(taskIds: string[], anchor = "2026-12-14"): RotationGroup {
  return {
    id: "g1",
    anchor,
    taskIds,
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
  };
}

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

function rotation(overrides: Partial<RotationPlan> = {}): RotationPlan {
  return {
    kind: "rotation",
    typeId: "voluntary",
    anchor: "2026-12-14",
    names: ["深蹲", "卧推", "硬拉"],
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

  it("accepts a rotation with 2 members", () => {
    expect(validatePlan(rotation({ names: ["A", "B"] }))).toBeNull();
  });

  it("rejects too few, too many, blank and duplicate members", () => {
    expect(validatePlan(rotation({ names: ["A"] }))).toBe("too-few-members");
    expect(
      validatePlan(
        rotation({
          names: Array.from(
            { length: MAX_ROTATION_MEMBERS + 1 },
            (_, index) => `A${index}`,
          ),
        }),
      ),
    ).toBe("too-many-members");
    expect(validatePlan(rotation({ names: ["A", "  "] }))).toBe("empty-name");
    expect(validatePlan(rotation({ names: ["A", " A "] }))).toBe(
      "duplicate-name",
    );
  });
});

describe("materializePlan", () => {
  it("compiles a single task into one input", () => {
    expect(
      materializePlan(
        single({ name: "  跑步 ", everyDays: 0, end: "2026-12-31" }),
      ),
    ).toEqual([
      {
        name: "跑步",
        typeId: "voluntary",
        startDate: "2026-12-14",
        endDate: "2026-12-31",
        everyDays: 1,
      },
    ]);
  });

  it("clamps everyDays into 1..365", () => {
    expect(materializePlan(single({ everyDays: 400 }))[0].everyDays).toBe(365);
  });

  it("staggersthe start date by one day per member and uses the member count as the interval", () => {
    expect(materializePlan(rotation())).toEqual([
      {
        name: "深蹲",
        typeId: "voluntary",
        startDate: "2026-12-14",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "卧推",
        typeId: "voluntary",
        startDate: "2026-12-15",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "硬拉",
        typeId: "voluntary",
        startDate: "2026-12-16",
        endDate: null,
        everyDays: 3,
      },
    ]);
  });
});

describe("previewPlan", () => {
  it("cycles rotation labels day by day", () => {
    expect(previewPlan(rotation(), 5)).toEqual([
      { date: "2026-12-14", label: "深蹲" },
      { date: "2026-12-15", label: "卧推" },
      { date: "2026-12-16", label: "硬拉" },
      { date: "2026-12-17", label: "深蹲" },
      { date: "2026-12-18", label: "卧推" },
    ]);
  });

  it("only lists cycle days for an every-N-days task", () => {
    expect(previewPlan(single({ everyDays: 2 }), 5)).toEqual([
      { date: "2026-12-14", label: "跑步" },
      { date: "2026-12-16", label: "跑步" },
      { date: "2026-12-18", label: "跑步" },
    ]);
  });

  it("returns nothing for a non-positive window", () => {
    expect(previewPlan(rotation(), 0)).toEqual([]);
  });
});

describe("buildRotationIndex", () => {
  it("maps every member to its index and size", () => {
    const tasks = [
      task("a", [{ start: "2026-12-14", everyDays: 3 }]),
      task("b", [{ start: "2026-12-15", everyDays: 3 }]),
      task("c", [{ start: "2026-12-16", everyDays: 3 }]),
    ];

    const index = buildRotationIndex([group(["a", "b", "c"])], tasks);

    expect(index.get("a")).toMatchObject({ index: 0, size: 3 });
    expect(index.get("b")).toMatchObject({ index: 1, size: 3 });
    expect(index.get("c")).toMatchObject({ index: 2, size: 3 });
  });

  it("accepts a group that was rebalanced onto a later cycle", () => {
    const tasks = [
      task("a", [
        { start: "2026-12-14", end: "2026-12-16", everyDays: 3 },
        { start: "2026-12-17", everyDays: 3 },
      ]),
      task("b", [
        { start: "2026-12-15", end: "2026-12-16", everyDays: 3 },
        { start: "2026-12-18", everyDays: 3 },
      ]),
      task("c", [
        { start: "2026-12-16", end: "2026-12-16", everyDays: 3 },
        { start: "2026-12-19", everyDays: 3 },
      ]),
    ];

    expect(
      buildRotationIndex([group(["a", "b", "c"])], tasks).size,
    ).toBe(3);
  });

  it("keeps a task in at most one valid group", () => {
    const tasks = [
      task("a", [{ start: "2026-12-14", everyDays: 2 }]),
      task("b", [{ start: "2026-12-15", everyDays: 2 }]),
      task("c", [{ start: "2026-12-16", everyDays: 2 }]),
    ];
    const first = group(["a", "b"]);
    const second = { ...group(["b", "c"], "2026-12-15"), id: "g2" };

    const index = buildRotationIndex([first, second], tasks);

    expect(index.get("a")?.group.id).toBe("g1");
    expect(index.get("b")?.group.id).toBe("g1");
    expect(index.has("c")).toBe(false);
  });

  it("rejects missing, duplicated, closed, misaligned and wrong-interval members", () => {
    const valid = [
      task("a", [{ start: "2026-12-14", everyDays: 3 }]),
      task("b", [{ start: "2026-12-15", everyDays: 3 }]),
      task("c", [{ start: "2026-12-16", everyDays: 3 }]),
    ];

    expect(buildRotationIndex([group(["a", "b", "missing"])], valid).size).toBe(
      0,
    );
    expect(buildRotationIndex([group(["a", "b", "b"])], valid).size).toBe(0);
    expect(
      buildRotationIndex(
        [
          group(["a", "b", "c"]),
        ],
        [
          task("a", [{ start: "2026-12-14", everyDays: 3 }]),
          task("b", [{ start: "2026-12-15", everyDays: 3 }]),
          task("c", [{ start: "2026-12-16", end: "2026-12-20", everyDays: 3 }]),
        ],
      ).size,
    ).toBe(0);
    expect(
      buildRotationIndex(
        [group(["a", "b"])],
        [
          task("a", [{ start: "2026-12-14", everyDays: 2 }]),
          task("b", [{ start: "2026-12-16", everyDays: 2 }]),
        ],
      ).size,
    ).toBe(0);
    // base 与 anchor 相差一天，不是成员数的整数倍
    expect(
      buildRotationIndex(
        [group(["a", "b"], "2026-12-15")],
        [
          task("a", [{ start: "2026-12-14", everyDays: 2 }]),
          task("b", [{ start: "2026-12-15", everyDays: 2 }]),
        ],
      ).size,
    ).toBe(0);
  });
});

describe("planBadges", () => {
  const tasks = [
    task("a", [{ start: "2026-12-14", everyDays: 3 }]),
    task("b", [{ start: "2026-12-15", everyDays: 3 }]),
    task("c", [{ start: "2026-12-16", everyDays: 3 }]),
  ];
  const index = buildRotationIndex([group(["a", "b", "c"])], tasks);

  it("prefers the rotation badge over the interval badge", () => {
    expect(planBadges(index.get("b"), 3)).toEqual([
      { kind: "rotation", index: 1, size: 3 },
    ]);
    expect(
      planBadges(
        { group: group(["a", "b", "c"]), index: 2, size: 3 },
        3,
      ),
    ).toEqual([{ kind: "rotation", index: 2, size: 3 }]);
  });

  it("falls back to every-N-days outside a group", () => {
    expect(planBadges(undefined, 2)).toEqual([
      { kind: "everyDays", count: 2 },
    ]);
    expect(planBadges(undefined, 1)).toEqual([]);
  });
});

it("keeps PlanSpec as a discriminated union", () => {
  const specs: PlanSpec[] = [single(), rotation()];
  expect(specs.map((spec) => spec.kind)).toEqual(["single", "rotation"]);
});
