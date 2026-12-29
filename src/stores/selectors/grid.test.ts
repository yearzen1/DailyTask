import { describe, expect, it } from "vitest";

import { DEFAULT_SETTINGS, type NamePeriod, type Task } from "../../domain/types";
import { buildGridData, useGridData } from "./grid";
import { act, renderHook } from "@testing-library/react";
import { useCheckinsStore } from "../checkinsStore";
import { useTasksStore } from "../tasksStore";

const NOW = new Date(2026, 10, 2, 9, 0, 0);

function task(index: number): Task {
  return {
    id: `t${index}`,
    name: `任务${index}`,
    category: index % 2 === 0 ? "voluntary" : "forced",
    intervals: [
      {
        id: `i${index}`,
        taskId: `t${index}`,
        start: "2020-01-01",
        end: null,
      },
    ],
    order: index,
    createdAt: "2020-01-01T00:00:00.000Z",
    updatedAt: "2020-01-01T00:00:00.000Z",
  };
}

describe("buildGridData", () => {
  it("keeps grid structure but refreshes projected cells on check-in", () => {
    useTasksStore.setState({ tasks: [task(0)] });
    const { result } = renderHook(useGridData);
    const first = result.current;
    const row = first.groups.voluntary[0];
    expect(first.cellState(row, first.today)).toBe("pending");
    act(() => useCheckinsStore.getState().hydrate([{
      id: "c", taskId: row.task.id, date: first.today, status: "done",
      value: null, note: null, updatedAt: first.today,
    }]));
    expect(result.current.axis).toBe(first.axis);
    expect(result.current.groups).toBe(first.groups);
    expect(result.current.cellState(row, first.today)).toBe("done");
  });

  it("precomputes the capped 1200-column axis for 15 tasks", () => {
    const tasks = Array.from({ length: 15 }, (_, index) => task(index));
    const started = performance.now();

    const data = buildGridData(tasks, new Map(), DEFAULT_SETTINGS, NOW);
    const elapsed = performance.now() - started;

    expect(data.axis.dates).toHaveLength(1200);
    // 投影按需计算：没渲染过的格子不进缓存，避免 1200 × 15 的一次性开销。
    expect(data.states.size).toBe(0);
    expect(data.groups.voluntary).toHaveLength(8);
    expect(data.groups.forced).toHaveLength(7);
    // 宽松上限：只用来拦住 O(n²) 之类的退化，不追求机器无关的精确耗时。
    expect(elapsed).toBeLessThan(500);
  });

  it("fills the cell cache only for the cells it is asked about", () => {
    const data = buildGridData([task(0)], new Map(), DEFAULT_SETTINGS, NOW);
    const [row] = data.groups.voluntary;

    expect(data.cellState(row, "2026-10-15")).toBe("missed");
    expect(data.states.size).toBe(1);

    // 同一个格子再问一次走缓存，不重复投影。
    expect(data.cellState(row, "2026-10-15")).toBe("missed");
    expect(data.states.size).toBe(1);
  });

  it("computes one cell set per name period and blanks dates outside it", () => {
    const base = task(0);
    const periods: NamePeriod[] = [
      {
        id: "p1",
        taskId: base.id,
        name: "旧名",
        start: "2020-01-01",
        end: "2026-10-31",
      },
      {
        id: "p2",
        taskId: base.id,
        name: "新名",
        start: "2026-11-01",
        end: null,
      },
    ];
    const renamed: Task = { ...base, name: "新名", namePeriods: periods };

    const data = buildGridData([renamed], new Map(), DEFAULT_SETTINGS, NOW);

    expect(data.groups.voluntary).toHaveLength(2);
    expect(data.groups.voluntary.map((row) => row.name)).toEqual([
      "新名",
      "旧名",
    ]);
    const [current, history] = data.groups.voluntary;
    // 当前段不覆盖 10-15，旧段覆盖；反过来旧段不覆盖 11-02。
    expect(data.cellState(current, "2026-10-15")).toBe("none");
    expect(data.cellState(history, "2026-10-15")).toBe("missed");
    expect(data.cellState(current, "2026-11-02")).toBe("pending");
    expect(data.cellState(history, "2026-11-02")).toBe("none");
  });

  it("uses the earliest interval for a first name period stored with a later start", () => {
    const base = task(0);
    const broken: Task = {
      ...base,
      name: "用go写agent",
      intervals: [
        {
          id: "go-i",
          taskId: base.id,
          start: "2026-12-17",
          end: null,
        },
      ],
      namePeriods: [
        {
          id: "go-p",
          taskId: base.id,
          name: "用go写agent",
          start: "2026-12-31",
          end: null,
        },
      ],
    };
    const now = new Date(2026, 11, 28, 9, 0, 0);

    const data = buildGridData([broken], new Map(), DEFAULT_SETTINGS, now);

    expect(data.groups.voluntary).toHaveLength(1);
    const [row] = data.groups.voluntary;
    expect(data.cellState(row, "2026-12-16")).toBe("none");
    expect(data.cellState(row, "2026-12-17")).toBe("missed");
    expect(data.cellState(row, "2026-12-28")).toBe("pending");
  });
});

describe("cycle schedules in grid cells", () => {
  it("marks only cycle scheduled dates and leaves rest days blank", () => {
    const fitness = {
      id: "fitness",
      name: "健身",
      parentId: null,
      order: 0,
      systemKey: null,
      color: null,
      cycle: {
        anchor: "2026-11-01",
        versions: [{ effectiveFrom: "2026-11-01", days: [["c"], []] }],
      },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    const cycleTask: Task = {
      id: "c",
      name: "深蹲",
      typeId: "fitness",
      category: "voluntary",
      intervals: [
        { id: "c-i", taskId: "c", start: "2026-11-01", end: null, everyDays: 1 },
      ],
      order: 0,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };

    const data = buildGridData(
      [cycleTask],
      new Map(),
      DEFAULT_SETTINGS,
      NOW,
      [fitness as never],
    );
    expect(data.groups.voluntary).toHaveLength(1);
    const row = data.groups.typeGroups.find((group) => group.type?.id === "fitness")?.rows[0];
    expect(row).toBeDefined();
    expect(data.cellState(row as never, "2026-11-01")).toBe("missed");
    expect(data.cellState(row as never, "2026-11-02")).toBe("none");
  });
});
