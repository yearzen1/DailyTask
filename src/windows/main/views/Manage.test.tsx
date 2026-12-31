import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_SETTINGS,
  type CycleSchedule,
  type Interval,
  type Settings,
  type Task,
  type TaskType,
} from "../../../domain/types";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useTaskTypesStore } from "../../../stores/taskTypesStore";
import { useTasksStore } from "../../../stores/tasksStore";
import Manage from "./Manage";

const NOW = new Date(2026, 10, 4, 9, 0, 0);

const updateSettings = vi.fn(async (patch: Partial<Settings>) => {
  useSettingsStore.setState((state) => ({
    settings: { ...state.settings, ...patch },
  }));
});

const createType = vi.fn(async () => type("sleep", "睡眠", null, 9));
const updateType = vi.fn(async () => undefined);
const moveType = vi.fn(async () => undefined);
const removeType = vi.fn(async () => undefined);
const assignType = vi.fn(async () => undefined);

function pointer(type: string, clientX: number) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    button: { value: 0 },
    pointerId: { value: 1 },
  });
  return event;
}

function pointerAt(type: string, clientX: number, clientY: number) {
  const event = new Event(type, { bubbles: true });
  Object.defineProperties(event, {
    clientX: { value: clientX },
    clientY: { value: clientY },
    button: { value: 0 },
    pointerId: { value: 1 },
  });
  return event;
}

function mockRowRect(element: HTMLElement, top: number, height = 34) {
  element.getBoundingClientRect = () =>
    ({
      top,
      bottom: top + height,
      height,
      left: 0,
      right: 0,
      width: 0,
      x: 0,
      y: top,
      toJSON: () => ({}),
    }) as DOMRect;
}

function mockTableWidth(table: HTMLElement, width: number) {
  table.getBoundingClientRect = () =>
    ({
      top: 0,
      bottom: 0,
      height: 0,
      left: 0,
      right: width,
      width,
      x: 0,
      y: 0,
      toJSON: () => ({}),
    }) as DOMRect;
}

function columnWidths(container: HTMLElement): string[] {
  return [...container.querySelectorAll("col")].map(
    (col) => (col as HTMLElement).style.width,
  );
}

