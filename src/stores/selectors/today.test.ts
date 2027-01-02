import { act, renderHook } from "@testing-library/react";
import { beforeEach, describe, expect, it } from "vitest";

import { checkinKey } from "../../domain/keys";
import type {
  Checkin,
  CheckinStatus,
  Task,
  TaskType,
  Todo,
} from "../../domain/types";
import { DEFAULT_SETTINGS } from "../../domain/types";
import { useCheckinsStore } from "../checkinsStore";
import { useDayStore } from "../dayStore";
import { useSettingsStore } from "../settingsStore";
import { useTasksStore } from "../tasksStore";
import { useTodosStore } from "../todosStore";
import { buildToday, useTodayData } from "./today";

const NOW = new Date(2026, 10, 2, 9, 0, 0);
const TODAY = "2026-11-02";

function task(
  id: string,
  name: string,
  category: "voluntary" | "forced",
  order: number,
  start = "2026-11-01",
  end: string | null = null,
): Task {
  return {
    id,
    name,
    category,
    intervals: [{ id: `i-${id}`, taskId: id, start, end }],
    order,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

function checkin(id: string, status: CheckinStatus): Checkin {
  return {
    id: `c-${id}`,
    taskId: id,
    date: TODAY,
    status,
    value: null,
    note: null,
    updatedAt: "2026-11-02T00:00:00.000Z",
  };
}

function todo(
  id: string,
  dueDate: string | null,
  done = false,
  completedAt = done ? new Date(2026, 10, 2, 9, 0, 0).toISOString() : null,
): Todo {
  return {
    id,
    title: id,
    dueDate,
    done,
    completedAt,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

const tasks = [
  task("v1", "跑步", "voluntary", 1),
  task("v2", "背单词", "voluntary", 0),
  task("f1", "开会", "forced", 2),
  task("old", "已停用", "voluntary", 3, "2026-10-01", "2026-10-31"),
];

const checkins = new Map<string, Checkin>();
checkins.set(checkinKey("v1", TODAY), checkin("v1", "done"));
checkins.set(checkinKey("v2", TODAY), checkin("v2", "skipped"));

describe("buildToday", () => {
  it("reads each applicable checkin once for rows, subtrees and total progress", () => {
    let reads = 0;
    class Counted extends Map<string, Checkin> {
      override get(key: string) { reads++; return super.get(key); }
    }
    const data = buildToday(tasks, new Counted(checkins), DEFAULT_SETTINGS, [], NOW);
    expect(data.progress).toMatchObject({ applicable: 3, skipped: 1, done: 1, pending: 1 });
    expect(reads).toBe(3);
  });

  it("splits applicable tasks by category and keeps order", () => {
    const data = buildToday(tasks, checkins, DEFAULT_SETTINGS, [], NOW);

    expect(data.voluntary.map((row) => row.task.id)).toEqual(["v2", "v1"]);
    expect(data.forced.map((row) => row.task.id)).toEqual(["f1"]);
    expect(data.today).toBe(TODAY);
    expect(data.dateLabel).toContain("11/02");
  });

  it("reads the current interval's deadline and days left", () => {
    const data = buildToday(
      [
        task("future", "未来截止", "voluntary", 0, "2026-11-01", "2026-11-05"),
        task("today", "今天截止", "voluntary", 1, "2026-11-01", TODAY),
        task("open", "一直有效", "voluntary", 2),
      ],
      new Map(),
      DEFAULT_SETTINGS,
      [],
      NOW,
    );

    expect(data.voluntary.map((row) => row.deadline)).toEqual([
      "2026-11-05",
      TODAY,
      null,
    ]);
    expect(data.voluntary.map((row) => row.deadlineDays)).toEqual([3, 0, null]);
  });

  it("counts missed marks in difficulty and type groups without turning them into successes", () => {
    const marked = new Map(checkins);
    marked.set(checkinKey("f1", TODAY), checkin("f1", "missed"));
    const data = buildToday(tasks, marked, { ...DEFAULT_SETTINGS, todaySort: "difficulty" }, [], NOW);
    expect(data.progress).toMatchObject({ done: 1, missed: 1, checkedIn: 2, pending: 0, ratio: 1 });
    expect(data.difficultyGroups?.[0].stat).toEqual({ done: 2, total: 2 });
    expect(data.forcedStat).toEqual({ done: 1, total: 1 });
    expect(data.groups.find((g) => g.type.id === "forced")?.stat).toEqual({ done: 1, total: 1 });
  });

  it("groups by ascending difficulty, defaulting to normal and preserving manual order", () => {
    const data = buildToday(tasks, checkins, {
      ...DEFAULT_SETTINGS, todaySort: "difficulty",
      difficultyOrder: ["v1", "v2"], difficultyLevels: { f1: 1, old: 5 },
    }, [], NOW);
    expect(data.difficultyGroups?.map(({ level, rows, stat }) => [
      level, rows.map((row) => row.task.id), stat,
    ])).toEqual([
      [1, ["f1"], { done: 0, total: 1 }],
      [3, ["v1", "v2"], { done: 1, total: 1 }],
    ]);
  });

  it("excludes skipped tasks from the category denominator", () => {
    const data = buildToday(tasks, checkins, DEFAULT_SETTINGS, [], NOW);

    expect(data.voluntaryStat).toEqual({ done: 1, total: 1 });
    expect(data.forcedStat).toEqual({ done: 0, total: 1 });
    expect(data.todoStat).toEqual({ done: 0, total: 0 });
    expect(data.progress).toMatchObject({
      done: 1,
      pending: 1,
      skipped: 1,
      applicable: 3,
    });
  });

  it("groups overdue and today todos, keeping ones completed today", () => {
    const todos = [
      todo("future", "2026-11-05"),
      todo("done", TODAY, true),
      todo(
        "stale-done",
        "2026-10-30",
        true,
        new Date(2026, 10, 1, 9, 0, 0).toISOString(),
      ),
      todo("today", TODAY),
      todo("overdue", "2026-10-31"),
      todo("no-date", null),
    ];

    const data = buildToday(tasks, checkins, DEFAULT_SETTINGS, todos, NOW);

    expect(data.overdueTodos.map((item) => item.todo.id)).toEqual(["overdue"]);
    expect(data.overdueTodos[0].overdueDays).toBe(2);
    expect(data.todayTodos.map((item) => item.todo.id)).toEqual([
      "done",
      "today",
    ]);
    expect(data.dueTodos.map((item) => item.todo.id)).toEqual([
      "overdue",
      "done",
      "today",
    ]);
    expect(data.todoStat).toEqual({ done: 1, total: 3 });
    expect(data.progress).toMatchObject({
      done: 2,
      pending: 3,
      skipped: 1,
      applicable: 6,
      ratio: 0.4,
    });
  });

  it("groups tasks by a nested type tree and aggregates parent stats", () => {
    const types: TaskType[] = [
      {
        id: "voluntary",
        name: null,
        parentId: null,
        order: 0,
        systemKey: "voluntary",
        color: null,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
      {
        id: "forced",
        name: null,
        parentId: null,
        order: 1,
        systemKey: "forced",
        color: null,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
      {
        id: "health",
        name: "健康",
        parentId: "voluntary",
        order: 0,
        systemKey: null,
        color: "green",
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
      {
        id: "run",
        name: "跑步",
        parentId: "health",
        order: 0,
        systemKey: null,
        color: null,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
    ];
    const nestedTasks: Task[] = [
      { ...task("parent", "体检", "voluntary", 0), typeId: "health" },
      { ...task("child", "晨跑", "voluntary", 1), typeId: "run" },
      task("f1", "开会", "forced", 2),
    ];

    const data = buildToday(
      nestedTasks,
      new Map(),
      DEFAULT_SETTINGS,
      [],
      NOW,
      types,
    );

    expect(data.groups.map((group) => group.type.id)).toEqual([
      "voluntary",
      "health",
      "run",
      "forced",
    ]);
    expect(data.groups.map((group) => group.depth)).toEqual([0, 1, 2, 0]);
    expect(data.groups[0].rows).toHaveLength(0);
    expect(data.groups[0].stat).toEqual({ done: 0, total: 2 });
    expect(data.groups[1].rows.map((row) => row.task.id)).toEqual(["parent"]);
    expect(data.groups[2].rows.map((row) => row.task.id)).toEqual(["child"]);
    expect(data.typeStats.map((item) => item.type.id)).toEqual([
      "voluntary",
      "forced",
    ]);
    expect(data.typeStats[0].stat).toEqual({ done: 0, total: 2 });
  });
});

describe("useTodayData", () => {
  beforeEach(() => {
    useSettingsStore.setState({ settings: DEFAULT_SETTINGS, loaded: true });
    useTasksStore.setState({
      tasks: [task("v1", "跑步", "voluntary", 1)],
      loaded: true,
    });
    useCheckinsStore.setState({ byKey: new Map(), loaded: true });
    useTodosStore.setState({ todos: [], loaded: true });
    useDayStore.setState({ now: new Date(2026, 10, 2, 9, 0, 0) });
  });

  it("follows the day store when the logical day rolls over", () => {
    const { result } = renderHook(() => useTodayData());

    expect(result.current.today).toBe(TODAY);
    expect(result.current.dateLabel).toContain("11/02");
    expect(result.current.voluntary[0].state).toBe("pending");

    act(() => {
      useDayStore
        .getState()
        .sync(new Date(2026, 10, 3, 9, 0, 0), DEFAULT_SETTINGS);
    });

    expect(result.current.today).toBe("2026-11-03");
    expect(result.current.dateLabel).toContain("11/03");
    expect(result.current.voluntary[0].state).toBe("pending");
  });
});

describe("cycle types in today", () => {
  it("shows only tasks scheduled by the active cycle version", () => {
    const cycleType: TaskType = {
      id: "fitness",
      name: "健身",
      parentId: "voluntary",
      order: 1,
      systemKey: null,
      color: null,
      cycle: {
        anchor: "2026-11-01",
        versions: [{ effectiveFrom: "2026-11-01", days: [["c1"], ["c2"], []] }],
      },
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    };
    const types: TaskType[] = [
      { ...cycleType, id: "voluntary", name: null, parentId: null, order: 0, systemKey: "voluntary", cycle: null },
      { ...cycleType, id: "forced", name: null, parentId: null, order: 1, systemKey: "forced", cycle: null },
      cycleType,
    ];
    const cycleTask = (id: string, order: number): Task => ({
      id,
      name: id,
      typeId: "fitness",
      category: "voluntary",
      intervals: [{ id: `i-${id}`, taskId: id, start: "2026-11-01", end: null }],
      order,
      createdAt: "2026-11-01T00:00:00.000Z",
      updatedAt: "2026-11-01T00:00:00.000Z",
    });

    const data = buildToday(
      [cycleTask("c2", 1), cycleTask("c1", 0)],
      new Map(),
      DEFAULT_SETTINGS,
      [],
      NOW,
      types,
    );

    expect(data.voluntary.map((row) => row.task.id)).toEqual(["c2"]);
    expect(data.groups.find((group) => group.type.id === "fitness")?.rows.map((row) => row.task.id)).toEqual(["c2"]);
    expect(data.groups.find((group) => group.type.id === "fitness")?.type.cycle).toBeTruthy();
  });
});
