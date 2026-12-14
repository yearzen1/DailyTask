import { describe, expect, it } from "vitest";

import type { RotationGroup, Task } from "./types";
import {
  MAX_ROTATION_MEMBERS,
  buildRotationIndex,
  materializePlan,
  normalizePerDay,
  planRotationEdit,
  previewPlan,
  pruneRotationGroups,
  rotationNextCycle,
  validatePlan,
  type PlanSpec,
  type RotationPlan,
  type SinglePlan,
} from "./plan";

function task(
  id: string,
  name: string,
  intervals: { start: string; end?: string | null; everyDays?: number }[],
): Task {
  return {
    id,
    name,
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

function group(
  taskIds: string[],
  anchor = "2026-12-14",
  perDay = 1,
  id = "g1",
): RotationGroup {
  return {
    id,
    anchor,
    perDay,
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
    perDay: 1,
    ...overrides,
  };
}

const FITNESS = ["深蹲", "卧推", "硬拉", "划船", "弯举", "下压"];

function fitnessTasks(): Task[] {
  return [
    task("a", "深蹲", [{ start: "2026-12-14", everyDays: 3 }]),
    task("b", "卧推", [{ start: "2026-12-14", everyDays: 3 }]),
    task("c", "硬拉", [{ start: "2026-12-15", everyDays: 3 }]),
    task("d", "划船", [{ start: "2026-12-15", everyDays: 3 }]),
    task("e", "弯举", [{ start: "2026-12-16", everyDays: 3 }]),
    task("f", "下压", [{ start: "2026-12-16", everyDays: 3 }]),
  ];
}

describe("normalizePerDay", () => {
  it("truncates and clamps into 1..member count", () => {
    expect(normalizePerDay(2.9, 6)).toBe(2);
    expect(normalizePerDay(0, 6)).toBe(1);
    expect(normalizePerDay(9, 6)).toBe(6);
    expect(normalizePerDay(Number.NaN, 6)).toBe(1);
    expect(normalizePerDay(2, 0)).toBe(1);
  });
});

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

  it("accepts a rotation with 2 members and clamps per-day separately", () => {
    expect(validatePlan(rotation({ names: ["A", "B"] }))).toBeNull();
    expect(validatePlan(rotation({ perDay: 99 }))).toBeNull();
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

  it("groups two consecutive members onto the same start date", () => {
    expect(materializePlan(rotation({ names: FITNESS, perDay: 2 }))).toEqual([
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
        startDate: "2026-12-14",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "硬拉",
        typeId: "voluntary",
        startDate: "2026-12-15",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "划船",
        typeId: "voluntary",
        startDate: "2026-12-15",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "弯举",
        typeId: "voluntary",
        startDate: "2026-12-16",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "下压",
        typeId: "voluntary",
        startDate: "2026-12-16",
        endDate: null,
        everyDays: 3,
      },
    ]);
  });

  it("keeps the last block short when members do not divide evenly", () => {
    const inputs = materializePlan(
      rotation({ names: FITNESS.slice(0, 5), perDay: 2 }),
    );

    expect(inputs.map((input) => input.startDate)).toEqual([
      "2026-12-14",
      "2026-12-14",
      "2026-12-15",
      "2026-12-15",
      "2026-12-16",
    ]);
    expect(inputs.every((input) => input.everyDays === 3)).toBe(true);
  });

  it("clamps perDay above the member count to one day", () => {
    const inputs = materializePlan(rotation({ names: ["A", "B"], perDay: 9 }));

    expect(inputs.map((input) => input.startDate)).toEqual([
      "2026-12-14",
      "2026-12-14",
    ]);
    expect(inputs.every((input) => input.everyDays === 1)).toBe(true);
  });
});

describe("previewPlan", () => {
  it("joins same-day members with a plus and cycles the blocks", () => {
    expect(
      previewPlan(rotation({ names: FITNESS, perDay: 2 }), 4),
    ).toEqual([
      { date: "2026-12-14", label: "深蹲 + 卧推" },
      { date: "2026-12-15", label: "硬拉 + 划船" },
      { date: "2026-12-16", label: "弯举 + 下压" },
      { date: "2026-12-17", label: "深蹲 + 卧推" },
    ]);
  });

  it("shows a short last block", () => {
    expect(
      previewPlan(rotation({ names: FITNESS.slice(0, 5), perDay: 2 }), 3),
    ).toEqual([
      { date: "2026-12-14", label: "深蹲 + 卧推" },
      { date: "2026-12-15", label: "硬拉 + 划船" },
      { date: "2026-12-16", label: "弯举" },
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
  it("maps a one-per-day group to its order", () => {
    const tasks = [
      task("a", "A", [{ start: "2026-12-14", everyDays: 3 }]),
      task("b", "B", [{ start: "2026-12-15", everyDays: 3 }]),
      task("c", "C", [{ start: "2026-12-16", everyDays: 3 }]),
    ];

    const index = buildRotationIndex([group(["a", "b", "c"])], tasks);

    expect(index.get("a")).toMatchObject({
      index: 0,
      size: 3,
      perDay: 1,
      day: 0,
      dayCount: 3,
    });
    expect(index.get("c")).toMatchObject({ index: 2, day: 2 });
  });

  it("maps two-per-day members to the same day", () => {
    const index = buildRotationIndex(
      [group(["a", "b", "c", "d", "e", "f"], "2026-12-14", 2)],
      fitnessTasks(),
    );

    expect(index.get("a")).toMatchObject({ index: 0, perDay: 2, day: 0, dayCount: 3 });
    expect(index.get("b")).toMatchObject({ index: 1, day: 0 });
    expect(index.get("c")).toMatchObject({ index: 2, day: 1 });
    expect(index.get("f")).toMatchObject({ index: 5, day: 2 });
  });

  it("accepts a group rebalanced onto a new cycle anchor", () => {
    const tasks = [
      task("a", "A", [{ start: "2026-12-17", everyDays: 2 }]),
      task("b", "B", [{ start: "2026-12-17", everyDays: 2 }]),
      task("c", "C", [{ start: "2026-12-18", everyDays: 2 }]),
      task("d", "D", [{ start: "2026-12-18", everyDays: 2 }]),
    ];

    expect(
      buildRotationIndex(
        [group(["a", "b", "c", "d"], "2026-12-17", 2)],
        tasks,
      ).size,
    ).toBe(4);
  });

  it("rejects missing, duplicated, closed, misaligned and wrong-interval members", () => {
    const valid = [
      task("a", "A", [{ start: "2026-12-14", everyDays: 3 }]),
      task("b", "B", [{ start: "2026-12-15", everyDays: 3 }]),
      task("c", "C", [{ start: "2026-12-16", everyDays: 3 }]),
    ];

    expect(
      buildRotationIndex([group(["a", "b", "missing"])], valid).size,
    ).toBe(0);
    expect(buildRotationIndex([group(["a", "b", "b"])], valid).size).toBe(0);
    expect(
      buildRotationIndex(
        [group(["a", "b", "c"])],
        [
          task("a", "A", [{ start: "2026-12-14", everyDays: 3 }]),
          task("b", "B", [{ start: "2026-12-15", everyDays: 3 }]),
          task("c", "C", [
            { start: "2026-12-16", end: "2026-12-20", everyDays: 3 },
          ]),
        ],
      ).size,
    ).toBe(0);
    expect(
      buildRotationIndex(
        [group(["a", "b", "c"])],
        [
          task("a", "A", [{ start: "2026-12-14", everyDays: 3 }]),
          task("b", "B", [{ start: "2026-12-14", everyDays: 3 }]),
          task("c", "C", [{ start: "2026-12-16", everyDays: 3 }]),
        ],
      ).size,
    ).toBe(0);
    expect(
      buildRotationIndex(
        [group(["a", "b"], "2026-12-14", 2)],
        [
          task("a", "A", [{ start: "2026-12-14", everyDays: 2 }]),
          task("b", "B", [{ start: "2026-12-15", everyDays: 2 }]),
        ],
      ).size,
    ).toBe(0);
  });

  it("keeps a task in at most one valid group", () => {
    const tasks = [
      task("a", "A", [{ start: "2026-12-14", everyDays: 2 }]),
      task("b", "B", [{ start: "2026-12-15", everyDays: 2 }]),
      task("c", "C", [{ start: "2026-12-16", everyDays: 2 }]),
    ];
    const first = group(["a", "b"]);
    const second = group(["b", "c"], "2026-12-15", 1, "g2");

    const index = buildRotationIndex([first, second], tasks);

    expect(index.get("a")?.group.id).toBe("g1");
    expect(index.get("b")?.group.id).toBe("g1");
    expect(index.has("c")).toBe(false);
  });
});

describe("pruneRotationGroups", () => {
  const tasks = [
    task("a", "A", [{ start: "2026-12-14", everyDays: 3 }]),
    task("b", "B", [{ start: "2026-12-15", everyDays: 3 }]),
    task("c", "C", [{ start: "2026-12-16", everyDays: 3 }]),
  ];

  it("keeps groups with at least two existing members", () => {
    expect(pruneRotationGroups([group(["a", "b", "c"])], tasks)).toHaveLength(1);
    expect(pruneRotationGroups([group(["a", "b", "missing"])], tasks)).toHaveLength(
      1,
    );
  });

  it("drops groups with fewer than two existing members", () => {
    expect(pruneRotationGroups([group(["a", "missing"])], tasks)).toEqual([]);
    expect(pruneRotationGroups([group(["missing", "gone"])], tasks)).toEqual([]);
    expect(pruneRotationGroups([group(["a"])], tasks)).toEqual([]);
  });

  it("filters multiple groups without mutating the input", () => {
    const groups = [
      group(["a", "b"], "2026-12-14", 1, "g1"),
      group(["c", "missing"], "2026-12-14", 1, "g2"),
      group(["a", "gone"], "2026-12-14", 1, "g3"),
    ];

    expect(pruneRotationGroups(groups, tasks).map((item) => item.id)).toEqual([
      "g1",
    ]);
    expect(groups).toHaveLength(3);
  });
});

describe("rotationNextCycle", () => {
  const daily = group(["a", "b", "c"]);

  it("returns the anchor before the group starts", () => {
    expect(rotationNextCycle(daily, "2026-12-13")).toBe("2026-12-14");
    expect(rotationNextCycle(daily, "2026-12-14")).toBe("2026-12-17");
    expect(rotationNextCycle(daily, "2026-12-15")).toBe("2026-12-17");
    expect(rotationNextCycle(daily, "2026-12-16")).toBe("2026-12-17");
    expect(rotationNextCycle(daily, "2026-12-17")).toBe("2026-12-20");
  });

  it("uses the day count derived from per-day", () => {
    const paired = group(["a", "b", "c", "d"], "2026-12-14", 2);

    expect(rotationNextCycle(paired, "2026-12-15")).toBe("2026-12-16");
    expect(rotationNextCycle(paired, "2026-12-16")).toBe("2026-12-18");
    expect(rotationNextCycle(paired, "2026-12-18")).toBe("2026-12-20");
  });
});

describe("planRotationEdit", () => {
  const today = "2026-12-15";

  function dailyState() {
    const tasks = [
      task("a", "深蹲", [{ start: "2026-12-14", everyDays: 3 }]),
      task("b", "卧推", [{ start: "2026-12-15", everyDays: 3 }]),
      task("c", "硬拉", [{ start: "2026-12-16", everyDays: 3 }]),
    ];
    return {
      tasks,
      group: group(["a", "b", "c"]),
    };
  }

  it("closes the current cycle and appends the reordered plan", () => {
    const { tasks, group: current } = dailyState();

    const plan = planRotationEdit({
      group: current,
      tasks,
      members: [
        { taskId: "c", name: "硬拉" },
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
      ],
      perDay: 1,
      today,
    });

    expect(plan).toMatchObject({
      effective: "2026-12-17",
      perDay: 1,
      dayCount: 3,
      removed: [],
    });
    expect(plan.kept).toEqual([
      {
        taskId: "c",
        name: "硬拉",
        start: "2026-12-17",
        rewriteIntervalId: null,
        closeOpen: true,
        discardIntervalIds: [],
        create: false,
      },
      {
        taskId: "a",
        name: "深蹲",
        start: "2026-12-18",
        rewriteIntervalId: null,
        closeOpen: true,
        discardIntervalIds: [],
        create: false,
      },
      {
        taskId: "b",
        name: "卧推",
        start: "2026-12-19",
        rewriteIntervalId: null,
        closeOpen: true,
        discardIntervalIds: [],
        create: false,
      },
    ]);
  });

  it("marks a new member for creation at the tail of the cycle", () => {
    const { tasks, group: current } = dailyState();

    const plan = planRotationEdit({
      group: current,
      tasks,
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
        { taskId: null, name: "划船" },
      ],
      perDay: 1,
      today,
    });

    expect(plan.dayCount).toBe(4);
    expect(plan.kept[3]).toMatchObject({
      taskId: null,
      start: "2026-12-20",
      create: true,
      closeOpen: false,
      rewriteIntervalId: null,
    });
  });

  it("removes a started member from the next cycle", () => {
    const { tasks, group: current } = dailyState();

    const plan = planRotationEdit({
      group: current,
      tasks,
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today,
    });

    expect(plan.kept.map((member) => member.start)).toEqual([
      "2026-12-17",
      "2026-12-18",
    ]);
    expect(plan.removed).toEqual([
      { taskId: "b", closeOpen: true, discardIntervalIds: [] },
    ]);
  });

  it("regroups the next cycle when per-day changes", () => {
    const tasks = fitnessTasks();

    const plan = planRotationEdit({
      group: group(["a", "b", "c", "d", "e", "f"], "2026-12-14", 2),
      tasks,
      members: tasks.map((item) => ({ taskId: item.id, name: item.name })),
      perDay: 3,
      today: "2026-12-16",
    });

    expect(plan).toMatchObject({
      effective: "2026-12-17",
      perDay: 3,
      dayCount: 2,
    });
    expect(plan.kept.map((member) => member.start)).toEqual([
      "2026-12-17",
      "2026-12-17",
      "2026-12-17",
      "2026-12-18",
      "2026-12-18",
      "2026-12-18",
    ]);
    expect(plan.kept.every((member) => member.closeOpen)).toBe(true);
  });

  it("rewrites future intervals instead of closing before start", () => {
    const tasks = [
      task("a", "深蹲", [{ start: "2026-12-20", everyDays: 3 }]),
      task("b", "卧推", [{ start: "2026-12-21", everyDays: 3 }]),
      task("c", "硬拉", [{ start: "2026-12-22", everyDays: 3 }]),
    ];

    const plan = planRotationEdit({
      group: group(["a", "b", "c"], "2026-12-20"),
      tasks,
      members: [
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
        { taskId: "a", name: "深蹲" },
      ],
      perDay: 1,
      today: "2026-12-14",
    });

    expect(plan.effective).toBe("2026-12-20");
    expect(plan.kept).toEqual([
      {
        taskId: "b",
        name: "卧推",
        start: "2026-12-20",
        rewriteIntervalId: "b-0",
        closeOpen: false,
        discardIntervalIds: [],
        create: false,
      },
      {
        taskId: "c",
        name: "硬拉",
        start: "2026-12-21",
        rewriteIntervalId: "c-0",
        closeOpen: false,
        discardIntervalIds: [],
        create: false,
      },
      {
        taskId: "a",
        name: "深蹲",
        start: "2026-12-22",
        rewriteIntervalId: "a-0",
        closeOpen: false,
        discardIntervalIds: [],
        create: false,
      },
    ]);
  });

  it("discards future intervals for a member removed before the group starts", () => {
    const tasks = [
      task("a", "深蹲", [{ start: "2026-12-20", everyDays: 3 }]),
      task("b", "卧推", [{ start: "2026-12-21", everyDays: 3 }]),
      task("c", "硬拉", [{ start: "2026-12-22", everyDays: 3 }]),
    ];

    const plan = planRotationEdit({
      group: group(["a", "b", "c"], "2026-12-20"),
      tasks,
      members: [
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today: "2026-12-14",
    });

    expect(plan.removed).toEqual([
      { taskId: "a", closeOpen: false, discardIntervalIds: ["a-0"] },
    ]);
  });

  it("appends a segment for a stopped member instead of closing", () => {
    const tasks = [
      task("a", "深蹲", [{ start: "2026-12-14", everyDays: 3 }]),
      task("b", "卧推", [{ start: "2026-12-15", everyDays: 3 }]),
      task("c", "硬拉", [
        { start: "2026-12-08", end: "2026-12-10", everyDays: 3 },
      ]),
    ];

    const plan = planRotationEdit({
      group: group(["a", "b", "c"]),
      tasks,
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today,
    });

    expect(plan.kept[2]).toMatchObject({
      taskId: "c",
      rewriteIntervalId: null,
      closeOpen: false,
      create: false,
    });
  });

  it("trims names in the plan", () => {
    const { tasks, group: current } = dailyState();

    const plan = planRotationEdit({
      group: current,
      tasks,
      members: [
        { taskId: "a", name: "  深蹲 " },
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today,
    });

    expect(plan.kept[0].name).toBe("深蹲");
  });
});

it("keeps PlanSpec as a discriminated union", () => {
  const specs: PlanSpec[] = [single(), rotation()];
  expect(specs.map((spec) => spec.kind)).toEqual(["single", "rotation"]);
});
