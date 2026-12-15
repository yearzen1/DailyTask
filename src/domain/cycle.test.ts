import { describe, expect, it } from "vitest";

import {
  buildCycleIndex,
  createCycleSchedule,
  cycleDayIndex,
  cycleTasksOn,
  cycleVersionAt,
  nextCycleVersion,
  previewCycleSchedule,
  sanitizeCycleSchedule,
  validateCycleDays,
} from "./cycle";
import type { TaskType } from "./types";

const NOW = "2026-01-01T00:00:00.000Z";

function type(
  id: string,
  cycle: TaskType["cycle"],
  order = 0,
): TaskType {
  return {
    id,
    name: id,
    parentId: null,
    order,
    systemKey: null,
    color: null,
    cycle,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const SCHEDULE = createCycleSchedule("2026-12-14", [
  ["a", "b"],
  [],
  ["c"],
]);

describe("cycle schedule", () => {
  it("creates one version anchored at the start date", () => {
    expect(SCHEDULE).toEqual({
      anchor: "2026-12-14",
      versions: [
        {
          effectiveFrom: "2026-12-14",
          days: [["a", "b"], [], ["c"]],
        },
      ],
    });
  });

  it("sanitizes valid schedules and rejects broken ones", () => {
    expect(sanitizeCycleSchedule(SCHEDULE)).toEqual(SCHEDULE);
    expect(sanitizeCycleSchedule(null)).toBeNull();
    expect(sanitizeCycleSchedule({ ...SCHEDULE, anchor: "12/14" })).toBeNull();
    expect(sanitizeCycleSchedule({ ...SCHEDULE, versions: [] })).toBeNull();
    expect(
      sanitizeCycleSchedule({
        anchor: "2026-12-14",
        versions: [{ effectiveFrom: "2026-12-15", days: [["a"]] }],
      }),
    ).toBeNull();
    expect(
      sanitizeCycleSchedule({
        anchor: "2026-12-14",
        versions: [{ effectiveFrom: "2026-12-14", days: [[], []] }],
      }),
    ).toBeNull();
    expect(
      sanitizeCycleSchedule({
        anchor: "2026-12-14",
        versions: [{ effectiveFrom: "2026-12-14", days: [["a", "a"]] }],
      }),
    ).toBeNull();
    expect(
      sanitizeCycleSchedule({
        anchor: "2026-12-14",
        versions: [
          { effectiveFrom: "2026-12-14", days: [["a"]] },
          { effectiveFrom: "2026-12-14", days: [["b"]] },
        ],
      }),
    ).toBeNull();
    expect(
      sanitizeCycleSchedule({
        anchor: "2026-12-14",
        versions: [
          { effectiveFrom: "2026-12-14", days: [["a"]] },
          { effectiveFrom: "2026-12-10", days: [["b"]] },
        ],
      }),
    ).toBeNull();
    expect(
      sanitizeCycleSchedule({
        anchor: "2026-12-14",
        versions: [
          {
            effectiveFrom: "2026-12-14",
            days: Array.from({ length: 15 }, () => ["a"]),
          },
        ],
      }),
    ).toBeNull();
  });

  it("picks the latest effective version for a date", () => {
    const schedule = nextCycleVersion(SCHEDULE, [["x"]], "2026-12-16");
    expect(cycleVersionAt(SCHEDULE, "2026-12-13")).toBeNull();
    expect(cycleVersionAt(schedule, "2026-12-15")?.days).toEqual(
      SCHEDULE.versions[0].days,
    );
    expect(cycleVersionAt(schedule, "2026-12-16")?.days).toEqual([["x"]]);
  });

  it("computes cyclic day indexes from anchor and current version length", () => {
    expect(cycleDayIndex(SCHEDULE, "2026-12-14")).toBe(0);
    expect(cycleDayIndex(SCHEDULE, "2026-12-15")).toBe(1);
    expect(cycleDayIndex(SCHEDULE, "2026-12-16")).toBe(2);
    expect(cycleDayIndex(SCHEDULE, "2026-12-17")).toBe(0);
    expect(cycleTasksOn(SCHEDULE, "2026-12-14")).toEqual(["a", "b"]);
    expect(cycleTasksOn(SCHEDULE, "2026-12-15")).toEqual([]);
    expect(cycleTasksOn(SCHEDULE, "2026-12-16")).toEqual(["c"]);
  });

  it("keeps anchor across edits and replaces the same effective date", () => {
    const first = nextCycleVersion(SCHEDULE, [["a"], ["c"]], "2026-12-20");
    expect(first.anchor).toBe("2026-12-14");
    expect(first.versions).toHaveLength(2);
    const replaced = nextCycleVersion(first, [["b"]], "2026-12-20");
    expect(replaced.versions).toHaveLength(2);
    expect(replaced.versions[1]).toEqual({
      effectiveFrom: "2026-12-20",
      days: [["b"]],
    });
    expect(first.versions[1].days).toEqual([["a"], ["c"]]);
  });

  it("models rest days as empty day plans", () => {
    const preview = previewCycleSchedule(
      SCHEDULE.anchor,
      SCHEDULE.versions[0].days,
      "2026-12-14",
      4,
    );
    expect(preview).toEqual([
      { date: "2026-12-14", dayIndex: 0, taskIds: ["a", "b"] },
      { date: "2026-12-15", dayIndex: 1, taskIds: [] },
      { date: "2026-12-16", dayIndex: 2, taskIds: ["c"] },
      { date: "2026-12-17", dayIndex: 0, taskIds: ["a", "b"] },
    ]);
  });

  it("validates cycle day drafts", () => {
    const tasks = new Map([
      ["a", { name: "深蹲" }],
      ["b", { name: "卧推" }],
    ]);
    const item = (taskId: string | null, name: string) => ({
      taskId,
      name,
    });
    expect(
      validateCycleDays([[item("a", "深蹲"), item(null, "硬拉")], []], tasks),
    ).toBeNull();
    expect(validateCycleDays([[]], tasks)).toBe("empty-cycle");
    expect(validateCycleDays([], tasks)).toBe("empty-cycle");
    expect(
      validateCycleDays(
        Array.from({ length: 15 }, () => [item("a", "深蹲")]),
        tasks,
      ),
    ).toBe("too-many-days");
    expect(
      validateCycleDays([[item(null, "  ")]], tasks),
    ).toBe("empty-name");
    expect(
      validateCycleDays([[item(null, "硬拉"), item(null, " 硬拉 ")]], tasks),
    ).toBe("duplicate-name");
    expect(
      validateCycleDays([[item("a", "深蹲"), item(null, "深蹲")]], tasks),
    ).toBe("duplicate-name");
    expect(
      validateCycleDays([[item("a", "深蹲"), item("a", "深蹲")]], tasks),
    ).toBe("duplicate-task-day");
    expect(
      validateCycleDays([[item("a", "深蹲")], [item("a", "深蹲")], []] , tasks),
    ).toBeNull();
  });
});

describe("buildCycleIndex", () => {
  it("maps every member of the active version and flags today's schedule", () => {
    const types = [
      type("plain", null),
      type("fitness", SCHEDULE, 1),
    ];
    const index = buildCycleIndex(types);

    expect(index.bindingAt("a", "2026-12-14")).toMatchObject({
      typeId: "fitness",
      dayIndex: 0,
      dayCount: 3,
      scheduledToday: true,
    });
    expect(index.bindingAt("c", "2026-12-14")).toMatchObject({
      typeId: "fitness",
      dayIndex: 0,
      dayCount: 3,
      scheduledToday: false,
    });
    expect(index.bindingAt("a", "2026-12-15")?.scheduledToday).toBe(false);
    expect(index.bindingAt("a", "2026-12-16")?.scheduledToday).toBe(false);
    expect(index.bindingAt("c", "2026-12-16")?.scheduledToday).toBe(true);
    expect(index.bindingAt("plain-task", "2026-12-14")).toBeNull();
    expect(index.bindingAt("a", "2026-12-13")).toBeNull();
  });

  it("uses the effective version for each date and keeps old history", () => {
    const edited = nextCycleVersion(SCHEDULE, [["a"], ["b"], ["c"]], "2026-12-16");
    const index = buildCycleIndex([type("fitness", edited)]);

    expect(index.bindingAt("a", "2026-12-14")?.scheduledToday).toBe(true);
    expect(index.bindingAt("b", "2026-12-14")?.scheduledToday).toBe(true);
    expect(index.bindingAt("c", "2026-12-14")?.scheduledToday).toBe(false);
    expect(index.bindingAt("a", "2026-12-15")).not.toBeNull();
    expect(index.bindingAt("a", "2026-12-15")?.scheduledToday).toBe(false);
    expect(index.bindingAt("a", "2026-12-16")?.scheduledToday).toBe(false);
    expect(index.bindingAt("b", "2026-12-16")?.scheduledToday).toBe(false);
    expect(index.bindingAt("c", "2026-12-16")?.scheduledToday).toBe(true);
  });
});