function openNewTypeMenu(container: HTMLElement): Element {
  fireEvent.click(container.querySelector("[data-manage-new-type]") as Element);
  const menu = container.querySelector("[data-manage-type-menu]") as Element;
  expect(menu).toBeInTheDocument();
  return menu;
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
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

function withIntervals(taskId: string, change: (task: Task) => Task["intervals"]) {
  useTasksStore.setState({
    tasks: useTasksStore
      .getState()
      .tasks.map((task) =>
        task.id === taskId ? { ...task, intervals: change(task) } : task,
      ),
  });
}

/** 假定时器下多次 await 的写库链不会自己跑完，手动把微任务抽干。 */
async function flushPromises() {
  await act(async () => {
    for (let index = 0; index < 40; index += 1) {
      await Promise.resolve();
    }
  });
}

const discardInterval = vi.fn(async (intervalId: string) => {
  useTasksStore.setState({
    tasks: useTasksStore.getState().tasks.map((task) => ({
      ...task,
      intervals: task.intervals.filter(
        (interval) => interval.id !== intervalId,
      ),
    })),
  });
});

const closeInterval = vi.fn(async (taskId: string, endDate: string) => {
  withIntervals(taskId, (task) =>
    task.intervals.map((interval) =>
      interval.end === null ? { ...interval, end: endDate } : interval,
    ),
  );
});

const appendInterval = vi.fn(
  async (
    taskId: string,
    startDate: string,
    everyDays = 1,
  ): Promise<void> => {
    const interval: Interval = {
      id: `${taskId}-new`,
      taskId,
      start: startDate,
      end: null,
      everyDays,
    };
    withIntervals(taskId, (task) => [...task.intervals, interval]);
  },
);

const update = vi.fn(
  async (
    taskId: string,
    patch: { category?: Task["category"]; typeId?: string; order?: number },
  ) => {
    useTasksStore.setState({
      tasks: useTasksStore
        .getState()
        .tasks.map((task) =>
          task.id === taskId ? { ...task, ...patch } : task,
        ),
    });
  },
);

const rename = vi.fn(async (taskId: string, name: string) => {
  useTasksStore.setState({
    tasks: useTasksStore
      .getState()
      .tasks.map((task) => (task.id === taskId ? { ...task, name } : task)),
  });
});

const updateInterval = vi.fn(
  async (
    intervalId: string,
    patch: { start: string; end: string | null; everyDays?: number },
  ) => {
    useTasksStore.setState({
      tasks: useTasksStore.getState().tasks.map((task) => ({
        ...task,
        intervals: task.intervals.map((interval) =>
          interval.id === intervalId ? { ...interval, ...patch } : interval,
        ),
      })),
    });
  },
);

const remove = vi.fn(async (taskId: string) => {
  useTasksStore.setState({
    tasks: useTasksStore.getState().tasks.filter((task) => task.id !== taskId),
  });
});

const create = vi.fn(
  async (input: {
    name: string;
    typeId?: string;
    category?: Task["category"];
    startDate: string;
    endDate?: string | null;
    everyDays?: number;
  }) => {
    const created: Task = {
      id: "created",
      name: input.name,
      typeId: input.typeId ?? input.category ?? "voluntary",
      category: input.category ?? "voluntary",
      intervals: [
        {
          id: "created-i",
          taskId: "created",
          start: input.startDate,
          end: input.endDate ?? null,
          everyDays: input.everyDays ?? 1,
        },
      ],
      order: 99,
      createdAt: "2026-11-04T00:00:00.000Z",
      updatedAt: "2026-11-04T00:00:00.000Z",
    };
    useTasksStore.setState({
      tasks: [...useTasksStore.getState().tasks, created],
    });
    return created;
  },
);

function makeUniqueCreate() {
  return vi.fn(
    async (input: {
      name: string;
      typeId?: string;
      category?: Task["category"];
      startDate: string;
      endDate?: string | null;
      everyDays?: number;
    }): Promise<Task> => {
      const created: Task = {
        id: `task-${input.name}`,
        name: input.name,
        typeId: input.typeId ?? input.category ?? "voluntary",
        category: input.category ?? "voluntary",
        intervals: [
          {
            id: `interval-${input.name}`,
            taskId: `task-${input.name}`,
            start: input.startDate,
            end: input.endDate ?? null,
            everyDays: input.everyDays ?? 1,
          },
        ],
        order: 50,
        createdAt: "2026-11-04T00:00:00.000Z",
        updatedAt: "2026-11-04T00:00:00.000Z",
      };
      useTasksStore.setState({
        tasks: [...useTasksStore.getState().tasks, created],
      });
      return created;
    },
  );
}

function task(
  id: string,
  name: string,
  typeId: Task["typeId"],
  order: number,
  intervals: { start: string; end: string | null; everyDays?: number }[],
): Task {
  return {
    id,
    name,
    typeId,
    category: typeId === "work" ? "forced" : "voluntary",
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

describe("Manage", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);
    create.mockClear();
    closeInterval.mockClear();
    appendInterval.mockClear();
    update.mockClear();
    rename.mockClear();
    updateInterval.mockClear();
    remove.mockClear();
    discardInterval.mockClear();
    updateSettings.mockClear();
    createType.mockClear();
    updateType.mockClear();
    moveType.mockClear();
    removeType.mockClear();
    assignType.mockClear();

    useSettingsStore.setState({
      settings: DEFAULT_SETTINGS,
      loaded: true,
      update: updateSettings,
    });
    useTaskTypesStore.setState({
      types: [
        type("voluntary", null, null, 0, "voluntary"),
        type("forced", null, null, 1, "forced"),
        type("health", "健康", "voluntary", 2),
        type("cardio", "有氧", "health", 0),
        type("work", "工作", "forced", 3),
        type("reading", "阅读类型", "forced", 4),
      ],
      loaded: true,
      create: createType,
      update: updateType,
      move: moveType,
      remove: removeType,
    });
    useTasksStore.setState({
      loaded: true,
      create,
      closeInterval,
      appendInterval,
      update,
      rename,
      updateInterval,
      remove,
      discardInterval,
      assignType,
      tasks: [
        task("t1", "晨跑", "cardio", 0, [
          { start: "2026-09-01", end: "2026-10-01" },
          { start: "2026-10-16", end: null },
        ]),
        task("t2", "开会", "work", 1, [{ start: "2026-10-01", end: null }]),
        task("t3", "跳绳", "voluntary", 2, [
          { start: "2026-09-01", end: "2026-10-01" },
        ]),
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  function renderSortableTasks() {
    const reorder = vi.fn(async (ids: string[]) => {
      useTasksStore.setState(({ tasks }) => ({
        tasks: tasks.map((item) => ({ ...item, order: ids.indexOf(item.id) })),
      }));
    });
    useTasksStore.setState(({ tasks }) => ({
      reorder,
      tasks: [...tasks, task("t4", "游泳", "cardio", 3, [
        { start: "2026-10-01", end: null },
      ])],
    }));
    render(<Manage />);
    const handle = screen.getByRole("button", { name: /晨跑.*Alt/ });
    const target = screen.getByText("游泳").closest("tr")!;
    mockRowRect(target, 100);
    return { handle, target, reorder };
  }

  it("previews and commits a task drop while preserving other and disabled slots", () => {
    const { handle, target, reorder } = renderSortableTasks();
    fireEvent.dragStart(handle, { dataTransfer: { setData: vi.fn() } });
    fireEvent(target, new MouseEvent("dragover", { bubbles: true, clientY: 132 }));
    expect(target).toHaveAttribute("data-task-drop", "after");
    expect(reorder).not.toHaveBeenCalled();
    fireEvent(target, new MouseEvent("drop", { bubbles: true, clientY: 132 }));
    expect(reorder).toHaveBeenCalledWith(["t4", "t2", "t3", "t1"]);
    expect(target).not.toHaveAttribute("data-task-drop");
    expect(target.nextElementSibling).toHaveTextContent("晨跑");
  });

  it("ignores cross-type, unchanged and cancelled drops", () => {
    const { handle, target, reorder } = renderSortableTasks();
    for (const row of [screen.getByText("开会"), target]) {
      fireEvent.dragStart(handle, { dataTransfer: { setData: vi.fn() } });
      fireEvent(row, new MouseEvent("drop", { bubbles: true, clientY: 101 }));
      fireEvent.dragEnd(handle);
    }
    fireEvent.dragStart(handle, { dataTransfer: { setData: vi.fn() } });
    fireEvent(target, new MouseEvent("dragover", { bubbles: true, clientY: 132 }));
    fireEvent.dragEnd(handle);
    expect(target).not.toHaveAttribute("data-task-drop");
    expect(reorder).not.toHaveBeenCalled();
  });

  it("moves tasks with Alt+arrows within group boundaries", () => {
    const { handle, reorder } = renderSortableTasks();
    fireEvent.keyDown(handle, { altKey: true, key: "ArrowUp" });
    expect(reorder).not.toHaveBeenCalled();
    fireEvent.keyDown(handle, { altKey: true, key: "ArrowDown" });
    expect(reorder).toHaveBeenCalledWith(["t4", "t2", "t3", "t1"]);
    fireEvent.keyDown(handle, { altKey: true, key: "ArrowUp" });
    expect(reorder).toHaveBeenLastCalledWith(["t1", "t2", "t3", "t4"]);
  });

  it("assigns levels across types, ignores disabled tasks and undoes the batch", () => {
    render(<Manage />);
    fireEvent.click(screen.getByRole("button", { name: "难度排序" }));
    fireEvent.click(screen.getByLabelText("选择 晨跑"));
    fireEvent.click(screen.getByLabelText("选择 开会"), { shiftKey: true });
    fireEvent.click(screen.getByRole("button", { name: "非常困难" }));
    expect(updateSettings).toHaveBeenCalledWith({ difficultyLevels: { t1: 5, t2: 5 } });
    fireEvent.keyDown(document.activeElement ?? document.body, { key: "z", ctrlKey: true });
    expect(updateSettings).toHaveBeenLastCalledWith({ difficultyLevels: {} });
    fireEvent.change(screen.getByLabelText("按类型选择"), { target: { value: "work" } });
    fireEvent.click(screen.getByRole("button", { name: "简单" }));
    expect(updateSettings).toHaveBeenLastCalledWith({ difficultyLevels: { t2: 2 } });
    expect(document.querySelector("ol li")).toHaveTextContent("开会");
  });

  it("moves selected tasks together within their level and restores the previous position", () => {
    useTasksStore.setState({ tasks: ["a", "b", "c", "d", "e"].map((id, i) =>
      task(id, id, "work", i, [{ start: "2026-09-01", end: null }]),
    ) });
    useSettingsStore.setState({ settings: {
      ...DEFAULT_SETTINGS, difficultyLevels: { a: 1 }, difficultyOrder: ["a", "b", "c", "d", "e"],
    } });
    const { container } = render(<Manage />);
    fireEvent.click(screen.getByRole("button", { name: "难度排序" }));
    const ids = () => [...container.querySelectorAll<HTMLElement>("ol li")].map((row) => row.dataset.taskId);
    expect(screen.getByRole("button", { name: "置顶" })).toBeDisabled();
    fireEvent.click(screen.getByLabelText("选择 c"));
    fireEvent.click(screen.getByLabelText("选择 e"));
    const rows = [...container.querySelectorAll<HTMLLIElement>("ol li")];
    rows.forEach((row, i) => mockRowRect(row, i * 40, 40));
    const handle = rows[4].querySelector("button")!;
    fireEvent(handle, pointerAt("pointerdown", 10, 180));
    fireEvent(handle, pointerAt("pointermove", 10, 2));
    fireEvent(handle, pointerAt("pointerup", 10, 2));
    expect(ids()).toEqual(["a", "c", "e", "b", "d"]);
    fireEvent.change(screen.getByLabelText("同级内位置"), { target: { value: "2" } });
    fireEvent.click(screen.getByRole("button", { name: "移至" }));
    expect(ids()).toEqual(["a", "b", "c", "e", "d"]);
    fireEvent.click(screen.getByRole("button", { name: "撤销" }));
    expect(ids()).toEqual(["a", "c", "e", "b", "d"]);
    fireEvent.click(screen.getByLabelText("选择 a"));
    expect(screen.getByRole("button", { name: "置底" })).toBeDisabled();
  });

  it("ranks across types on release, supports keyboard moves and cancellation", () => {
    useSettingsStore.setState({
      settings: { ...DEFAULT_SETTINGS, difficultyOrder: ["t3", "t1", "t2"] },
    });
    const { container } = render(<Manage />);
    fireEvent.click(screen.getByRole("button", { name: "难度排序" }));
    const list = container.querySelector("ol")!;
    const items = [...list.querySelectorAll("li")];
    expect(items.map((item) => item.dataset.taskId)).toEqual(["t1", "t2"]);
    items.forEach((item, i) => mockRowRect(item, i * 40, 40));
    const handle = items[1].querySelector("button")!;
    updateSettings.mockClear();
    fireEvent(handle, pointerAt("pointerdown", 10, 60));
    fireEvent(handle, pointerAt("pointermove", 10, 2));
    fireEvent(handle, pointerAt("pointercancel", 10, 2));
    expect(updateSettings).not.toHaveBeenCalled();
    fireEvent(handle, pointerAt("pointerdown", 10, 60));
    fireEvent(handle, pointerAt("pointermove", 10, 2));
    fireEvent(handle, pointerAt("pointerup", 10, 2));
    expect(list.firstElementChild).toBe(items[1]);
    expect(updateSettings).toHaveBeenCalledWith({
      difficultyOrder: ["t2", "t1"],
    });
    fireEvent.keyDown(handle, { key: "ArrowDown", altKey: true });
    expect(list.children[1]).toBe(items[1]);
  });

  it("renders type group headers in tree order with tasks underneath", () => {
    const { container } = render(<Manage />);

    const headers = [
      ...container.querySelectorAll("[data-manage-group-header]"),
    ].map((element) => element.getAttribute("data-manage-group-header"));
    expect(headers).toEqual([
      "voluntary",
      "health",
      "cardio",
      "forced",
      "work",
      "reading",
    ]);
    expect(container.querySelector("header")).toHaveTextContent("3 个任务");

    expect(
      container.querySelector('[data-manage-group-header="voluntary"]'),
    ).toHaveTextContent("自愿");
    expect(
      container.querySelector('[data-manage-group-header="cardio"]'),
    ).toHaveTextContent("1");

    const running = container.querySelector(
      '[data-manage-row="t1"]',
    ) as HTMLElement;
    expect(running).toHaveTextContent("晨跑");
    expect(running).toHaveTextContent("10/16");
    expect(running).toHaveTextContent("进行中");
    expect(running).toHaveTextContent("2 段");
    expect(running).not.toHaveTextContent("有氧");

    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).toHaveTextContent("开会");
    expect(
      container.querySelector('[data-manage-row="t3"]'),
    ).not.toBeInTheDocument();
  });

  it("indents nested groups by depth", () => {
    const { container } = render(<Manage />);

    expect(
      container
        .querySelector('[data-manage-group-header="voluntary"] [data-group-label]')
        ?.getAttribute("style"),
    ).toContain("padding-left: 12px");
    expect(
      container
        .querySelector('[data-manage-group-header="health"] [data-group-label]')
        ?.getAttribute("style"),
    ).toContain("padding-left: 28px");
    expect(
      container
        .querySelector('[data-manage-group-header="cardio"] [data-group-label]')
        ?.getAttribute("style"),
    ).toContain("padding-left: 44px");
  });

  it("shows a placeholder only for empty leaf types", () => {
    const { container } = render(<Manage />);

    const placeholders = container.querySelectorAll("[data-group-empty]");
    expect([...placeholders].map((row) => row.getAttribute("data-group-empty")))
      .toEqual(["reading"]);
    expect(placeholders[0]).toHaveTextContent("暂无任务");

    expect(
      container.querySelector('[data-group-empty="health"]'),
    ).not.toBeInTheDocument();
  });

  it("wraps a long task name and lets the row grow", () => {
    const longName = "这是一个非常长的任务名称用于验证任务管理表格换行";
    useTasksStore.setState({
      tasks: useTasksStore
        .getState()
        .tasks.map((item) =>
          item.id === "t1" ? { ...item, name: longName } : item,
        ),
    });

    render(<Manage />);
    const name = screen.getByText(longName);
    expect(name).toHaveClass("wrap-anywhere");
    expect(name).not.toHaveClass("truncate");

    const cell = name.closest("td") as HTMLElement;
    expect(cell).toHaveClass("py-2");
    expect(cell).not.toHaveClass("h-[38px]");
  });

  it("collapses a group and hides its descendants", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-collapse="health"]') as Element,
    );

    expect(
      container.querySelector('[data-manage-group-header="health"]'),
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-manage-group-header="cardio"]'),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-manage-row="t1"]'),
    ).not.toBeInTheDocument();

    fireEvent.click(
      container.querySelector('[data-group-collapse="health"]') as Element,
    );
    expect(
      container.querySelector('[data-manage-row="t1"]'),
    ).toBeInTheDocument();
  });

  it("collapses a leaf type and hides its own tasks", () => {
    const { container } = render(<Manage />);
    const toggle = container.querySelector(
      '[data-group-collapse="work"]',
    ) as HTMLElement;

    expect(toggle).toBeEnabled();
    fireEvent.click(toggle);
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-manage-group-header="work"]'),
    ).toBeInTheDocument();

    fireEvent.click(toggle);
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).toBeInTheDocument();
  });

  it("hides the empty placeholder when an empty leaf is collapsed", () => {
    const { container } = render(<Manage />);

    expect(
      container.querySelector('[data-group-empty="reading"]'),
    ).toBeInTheDocument();
    fireEvent.click(
      container.querySelector('[data-group-collapse="reading"]') as Element,
    );
    expect(
      container.querySelector('[data-group-empty="reading"]'),
    ).not.toBeInTheDocument();
  });

  it("gives every collapse button a larger hit area", () => {
    const { container } = render(<Manage />);

    for (const typeId of ["voluntary", "work"]) {
      const toggle = container.querySelector(
        `[data-group-collapse="${typeId}"]`,
      ) as HTMLElement;
      expect(toggle).toHaveClass("size-6");
      expect(toggle).toHaveClass("text-xs");
      expect(toggle).not.toHaveClass("invisible");
    }
  });

  it("folds retired tasks into a collapsed group at the bottom", () => {
    const { container } = render(<Manage />);

    const group = container.querySelector(
      '[data-manage-group="disabled"]',
    ) as HTMLElement;
    const toggle = group.querySelector("[data-disabled-toggle]") as HTMLElement;
    expect(group).toHaveTextContent("已停用");
    expect(group.querySelector("[data-group-count]")).toHaveTextContent("1");
    expect(toggle).toHaveAttribute("aria-expanded", "false");

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "true");

    const retired = container.querySelector(
      '[data-manage-row="t3"]',
    ) as HTMLElement;
    expect(retired).toHaveAttribute("data-status", "disabled");
    expect(retired).toHaveTextContent("已停用");
    expect(retired).toHaveTextContent("10/01");
    expect(container.querySelectorAll("[data-manage-row]")).toHaveLength(3);

    fireEvent.click(toggle);
    expect(toggle).toHaveAttribute("aria-expanded", "false");
    expect(container.querySelectorAll("[data-manage-row]")).toHaveLength(2);
  });

  it("shows every type group when there are no tasks", () => {
    useTasksStore.setState({ tasks: [], loaded: true });

    const { container } = render(<Manage />);

    expect(container.querySelector("[data-manage-empty]")).not.toBeInTheDocument();
    expect(
      container.querySelectorAll("[data-manage-group-header]"),
    ).toHaveLength(6);
    expect(container.querySelectorAll("[data-group-empty]")).toHaveLength(3);
  });

  it("toggles a group by clicking its header row", () => {
    const { container } = render(<Manage />);

    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).toBeInTheDocument();

    fireEvent.click(
      container.querySelector('[data-manage-group-header="work"]') as Element,
    );
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).not.toBeInTheDocument();

    fireEvent.click(
      container.querySelector('[data-manage-group-header="work"]') as Element,
    );
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).toBeInTheDocument();
  });

  it("flips the group menu above the trigger and fits it on resize", () => {
    const { container } = render(<Manage />);
    const button = container.querySelector('[data-group-menu="work"]')!;
    let triggerRect = new DOMRect(370, 300, 30, 24);
    const original = HTMLElement.prototype.getBoundingClientRect;
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockImplementation(function (this: HTMLElement) {
        if (this === button) return triggerRect;
        if (this.hasAttribute("data-group-menu-panel")) return new DOMRect(0, 0, 190, 200);
        return original.call(this);
      });
    try {
      vi.stubGlobal("innerWidth", 400);
      vi.stubGlobal("innerHeight", 350);
      fireEvent.click(button);
      const panel = screen.getByRole("menu", { name: "类型操作" });
      expect(panel).toHaveStyle({ top: "96px", left: "202px" });

      vi.stubGlobal("innerHeight", 600);
      fireEvent.resize(window);
      expect(panel).toHaveStyle({ top: "328px" });

      triggerRect = new DOMRect(0, 120, 30, 24);
      vi.stubGlobal("innerHeight", 240);
      fireEvent.resize(window);
      expect(panel).toHaveStyle({ top: "8px", left: "8px", maxHeight: "108px" });
      expect(panel).toHaveClass("overflow-y-auto");
    } finally {
      bounds.mockRestore();
      vi.unstubAllGlobals();
    }
  });

  it("keeps the group open when opening its menu", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-menu="work"]') as Element,
    );

    expect(screen.getByRole("menu", { name: "类型操作" })).toBeInTheDocument();
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).toBeInTheDocument();
  });

  it("defaults a new task to the first type", () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new]") as Element);

    expect(container.querySelector('[data-type-picker="new"]')).toHaveValue(
      "voluntary",
    );
  });

  it("creates a top-level type from the header type menu", () => {
    const { container } = render(<Manage />);

    const menu = openNewTypeMenu(container);
    fireEvent.click(
      menu.querySelector("[data-manage-new-type-option]") as Element,
    );
    expect(screen.getByRole("dialog", { name: "新建类型" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("类型名称"), {
      target: { value: "睡眠" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建" }));

    expect(createType).toHaveBeenCalledWith(
      expect.objectContaining({ name: "睡眠", parentId: null }),
    );
  });

  it("closes the header type menu with Escape", () => {
    const { container } = render(<Manage />);

    openNewTypeMenu(container);
    expect(container.querySelector("[data-manage-type-menu]")).toHaveStyle({
      top: "8px", left: "8px",
    });
    fireEvent.keyDown(window, { key: "Escape" });

    expect(
      container.querySelector("[data-manage-type-menu]"),
    ).not.toBeInTheDocument();
  });

  it("opens the group menu to edit a type", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-menu="health"]') as Element,
    );
    expect(screen.getByRole("menu", { name: "类型操作" })).toBeInTheDocument();

    fireEvent.click(
      container.querySelector('[data-group-action="edit"]') as Element,
    );
    const dialog = screen.getByRole("dialog", { name: "编辑「健康」" });
    fireEvent.change(within(dialog).getByLabelText("类型名称"), {
      target: { value: "体魄" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "保存" }));

    expect(updateType).toHaveBeenCalledWith("health", {
      name: "体魄",
      parentId: "voluntary",
      color: null,
    });
  });

  it("creates a child type under the current group", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-menu="forced"]') as Element,
    );
    fireEvent.click(
      container.querySelector('[data-group-action="add-child"]') as Element,
    );

    const dialog = screen.getByRole("dialog", { name: "新建类型" });
    expect(within(dialog).getByLabelText("上级类型")).toHaveValue("forced");

    fireEvent.change(within(dialog).getByLabelText("类型名称"), {
      target: { value: "睡眠" },
    });
    fireEvent.click(within(dialog).getByRole("button", { name: "创建" }));

    expect(createType).toHaveBeenCalledWith(
      expect.objectContaining({ name: "睡眠", parentId: "forced" }),
    );
  });

  it("deletes an empty type only after confirmation", async () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-menu="reading"]') as Element,
    );
    fireEvent.click(
      container.querySelector('[data-group-action="delete"]') as Element,
    );

    const dialog = screen.getByRole("dialog", { name: "删除「阅读类型」" });
    await act(async () => {
      fireEvent.click(
        within(dialog).getByRole("button", { name: "确认删除" }),
      );
    });

    expect(removeType).toHaveBeenCalledWith("reading", expect.anything());
  });

  it("moves existing tasks into a type from the menu", async () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-menu="work"]') as Element,
    );
    fireEvent.click(
      container.querySelector('[data-group-action="add-tasks"]') as Element,
    );

    const dialog = screen.getByRole("dialog", { name: "添加任务到「工作」" });
    expect(within(dialog).queryByText("开会")).not.toBeInTheDocument();
    expect(within(dialog).queryByText("跳绳")).not.toBeInTheDocument();
    expect(within(dialog).getByText("晨跑")).toBeInTheDocument();

    fireEvent.click(
      dialog.querySelector('[data-assign-task="t1"] input') as Element,
    );
    await act(async () => {
      fireEvent.click(dialog.querySelector("[data-assign-submit]") as Element);
    });

    expect(assignType).toHaveBeenCalledWith(["t1"], "work");
  });

  it("moves selected direct tasks out to another type", async () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector('[data-group-menu="work"]') as Element,
    );
    fireEvent.click(
      container.querySelector('[data-group-action="move-out"]') as Element,
    );

    const dialog = screen.getByRole("dialog", { name: "移出「工作」的任务" });
    const select = dialog.querySelector(
      '[data-type-picker="move-out"]',
    ) as HTMLSelectElement;
    expect(Array.from(select.options).map((option) => option.value)).not.toContain(
      "work",
    );

    fireEvent.click(
      dialog.querySelector('[data-move-out-task-check="t2"]') as Element,
    );
    fireEvent.change(select, { target: { value: "forced" } });
    await act(async () => {
      fireEvent.click(
        dialog.querySelector("[data-move-out-submit]") as Element,
      );
    });

    expect(assignType).toHaveBeenCalledWith(["t2"], "forced");
  });

  it("moves a type after a long press and drag", () => {
    const { container } = render(<Manage />);
    const source = container.querySelector(
      '[data-manage-group-header="health"]',
    ) as HTMLElement;
    const target = container.querySelector(
      '[data-manage-group-header="work"]',
    ) as HTMLElement;
    mockRowRect(target, 100);

    fireEvent(source, pointerAt("pointerdown", 10, 10));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    expect(source).toHaveAttribute("data-armed");

    fireEvent(source, pointerAt("pointermove", 10, 117));
    expect(target).toHaveAttribute("data-drop-position", "inside");

    fireEvent(source, pointerAt("pointerup", 10, 117));

    expect(moveType).toHaveBeenCalledWith("health", "work", 0);
  });

  it("does not drag or fold when moving before the long press", () => {
    const { container } = render(<Manage />);
    const source = container.querySelector(
      '[data-manage-group-header="health"]',
    ) as HTMLElement;
    const target = container.querySelector(
      '[data-manage-group-header="work"]',
    ) as HTMLElement;
    mockRowRect(target, 100);

    fireEvent(source, pointerAt("pointerdown", 10, 10));
    fireEvent(source, pointerAt("pointermove", 10, 117));
    fireEvent(source, pointerAt("pointerup", 10, 117));
    fireEvent.click(source);

    expect(moveType).not.toHaveBeenCalled();
    expect(
      container.querySelector('[data-manage-group-header="cardio"]'),
    ).toBeInTheDocument();
  });

  it("folds after a long press released in place", () => {
    const { container } = render(<Manage />);
    const header = container.querySelector(
      '[data-manage-group-header="work"]',
    ) as HTMLElement;

    fireEvent(header, pointerAt("pointerdown", 10, 10));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent(header, pointerAt("pointerup", 10, 10));
    fireEvent.click(header);

    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).not.toBeInTheDocument();
  });

  it("does not fold when the long press turned into a drag", () => {
    const { container } = render(<Manage />);
    const source = container.querySelector(
      '[data-manage-group-header="health"]',
    ) as HTMLElement;
    const target = container.querySelector(
      '[data-manage-group-header="work"]',
    ) as HTMLElement;
    mockRowRect(target, 100);

    fireEvent(source, pointerAt("pointerdown", 10, 10));
    act(() => {
      vi.advanceTimersByTime(300);
    });
    fireEvent(source, pointerAt("pointermove", 10, 117));
    fireEvent(source, pointerAt("pointerup", 10, 117));
    fireEvent.click(source);

    expect(moveType).toHaveBeenCalled();
    expect(
      container.querySelector('[data-manage-group-header="cardio"]'),
    ).toBeInTheDocument();
  });

  it("creates a task with today as the default start date", async () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new]") as Element);
    expect(screen.getByRole("dialog", { name: "新建任务" })).toBeInTheDocument();
    expect(container.querySelector("[data-new-start]")).toHaveValue(
      "2026-11-04",
    );

    fireEvent.change(container.querySelector("[data-new-name]") as Element, {
      target: { value: "阅读" },
    });
    fireEvent.change(
      container.querySelector('[data-type-picker="new"]') as Element,
      { target: { value: "forced" } },
    );
    fireEvent.click(container.querySelector("[data-new-submit]") as Element);

    expect(create).toHaveBeenCalledWith({
      name: "阅读",
      typeId: "forced",
      startDate: "2026-11-04",
      endDate: null,
      everyDays: 1,
    });
    expect(
      container.querySelector('[data-manage-row="created"]'),
    ).toBeInTheDocument();
    await flushPromises();
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
  });

  it("creates a task with an optional deadline", () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new]") as Element);
    fireEvent.change(container.querySelector("[data-new-name]") as Element, {
      target: { value: "阅读" },
    });
    fireEvent.change(container.querySelector("[data-new-end]") as Element, {
      target: { value: "2026-11-30" },
    });
    fireEvent.click(container.querySelector("[data-new-submit]") as Element);

    expect(create).toHaveBeenCalledWith({
      name: "阅读",
      typeId: "voluntary",
      startDate: "2026-11-04",
      endDate: "2026-11-30",
      everyDays: 1,
    });
  });

  it("rejects a deadline earlier than the start date", () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new]") as Element);
    fireEvent.change(container.querySelector("[data-new-name]") as Element, {
      target: { value: "阅读" },
    });
    fireEvent.change(container.querySelector("[data-new-end]") as Element, {
      target: { value: "2026-11-01" },
    });

    expect(screen.getByText("截止日期不能早于启用日期")).toBeInTheDocument();
    expect(container.querySelector("[data-new-submit]")).toBeDisabled();
  });

  it("creates and edits a task with an every-N-days interval", () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new]") as Element);
    fireEvent.change(container.querySelector("[data-new-name]") as Element, {
      target: { value: "健身" },
    });
    fireEvent.change(
      container.querySelector('[data-every-days="new"]') as Element,
      { target: { value: "3" } },
    );
    fireEvent.click(container.querySelector("[data-new-submit]") as Element);

    expect(create).toHaveBeenCalledWith({
      name: "健身",
      typeId: "voluntary",
      startDate: "2026-11-04",
      endDate: null,
      everyDays: 3,
    });
    expect(
      container.querySelector('[data-manage-row="created"]'),
    ).toHaveTextContent("每 3 天");

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t1"] [data-manage-action="edit"]',
      ) as Element,
    );
    expect(container.querySelector('[data-every-days="edit"]')).toHaveValue(1);
    fireEvent.change(
      container.querySelector('[data-every-days="edit"]') as Element,
      { target: { value: "2" } },
    );
    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);

    expect(updateInterval).toHaveBeenCalledWith("t1-1", {
      start: "2026-10-16",
      end: null,
      everyDays: 2,
    });
  });

  it("creates a cycle type from day cards", async () => {
    const cycleTypeCreate = vi.fn(
      async (input: {
        name: string;
        parentId?: string | null;
        color?: TaskType["color"];
        cycle?: CycleSchedule | null;
      }): Promise<TaskType> => {
        const created: TaskType = {
          ...type("cycle-fitness", "健身", input.parentId ?? null, 10),
          cycle: input.cycle ?? null,
        };
        useTaskTypesStore.setState({
          types: [...useTaskTypesStore.getState().types, created],
        });
        return created;
      },
    );
    const cycleAssign = vi.fn(async (ids: string[], typeId: string) => {
      const set = new Set(ids);
      useTasksStore.setState({
        tasks: useTasksStore
          .getState()
          .tasks.map((item) =>
            set.has(item.id) ? { ...item, typeId } : item,
          ),
      });
    });
    const uniqueCreate = makeUniqueCreate();
    useTaskTypesStore.setState({ create: cycleTypeCreate });
    useTasksStore.setState({ create: uniqueCreate, assignType: cycleAssign });

    const { container } = render(<Manage />);
    const typeMenu = openNewTypeMenu(container);
    fireEvent.click(
      typeMenu.querySelector("[data-manage-new-cycle]") as Element,
    );
    expect(
      screen.getByRole("dialog", { name: "新建循环类型" }),
    ).toBeInTheDocument();

    fireEvent.change(container.querySelector("[data-cycle-name]") as Element, {
      target: { value: "健身" },
    });
    fireEvent.change(container.querySelector("[data-cycle-parent]") as Element, {
      target: { value: "health" },
    });
    fireEvent.click(
      container.querySelector("[data-cycle-add-task='0']") as Element,
    );
    fireEvent.change(
      container.querySelector("[data-cycle-new-input='0']") as Element,
      { target: { value: "深蹲" } },
    );
    fireEvent.click(
      container.querySelector("[data-cycle-add-new='0']") as Element,
    );
    expect(container.querySelector("[data-cycle-preview]")).toHaveTextContent(
      "深蹲",
    );

    fireEvent.click(container.querySelector("[data-cycle-add-day]") as Element);
    fireEvent.click(
      container.querySelector("[data-cycle-add-task='1']") as Element,
    );
    fireEvent.click(
      container.querySelector(
        "[data-cycle-existing-option='t1']",
      ) as Element,
    );
    fireEvent.click(
      container.querySelector("[data-cycle-add-selected='1']") as Element,
    );
    fireEvent.click(container.querySelector("[data-cycle-add-day]") as Element);
    expect(container.querySelector("[data-cycle-preview]")).toHaveTextContent(
      "休息日",
    );

    fireEvent.click(container.querySelector("[data-cycle-submit]") as Element);
    await flushPromises();

    expect(uniqueCreate).toHaveBeenCalledWith({
      name: "深蹲",
      typeId: "health",
      startDate: "2026-11-04",
      endDate: null,
      everyDays: 1,
    });
    expect(cycleTypeCreate).toHaveBeenCalledWith({
      name: "健身",
      parentId: "health",
      color: expect.any(String),
      cycle: {
        anchor: "2026-11-04",
        versions: [
          {
            effectiveFrom: "2026-11-04",
            days: [["task-深蹲"], ["t1"], []],
          },
        ],
      },
    });
    expect(cycleAssign).toHaveBeenCalledWith(
      expect.arrayContaining(["task-深蹲", "t1"]),
      "cycle-fitness",
    );
  });

  it("edits a cycle from tomorrow and keeps rest days", async () => {
    const cycle: CycleSchedule = {
      anchor: "2026-11-04",
      versions: [
        { effectiveFrom: "2026-11-04", days: [["ra"], ["rb"]] },
      ],
    };
    useTaskTypesStore.setState((state) => ({
      types: [
        ...state.types,
        {
          ...type("fitness", "健身", "health", 10),
          cycle,
        },
      ],
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "fitness", 10, [
          { start: "2026-11-04", end: null },
        ]),
        task("rb", "卧推", "fitness", 11, [
          { start: "2026-11-04", end: null },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    const badge = container.querySelector(
      '[data-cycle-badge="fitness"]',
    ) as Element;
    expect(badge).toHaveTextContent("第 1/2 天 · 深蹲");
    expect(badge).not.toHaveTextContent("循环 · 2 天");
    expect(
      container.querySelector('[data-cycle-edit="fitness"]'),
    ).not.toBeInTheDocument();
    fireEvent.click(badge);

    expect(
      screen.getByRole("dialog", { name: "编辑循环" }),
    ).toBeInTheDocument();
    expect(container.querySelector("[data-cycle-effective]")).toHaveTextContent(
      "从明天 11/05 起生效",
    );
    expect(container.querySelector("[data-cycle-preview]")).toHaveTextContent(
      "深蹲",
    );

    fireEvent.click(
      container.querySelector(
        '[data-cycle-day="1"] [data-cycle-remove-action]',
      ) as Element,
    );
    fireEvent.click(container.querySelector("[data-cycle-submit]") as Element);
    await flushPromises();

    expect(updateType).toHaveBeenCalledWith("fitness", {
      cycle: {
        anchor: "2026-11-04",
        versions: [
          { effectiveFrom: "2026-11-04", days: [["ra"], ["rb"]] },
          { effectiveFrom: "2026-11-05", days: [["ra"], []] },
        ],
      },
    });
    expect(assignType).toHaveBeenCalledWith(["rb"], "health");
    expect(
      screen.queryByRole("dialog", { name: "编辑循环" }),
    ).not.toBeInTheDocument();
  });

  it("hides child and add-task actions in a cycle type menu", () => {
    const cycle: CycleSchedule = {
      anchor: "2026-11-04",
      versions: [{ effectiveFrom: "2026-11-04", days: [["ra"]] }],
    };
    useTaskTypesStore.setState((state) => ({
      types: [
        ...state.types,
        { ...type("fitness", "健身", "health", 10), cycle },
      ],
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "fitness", 10, [
          { start: "2026-11-04", end: null },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector('[data-group-menu="fitness"]') as Element,
    );
    expect(
      container.querySelector('[data-group-action="edit-cycle"]'),
    ).toBeInTheDocument();
    expect(
      container.querySelector('[data-group-action="add-child"]'),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-group-action="add-tasks"]'),
    ).not.toBeInTheDocument();
  });

  it("validates duplicate names and allows rest days in the cycle editor", () => {
    const { container } = render(<Manage />);
    const typeMenu = openNewTypeMenu(container);
    fireEvent.click(
      typeMenu.querySelector("[data-manage-new-cycle]") as Element,
    );
    const submit = container.querySelector(
      "[data-cycle-submit]",
    ) as HTMLButtonElement;
    expect(submit).toBeDisabled();
    expect(container.querySelector("[data-cycle-error]")).not.toBeInTheDocument();

    fireEvent.change(container.querySelector("[data-cycle-name]") as Element, {
      target: { value: "健身" },
    });
    fireEvent.click(
      container.querySelector("[data-cycle-add-task='0']") as Element,
    );
    fireEvent.change(
      container.querySelector("[data-cycle-new-input='0']") as Element,
      { target: { value: "深蹲" } },
    );
    fireEvent.click(
      container.querySelector("[data-cycle-add-new='0']") as Element,
    );
    expect(submit).not.toBeDisabled();

    fireEvent.click(container.querySelector("[data-cycle-add-day]") as Element);
    fireEvent.click(
      container.querySelector("[data-cycle-add-task='1']") as Element,
    );
    fireEvent.change(
      container.querySelector("[data-cycle-new-input='1']") as Element,
      { target: { value: " 深蹲 " } },
    );
    fireEvent.click(
      container.querySelector("[data-cycle-add-new='1']") as Element,
    );
    expect(container.querySelector("[data-cycle-error]")).toHaveTextContent(
      "任务名称不能重复",
    );
    expect(submit).toBeDisabled();
  });

  it("adds multiple existing tasks to one day at once", () => {
    const { container } = render(<Manage />);
    const typeMenu = openNewTypeMenu(container);
    fireEvent.click(
      typeMenu.querySelector("[data-manage-new-cycle]") as Element,
    );
    fireEvent.change(container.querySelector("[data-cycle-name]") as Element, {
      target: { value: "健身" },
    });
    fireEvent.click(
      container.querySelector("[data-cycle-add-task='0']") as Element,
    );
    fireEvent.click(
      container.querySelector("[data-cycle-existing-option='t1']") as Element,
    );
    fireEvent.click(
      container.querySelector("[data-cycle-existing-option='t2']") as Element,
    );
    fireEvent.click(
      container.querySelector("[data-cycle-add-selected='0']") as Element,
    );

    const day = container.querySelector("[data-cycle-day='0']") as HTMLElement;
    expect(day).toHaveTextContent("第 1 天 · 2 个任务");
    expect(day).toHaveTextContent("晨跑");
    expect(day).toHaveTextContent("开会");
    expect(container.querySelector("[data-cycle-preview]")).toHaveTextContent(
      "晨跑 + 开会",
    );
    expect(
      container.querySelector("[data-cycle-submit]"),
    ).not.toBeDisabled();
  });

  it("deletes a cycle member with the normal hint and removes it from tomorrow", async () => {
    const cycle: CycleSchedule = {
      anchor: "2026-11-04",
      versions: [
        { effectiveFrom: "2026-11-04", days: [["ra"], ["rb"]] },
      ],
    };
    useTaskTypesStore.setState((state) => ({
      types: [
        ...state.types,
        { ...type("fitness", "健身", "health", 10), cycle },
      ],
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "fitness", 10, [
          { start: "2026-11-04", end: null },
        ]),
        task("rb", "卧推", "fitness", 11, [
          { start: "2026-11-04", end: null },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="ra"] [data-manage-action="delete"]',
      ) as Element,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "启用区间、名称历史与全部打卡记录会一并删除",
    );
    expect(screen.getByRole("dialog")).not.toHaveTextContent("轮换");
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await flushPromises();

    expect(remove).toHaveBeenCalledWith("ra", expect.anything());
    expect(closeInterval).not.toHaveBeenCalled();
    expect(appendInterval).not.toHaveBeenCalled();
    expect(updateType).toHaveBeenCalledWith("fitness", {
      cycle: {
        anchor: "2026-11-04",
        versions: [
          { effectiveFrom: "2026-11-04", days: [["ra"], ["rb"]] },
          { effectiveFrom: "2026-11-05", days: [[], ["rb"]] },
        ],
      },
    });
  });

  it("shows the fixed type note and hides cadence when editing a cycle task", () => {
    const cycle: CycleSchedule = {
      anchor: "2026-11-04",
      versions: [{ effectiveFrom: "2026-11-04", days: [["ra"]] }],
    };
    useTaskTypesStore.setState((state) => ({
      types: [
        ...state.types,
        { ...type("fitness", "健身", "health", 10), cycle },
      ],
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "fitness", 10, [
          { start: "2026-11-04", end: null },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="ra"] [data-manage-action="edit"]',
      ) as Element,
    );
    expect(
      container.querySelector('[data-edit-cycle-type="fitness"]'),
    ).toBeInTheDocument();
    expect(container.querySelector('[data-type-picker="edit"]')).toBeNull();
    expect(container.querySelector('[data-every-days="edit"]')).toBeNull();

    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);
    expect(updateInterval).toHaveBeenCalledWith("ra-0", {
      start: "2026-11-04",
      end: null,
      everyDays: 1,
    });
  });


  it("keeps the delete dialog open when removal fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    remove.mockRejectedValueOnce(new Error("database is locked"));
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="delete"]',
      ) as Element,
    );
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await act(async () => undefined);

    expect(document.querySelector("[data-confirm-delete-error]")).toHaveTextContent(
      "删除失败",
    );
    expect(screen.getByRole("dialog")).toBeInTheDocument();
    consoleError.mockRestore();
  });

  it("renders the column widths stored in settings", () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        manageColumnWidths: [25, 14, 14, 17, 30],
      },
      loaded: true,
      update: updateSettings,
    });
    const { container } = render(<Manage />);

    expect(container.querySelectorAll("[data-manage-col-resize]")).toHaveLength(
      4,
    );
    expect(columnWidths(container)).toEqual([
      "25%",
      "14%",
      "14%",
      "17%",
      "30%",
    ]);
  });

  it("resizes only the two columns around a divider and saves once", () => {
    const { container } = render(<Manage />);
    mockTableWidth(
      container.querySelector("[data-manage-table]") as HTMLElement,
      800,
    );
    const handle = container.querySelector(
      '[data-manage-col-resize="start"]',
    ) as HTMLElement;

    fireEvent(handle, pointer("pointerdown", 100));
    fireEvent(handle, pointer("pointermove", 116));

    expect(columnWidths(container)).toEqual([
      "24%",
      "18%",
      "14%",
      "18%",
      "26%",
    ]);
    expect(updateSettings).not.toHaveBeenCalled();

    fireEvent(handle, pointer("pointerup", 116));

    expect(updateSettings).toHaveBeenCalledTimes(1);
    expect(updateSettings).toHaveBeenCalledWith({
      manageColumnWidths: [24, 18, 14, 18, 26],
    });
  });

  it("stops at the minimum width while dragging", () => {
    const { container } = render(<Manage />);
    mockTableWidth(
      container.querySelector("[data-manage-table]") as HTMLElement,
      800,
    );
    const handle = container.querySelector(
      '[data-manage-col-resize="start"]',
    ) as HTMLElement;

    fireEvent(handle, pointer("pointerdown", 200));
    fireEvent(handle, pointer("pointermove", 0));

    expect(columnWidths(container)[1]).toBe("12%");
    expect(columnWidths(container)[2]).toBe("20%");
    expect(columnWidths(container)[0]).toBe("24%");
  });

  it("ignores a drag when the table has no measured width", () => {
    const { container } = render(<Manage />);

    fireEvent(
      container.querySelector('[data-manage-col-resize="start"]') as Element,
      pointer("pointerdown", 100),
    );
    fireEvent(
      container.querySelector('[data-manage-col-resize="start"]') as Element,
      pointer("pointermove", 140),
    );
    fireEvent(
      container.querySelector('[data-manage-col-resize="start"]') as Element,
      pointer("pointerup", 140),
    );

    expect(columnWidths(container)).toEqual([
      "24%",
      "16%",
      "16%",
      "18%",
      "26%",
    ]);
    expect(updateSettings).not.toHaveBeenCalled();
  });

  it("restores a column width by double clicking its header", () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        manageColumnWidths: [24, 24, 10, 18, 24],
      },
      loaded: true,
      update: updateSettings,
    });
    const { container } = render(<Manage />);

    fireEvent.doubleClick(
      container.querySelector('[data-manage-col="start"]') as HTMLElement,
    );

    const widths = columnWidths(container);
    expect(widths[1]).toBe("16%");
    expect(parseFloat(widths[0])).toBeGreaterThan(24);
    expect(
      widths.reduce((sum, width) => sum + parseFloat(width), 0),
    ).toBeCloseTo(100, 5);
    expect(updateSettings).toHaveBeenCalledTimes(1);
  });

  it("restores the left column by double clicking a divider", () => {
    useSettingsStore.setState({
      settings: {
        ...DEFAULT_SETTINGS,
        manageColumnWidths: [24, 24, 10, 18, 24],
      },
      loaded: true,
      update: updateSettings,
    });
    const { container } = render(<Manage />);

    fireEvent.doubleClick(
      container.querySelector('[data-manage-col-resize="start"]') as HTMLElement,
    );

    expect(columnWidths(container)[1]).toBe("16%");
    expect(updateSettings).toHaveBeenCalledTimes(1);
  });
});
