import { describe, expect, it } from "vitest";

import type { Task, TaskType } from "../../domain/types";
import {
  buildManageGroups,
  buildManageRows,
  splitManageRows,
} from "./manage";

const TODAY = "2026-11-04";

function task(
  id: string,
  order: number,
  intervals: { start: string; end: string | null; everyDays?: number }[],
  typeId = "voluntary",
): Task {
  return {
    id,
    name: id,
    typeId,
    category: "voluntary",
    intervals: intervals.map((interval, index) => ({
      id: `${id}-${index}`,
      taskId: id,
      ...interval,
    })),
    order,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

function type(
  id: string,
  name: string | null,
  parentId: string | null,
  order: number,
  systemKey: TaskType["systemKey"] = null,
): TaskType {
  return {
    id,
    name,
    parentId,
    order,
    systemKey,
    color: null,
    createdAt: "2026-01-01T00:00:00.000Z",
    updatedAt: "2026-01-01T00:00:00.000Z",
  };
}

describe("buildManageRows", () => {
  it("shows the latest interval and marks its status", () => {
    const rows = buildManageRows(
      [
        task("active", 0, [{ start: "2026-10-01", end: null }]),
        task("scheduled", 1, [{ start: "2026-11-10", end: null }]),
        task("disabled", 2, [{ start: "2026-09-01", end: "2026-10-01" }]),
      ],
      TODAY,
    );

    expect(rows.map((row) => row.task.id)).toEqual([
      "active",
      "scheduled",
      "disabled",
    ]);
    expect(rows.map((row) => row.status)).toEqual([
      "active",
      "scheduled",
      "disabled",
    ]);
    expect(rows[2].end).toBe("2026-10-01");
  });

  it("exposes the latest segment everyDays value", () => {
    const rows = buildManageRows(
      [task("cyclic", 0, [{ start: "2026-10-01", end: null, everyDays: 3 }])],
      TODAY,
    );

    expect(rows[0].everyDays).toBe(3);
  });

  it("keeps earlier segments visible only as a count", () => {
    const rows = buildManageRows(
      [
        task("re-enabled", 0, [
          { start: "2026-09-01", end: "2026-10-01" },
          { start: "2026-10-16", end: null },
        ]),
      ],
      TODAY,
    );

    expect(rows[0]).toMatchObject({
      start: "2026-10-16",
      end: null,
      intervalCount: 2,
      status: "active",
    });
  });

  it("sorts by sort order and keeps a task with future interval out of disabled", () => {
    const rows = buildManageRows(
      [
        task("b", 1, [{ start: "2026-12-01", end: null }]),
        task("a", 0, [{ start: "2026-01-01", end: "2026-02-01" }]),
      ],
      TODAY,
    );

    expect(rows.map((row) => row.task.id)).toEqual(["a", "b"]);
    expect(rows[1].status).toBe("scheduled");
  });

  it("marks a task stopped today as endingToday without offering re-enable", () => {
    const rows = buildManageRows(
      [task("ending-today", 0, [{ start: "2026-10-01", end: "2026-11-04" }])],
      TODAY,
    );

    expect(rows[0]).toMatchObject({
      status: "endingToday",
      phase: "endingToday",
      canStop: false,
      canResume: false,
      end: "2026-11-04",
    });
  });

  it("marks a task ending within seven days as endingLater", () => {
    const rows = buildManageRows(
      [task("ending-later", 0, [{ start: "2026-10-01", end: "2026-11-11" }])],
      TODAY,
    );

    expect(rows[0]).toMatchObject({
      status: "endingLater",
      phase: "endingLater",
      canStop: false,
      canResume: false,
    });
  });

  it("keeps a running task with a far deadline active", () => {
    const rows = buildManageRows(
      [
        task("long-run", 0, [
          { start: "2026-11-05", end: "2027-02-15" },
        ]),
      ],
      "2026-12-04",
    );

    expect(rows[0]).toMatchObject({
      status: "active",
      phase: "activeUntil",
      canStop: false,
      canResume: false,
    });
  });

  it("keeps a closed future range scheduled instead of endingLater", () => {
    const rows = buildManageRows(
      [
        task("future-closed", 0, [
          { start: "2026-12-07", end: "2027-01-15" },
        ]),
      ],
      "2026-12-04",
    );

    expect(rows[0]).toMatchObject({
      status: "scheduled",
      phase: "scheduled",
      canStop: false,
      canResume: false,
    });
  });

  it("keeps a same-year closed future range scheduled", () => {
    const rows = buildManageRows(
      [
        task("future-closed", 0, [
          { start: "2026-11-10", end: "2026-11-20" },
        ]),
      ],
      TODAY,
    );

    expect(rows[0]).toMatchObject({
      status: "scheduled",
      canStop: false,
      canResume: false,
    });
  });

  it("keeps a task in a gap scheduled while a future range exists", () => {
    const rows = buildManageRows(
      [
        task("gap", 0, [
          { start: "2026-09-01", end: "2026-10-01" },
          { start: "2026-12-01", end: "2026-12-20" },
        ]),
      ],
      TODAY,
    );

    expect(rows[0]).toMatchObject({
      status: "scheduled",
      phase: "scheduled",
      canStop: false,
      canResume: false,
    });
  });

  it("offers stop only for a running task", () => {
    const rows = buildManageRows(
      [task("running", 0, [{ start: "2026-10-01", end: null }])],
      TODAY,
    );

    expect(rows[0]).toMatchObject({
      phase: "active",
      canStop: true,
      canResume: false,
    });
  });

  it("treats a task with no intervals as disabled", () => {
    const rows = buildManageRows([task("empty", 0, [])], TODAY);

    expect(rows[0]).toMatchObject({
      status: "disabled",
      phase: "never",
      canStop: false,
      canResume: true,
    });
  });
});

describe("buildManageGroups", () => {
  const types = [
    type("voluntary", null, null, 0, "voluntary"),
    type("forced", null, null, 1, "forced"),
    type("health", "健康", "voluntary", 2),
    type("cardio", "有氧", "health", 0),
    type("work", "工作", "forced", 3),
    type("reading", "阅读类型", "forced", 4),
  ];

  const rows = buildManageRows(
    [
      task("a", 0, [{ start: "2026-10-01", end: null }], "cardio"),
      task("b", 1, [{ start: "2026-10-01", end: null }], "health"),
      task("c", 2, [{ start: "2026-10-01", end: null }], "voluntary"),
      task("d", 3, [{ start: "2026-10-01", end: null }], "work"),
      task("e", 4, [{ start: "2026-09-01", end: "2026-10-01" }], "cardio"),
    ],
    TODAY,
    types,
  );
  const { visible } = splitManageRows(rows);
  const groups = buildManageGroups(visible, types);

  it("returns every type in tree order, including empty ones", () => {
    expect(groups.map((group) => group.type.id)).toEqual([
      "voluntary",
      "health",
      "cardio",
      "forced",
      "work",
      "reading",
    ]);
    expect(groups.map((group) => group.depth)).toEqual([0, 1, 2, 0, 1, 1]);
  });

  it("keeps only direct non-disabled tasks in each group", () => {
    expect(groups.map((group) => group.rows.map((row) => row.task.id))).toEqual([
      ["c"],
      ["b"],
      ["a"],
      [],
      ["d"],
      [],
    ]);
  });

  it("counts the whole subtree while leaving disabled tasks out", () => {
    expect(groups.map((group) => group.count)).toEqual([3, 2, 1, 1, 1, 0]);
  });

  it("marks which types own child groups", () => {
    expect(groups.map((group) => group.hasChildren)).toEqual([
      true,
      true,
      false,
      true,
      false,
      false,
    ]);
  });
});

describe("splitManageRows", () => {
  it("keeps running tasks first and moves disabled tasks to the end", () => {
    const rows = buildManageRows(
      [
        task("active", 0, [{ start: "2026-10-01", end: null }]),
        task("stopped", 1, [{ start: "2026-09-01", end: "2026-10-01" }]),
        task("scheduled", 2, [{ start: "2026-12-01", end: null }]),
        task("ending-today", 3, [{ start: "2026-10-01", end: TODAY }]),
      ],
      TODAY,
    );

    const { visible, disabled } = splitManageRows(rows);

    expect(visible.map((row) => row.task.id)).toEqual([
      "active",
      "scheduled",
      "ending-today",
    ]);
    expect(disabled.map((row) => row.task.id)).toEqual(["stopped"]);
  });

  it("returns an empty group when no task is disabled", () => {
    const rows = buildManageRows(
      [task("active", 0, [{ start: "2026-10-01", end: null }])],
      TODAY,
    );

    const { visible, disabled } = splitManageRows(rows);

    expect(visible).toHaveLength(1);
    expect(disabled).toHaveLength(0);
  });

  it("keeps the group empty when every task is disabled", () => {
    const rows = buildManageRows(
      [
        task("first", 0, [{ start: "2026-09-01", end: "2026-10-01" }]),
        task("second", 1, []),
      ],
      TODAY,
    );

    const { visible, disabled } = splitManageRows(rows);

    expect(visible).toHaveLength(0);
    expect(disabled.map((row) => row.task.id)).toEqual(["first", "second"]);
  });
});
