import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_SETTINGS,
  type Interval,
  type RotationGroup,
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

  it("creates a top-level type from the header button", () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new-type]") as Element);
    expect(screen.getByRole("dialog", { name: "新建类型" })).toBeInTheDocument();

    fireEvent.change(screen.getByLabelText("类型名称"), {
      target: { value: "睡眠" },
    });
    fireEvent.click(screen.getByRole("button", { name: "创建" }));

    expect(createType).toHaveBeenCalledWith(
      expect.objectContaining({ name: "睡眠", parentId: null }),
    );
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

  it("creates a rotation group with staggered start dates", async () => {
    const rotationCreate = vi.fn(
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
          typeId: input.typeId ?? "voluntary",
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
          order: 10,
          createdAt: "2026-11-04T00:00:00.000Z",
          updatedAt: "2026-11-04T00:00:00.000Z",
        };
        useTasksStore.setState({
          tasks: [...useTasksStore.getState().tasks, created],
        });
        return created;
      },
    );
    useTasksStore.setState({ create: rotationCreate });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector("[data-manage-new-rotation]") as Element,
    );
    expect(
      screen.getByRole("dialog", { name: "新建轮换组" }),
    ).toBeInTheDocument();

    ["深蹲", "卧推", "硬拉"].forEach((name, index) => {
      fireEvent.change(
        container.querySelector(
          `[data-rotation-name="${index}"]`,
        ) as Element,
        { target: { value: name } },
      );
    });

    expect(container.querySelector("[data-rotation-preview]")).toHaveTextContent(
      "深蹲",
    );
    fireEvent.click(container.querySelector("[data-new-submit]") as Element);
    await flushPromises();

    expect(rotationCreate.mock.calls.map(([input]) => input)).toEqual([
      {
        name: "深蹲",
        typeId: "voluntary",
        startDate: "2026-11-04",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "卧推",
        typeId: "voluntary",
        startDate: "2026-11-05",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "硬拉",
        typeId: "voluntary",
        startDate: "2026-11-06",
        endDate: null,
        everyDays: 3,
      },
    ]);
    expect(updateSettings).toHaveBeenCalledWith(
      expect.objectContaining({
        rotationGroups: [
          expect.objectContaining({
            anchor: "2026-11-04",
            taskIds: ["task-深蹲", "task-卧推", "task-硬拉"],
          }),
        ],
      }),
    );

    await flushPromises();
    expect(
      container.querySelector('[data-manage-row="task-深蹲"]'),
    ).toHaveTextContent("轮换 1/3");
    expect(
      container.querySelector('[data-manage-row="task-卧推"]'),
    ).toHaveTextContent("轮换 2/3");
    expect(
      container.querySelector('[data-manage-row="task-硬拉"]'),
    ).toHaveTextContent("轮换 3/3");
  });

  it("creates multiple exercises per day", async () => {
    const uniqueCreate = makeUniqueCreate();
    useTasksStore.setState({ create: uniqueCreate });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector("[data-manage-new-rotation]") as Element,
    );

    ["深蹲", "卧推", "硬拉"].forEach((name, index) => {
      fireEvent.change(
        container.querySelector(
          `[data-rotation-name="${index}"]`,
        ) as Element,
        { target: { value: name } },
      );
    });
    fireEvent.change(
      container.querySelector("[data-rotation-per-day]") as Element,
      { target: { value: "2" } },
    );
    fireEvent.click(container.querySelector("[data-new-submit]") as Element);
    await flushPromises();

    expect(
      uniqueCreate.mock.calls.map(([input]) => [
        input.startDate,
        input.everyDays,
      ]),
    ).toEqual([
      ["2026-11-04", 2],
      ["2026-11-04", 2],
      ["2026-11-05", 2],
    ]);
    expect(
      container.querySelector('[data-manage-row="task-深蹲"]'),
    ).toHaveTextContent("每天 2 个");
    expect(
      container.querySelector('[data-rotation-per-day-badge="2"]'),
    ).toBeInTheDocument();
    expect(
      container.querySelector(
        '[data-manage-row="task-深蹲"] [data-rotation-edit]',
      ),
    ).toHaveTextContent("轮换 1/3");
  });

  it("edits a rotation group from the next cycle", async () => {
    const group: RotationGroup = {
      id: "g1",
      anchor: "2026-11-04",
      perDay: 1,
      taskIds: ["ra", "rb", "rc"],
      createdAt: "2026-11-04T00:00:00.000Z",
      updatedAt: "2026-11-04T00:00:00.000Z",
    };
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, rotationGroups: [group] },
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "voluntary", 10, [
          { start: "2026-11-04", end: null, everyDays: 3 },
        ]),
        task("rb", "卧推", "voluntary", 11, [
          { start: "2026-11-05", end: null, everyDays: 3 },
        ]),
        task("rc", "硬拉", "voluntary", 12, [
          { start: "2026-11-06", end: null, everyDays: 3 },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    const chip = container.querySelector(
      '[data-manage-row="ra"] [data-rotation-edit]',
    ) as Element;
    expect(chip).toHaveTextContent("轮换 1/3");
    fireEvent.click(chip);

    expect(
      screen.getByRole("dialog", { name: "编辑轮换组" }),
    ).toBeInTheDocument();
    expect(container.querySelector("[data-rotation-effective]")).toHaveTextContent(
      "11/07 起生效",
    );
    expect(
      container.querySelector("[data-edit-rotation-preview]"),
    ).toHaveTextContent("深蹲");

    fireEvent.click(container.querySelector('[data-rotation-up="2"]') as Element);
    fireEvent.click(
      container.querySelector("[data-edit-rotation-save]") as Element,
    );
    await flushPromises();

    expect(closeInterval.mock.calls).toEqual([
      ["ra", "2026-11-06"],
      ["rc", "2026-11-06"],
      ["rb", "2026-11-06"],
    ]);
    expect(appendInterval.mock.calls).toEqual([
      ["ra", "2026-11-07", 3],
      ["rc", "2026-11-08", 3],
      ["rb", "2026-11-09", 3],
    ]);
    expect(updateSettings).toHaveBeenCalledWith({
      rotationGroups: [
        expect.objectContaining({
          id: "g1",
          anchor: "2026-11-07",
          perDay: 1,
          taskIds: ["ra", "rc", "rb"],
        }),
      ],
    });
    expect(screen.queryByRole("dialog", { name: "编辑轮换组" })).not.toBeInTheDocument();
  });

  it("opens the repair editor when a group is inconsistent", () => {
    const group: RotationGroup = {
      id: "g1",
      anchor: "2026-11-04",
      perDay: 1,
      taskIds: ["ra", "rb"],
      createdAt: "2026-11-04T00:00:00.000Z",
      updatedAt: "2026-11-04T00:00:00.000Z",
    };
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, rotationGroups: [group] },
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "voluntary", 10, [
          { start: "2026-11-04", end: null },
        ]),
        task("rb", "卧推", "voluntary", 11, [
          { start: "2026-11-05", end: null },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    const repair = container.querySelector(
      '[data-manage-row="ra"] [data-rotation-repair]',
    ) as Element;
    expect(repair).toHaveTextContent("轮换组（需修复）");
    fireEvent.click(repair);

    expect(container.querySelector("[data-rotation-invalid]")).toBeInTheDocument();
  });

  it("validates rotation names and keeps at least two rows", () => {
    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector("[data-manage-new-rotation]") as Element,
    );
    const dialog = screen.getByRole("dialog");

    expect(within(dialog).getAllByLabelText("动作名称")).toHaveLength(3);
    expect(container.querySelector("[data-new-submit]")).toBeDisabled();
    expect(
      screen.queryByText("每个动作都要填名称"),
    ).not.toBeInTheDocument();

    fireEvent.click(container.querySelector("[data-rotation-add]") as Element);
    expect(within(dialog).getAllByLabelText("动作名称")).toHaveLength(4);

    fireEvent.change(
      container.querySelector('[data-rotation-name="0"]') as Element,
      { target: { value: "深蹲" } },
    );
    expect(screen.getByText("每个动作都要填名称")).toBeInTheDocument();

    fireEvent.change(
      container.querySelector('[data-rotation-name="2"]') as Element,
      { target: { value: "硬拉" } },
    );
    fireEvent.change(
      container.querySelector('[data-rotation-name="3"]') as Element,
      { target: { value: "划船" } },
    );
    expect(screen.getByText("每个动作都要填名称")).toBeInTheDocument();

    fireEvent.change(
      container.querySelector('[data-rotation-name="1"]') as Element,
      { target: { value: " 深蹲 " } },
    );
    expect(screen.getByText("动作名称不能重复")).toBeInTheDocument();
    expect(container.querySelector("[data-new-submit]")).toBeDisabled();

    fireEvent.change(
      container.querySelector('[data-rotation-name="1"]') as Element,
      { target: { value: "卧推" } },
    );
    expect(container.querySelector("[data-new-submit]")).not.toBeDisabled();

    fireEvent.click(
      container.querySelector("[data-rotation-remove='3']") as Element,
    );
    fireEvent.click(
      container.querySelector("[data-rotation-remove='2']") as Element,
    );
    expect(within(dialog).getAllByLabelText("动作名称")).toHaveLength(2);
    const removeButtons = [
      ...dialog.querySelectorAll("[data-rotation-remove]"),
    ] as HTMLButtonElement[];
    expect(removeButtons.every((button) => button.disabled)).toBe(true);
  });

  it("blocks blank names and closes on cancel", () => {
    const { container } = render(<Manage />);

    fireEvent.click(container.querySelector("[data-manage-new]") as Element);
    expect(container.querySelector("[data-new-submit]")).toBeDisabled();

    fireEvent.click(container.querySelector("[data-new-cancel]") as Element);
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(create).not.toHaveBeenCalled();
  });

  it("stops a task from today and rejects earlier dates", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="stop"]',
      ) as Element,
    );
    expect(
      container.querySelector('[data-interval-dialog="stop"]'),
    ).toBeInTheDocument();
    expect(container.querySelector("[data-interval-date]")).toHaveValue(
      "2026-11-04",
    );

    fireEvent.change(container.querySelector("[data-interval-date]") as Element, {
      target: { value: "2026-11-03" },
    });
    expect(container.querySelector("[data-interval-submit]")).toBeDisabled();
    expect(container.querySelector("[data-interval-error]")).toBeInTheDocument();

    fireEvent.change(container.querySelector("[data-interval-date]") as Element, {
      target: { value: "2026-11-05" },
    });
    fireEvent.click(container.querySelector("[data-interval-submit]") as Element);

    expect(closeInterval).toHaveBeenCalledWith("t2", "2026-11-05");
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).toHaveTextContent("11/05");
  });

  it("re-enables a retired task and shows the second interval", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector("[data-disabled-toggle]") as Element,
    );
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t3"] [data-manage-action="resume"]',
      ) as Element,
    );
    fireEvent.click(container.querySelector("[data-interval-submit]") as Element);

    expect(appendInterval).toHaveBeenCalledWith("t3", "2026-11-04", 1);
    const row = container.querySelector('[data-manage-row="t3"]') as HTMLElement;
    expect(row).toHaveTextContent("2 段");
    expect(row).toHaveAttribute("data-status", "active");
  });

  it("moves a task into the collapsed group once its latest end is past", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="edit"]',
      ) as Element,
    );
    fireEvent.click(container.querySelector("[data-edit-open]") as Element);
    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);

    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).not.toBeInTheDocument();

    const group = container.querySelector(
      '[data-manage-group="disabled"]',
    ) as HTMLElement;
    expect(group.querySelector("[data-group-count]")).toHaveTextContent("2");
    expect(
      group.querySelector("[data-disabled-toggle]"),
    ).toHaveAttribute("aria-expanded", "false");
  });

  it("shows 今日为止 without stop or resume on the last day", () => {
    useTasksStore.setState({
      tasks: [
        task("t5", "晨跑", "voluntary", 0, [
          { start: "2026-10-01", end: "2026-11-04" },
        ]),
      ],
    });
    const { container } = render(<Manage />);

    const row = container.querySelector('[data-manage-row="t5"]') as HTMLElement;
    expect(row).toHaveAttribute("data-status", "endingToday");
    expect(row).toHaveTextContent("今日为止");
    expect(
      row.querySelector('[data-manage-action="resume"]'),
    ).not.toBeInTheDocument();
    expect(
      row.querySelector('[data-manage-action="stop"]'),
    ).not.toBeInTheDocument();
    expect(
      row.querySelector('[data-manage-action="edit"]'),
    ).toBeInTheDocument();
  });

  it("shows a running range with a far deadline as active without stop or resume", () => {
    useTasksStore.setState({
      tasks: [
        task("t5", "打嗝100 共100天", "voluntary", 0, [
          { start: "2026-10-01", end: "2027-02-15" },
        ]),
      ],
    });
    const { container } = render(<Manage />);

    const row = container.querySelector('[data-manage-row="t5"]') as HTMLElement;
    expect(row).toHaveAttribute("data-status", "active");
    expect(row).toHaveTextContent("进行中");
    expect(
      row.querySelector('[data-manage-action="stop"]'),
    ).not.toBeInTheDocument();
    expect(
      row.querySelector('[data-manage-action="resume"]'),
    ).not.toBeInTheDocument();
    expect(
      row.querySelector('[data-manage-action="edit"]'),
    ).toBeInTheDocument();
  });

  it("shows a future closed range as scheduled without stop or resume", () => {
    useTasksStore.setState({
      tasks: [
        task("t5", "实习专周", "voluntary", 0, [
          { start: "2026-12-07", end: "2027-01-15" },
        ]),
      ],
    });
    const { container } = render(<Manage />);

    const row = container.querySelector('[data-manage-row="t5"]') as HTMLElement;
    expect(row).toHaveAttribute("data-status", "scheduled");
    expect(row).toHaveTextContent("未开始");
    expect(
      row.querySelector('[data-manage-action="stop"]'),
    ).not.toBeInTheDocument();
    expect(
      row.querySelector('[data-manage-action="resume"]'),
    ).not.toBeInTheDocument();
    expect(
      row.querySelector('[data-manage-action="edit"]'),
    ).toBeInTheDocument();
  });

  it("defaults the re-enable date to today for an ended task", () => {
    useTasksStore.setState({
      tasks: [
        task("t5", "晨跑", "voluntary", 0, [
          { start: "2026-10-01", end: "2026-10-10" },
        ]),
      ],
    });
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector("[data-disabled-toggle]") as Element,
    );
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t5"] [data-manage-action="resume"]',
      ) as Element,
    );

    expect(container.querySelector("[data-interval-date]")).toHaveValue(
      "2026-11-04",
    );
  });

  it("keeps the dialog open and reports a failed stop", async () => {
    closeInterval.mockRejectedValueOnce(new Error("no-open-interval"));
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="stop"]',
      ) as Element,
    );
    fireEvent.click(container.querySelector("[data-interval-submit]") as Element);
    await act(async () => undefined);

    expect(container.querySelector("[data-interval-error]")).toHaveTextContent(
      "操作失败",
    );
    expect(
      container.querySelector('[data-interval-dialog="stop"]'),
    ).toBeInTheDocument();
  });

  it("edits the latest interval and keeps earlier segments read-only", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t1"] [data-manage-action="edit"]',
      ) as Element,
    );

    expect(container.querySelector("[data-edit-start]")).toHaveValue(
      "2026-10-16",
    );
    expect(container.querySelector("[data-edit-open]")).toBeChecked();
    expect(container.querySelector("[data-edit-end]")).toBeDisabled();
    expect(
      container.querySelector("[data-edit-end]")?.closest("[data-date-field]"),
    ).toHaveClass("min-w-0");
    expect(screen.getByText("09/01 – 10/01")).toBeInTheDocument();

    fireEvent.change(container.querySelector("[data-edit-name]") as Element, {
      target: { value: "慢跑" },
    });
    fireEvent.change(container.querySelector("[data-edit-start]") as Element, {
      target: { value: "2026-10-20" },
    });
    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);

    expect(rename).toHaveBeenCalledWith(
      "t1",
      "慢跑",
      "2026-11-04",
      "rewrite-current",
    );
    expect(update).not.toHaveBeenCalled();
    expect(updateInterval).toHaveBeenCalledWith("t1-1", {
      start: "2026-10-20",
      end: null,
      everyDays: 1,
    });
    expect(
      container.querySelector('[data-manage-row="t1"]'),
    ).toHaveTextContent("慢跑");
  });

  it("moves a task to another type from the edit dialog", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="edit"]',
      ) as Element,
    );
    fireEvent.change(
      container.querySelector('[data-type-picker="edit"]') as Element,
      { target: { value: "voluntary" } },
    );
    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);

    expect(update).toHaveBeenCalledWith("t2", { typeId: "voluntary" });
  });

  it("defaults to typo mode and rewrites the current name", () => {
    useTasksStore.setState({
      loaded: true,
      tasks: [
        {
          ...task("t1", "每天两个", "voluntary", 0, [
            { start: "2026-10-01", end: null },
          ]),
          namePeriods: [
            {
              id: "p1",
              taskId: "t1",
              name: "每天一个",
              start: "2026-10-01",
              end: "2026-10-31",
            },
            {
              id: "p2",
              taskId: "t1",
              name: "每天两个",
              start: "2026-11-01",
              end: null,
            },
          ],
        },
      ],
    });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t1"] [data-manage-action="edit"]',
      ) as Element,
    );

    expect(screen.getByText("每天一个")).toBeInTheDocument();
    expect(container.querySelector('[data-name-history="p1"]')).toHaveTextContent(
      "10/01 – 10/31",
    );
    expect(container.querySelector("[data-edit-name-typo]")).toBeChecked();
    expect(
      screen.getByText("只改写当前名字，历史记录仍挂在原名下。"),
    ).toBeInTheDocument();

    fireEvent.change(container.querySelector("[data-edit-name]") as Element, {
      target: { value: "每天两个俯卧撑" },
    });
    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);

    expect(rename).toHaveBeenCalledWith(
      "t1",
      "每天两个俯卧撑",
      "2026-11-04",
      "rewrite-current",
    );
  });

  it("splits history from today when typo mode is turned off", () => {
    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t1"] [data-manage-action="edit"]',
      ) as Element,
    );

    fireEvent.click(container.querySelector("[data-edit-name-typo]") as Element);
    expect(container.querySelector("[data-edit-name-typo]")).not.toBeChecked();
    expect(
      screen.getByText("改名从今天起生效；今天之前的记录仍显示原名。"),
    ).toBeInTheDocument();

    fireEvent.change(container.querySelector("[data-edit-name]") as Element, {
      target: { value: "慢跑" },
    });
    fireEvent.click(container.querySelector("[data-edit-submit]") as Element);

    expect(rename).toHaveBeenCalledWith(
      "t1",
      "慢跑",
      "2026-11-04",
      "from-today",
    );
  });

  it("rejects an end before the start and an overlapping start", () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t1"] [data-manage-action="edit"]',
      ) as Element,
    );
    fireEvent.click(container.querySelector("[data-edit-open]") as Element);
    fireEvent.change(container.querySelector("[data-edit-start]") as Element, {
      target: { value: "2026-11-10" },
    });
    fireEvent.change(container.querySelector("[data-edit-end]") as Element, {
      target: { value: "2026-11-01" },
    });

    expect(screen.getByText("截止日期不能早于启用日期")).toBeInTheDocument();
    expect(container.querySelector("[data-edit-submit]")).toBeDisabled();

    fireEvent.change(container.querySelector("[data-edit-start]") as Element, {
      target: { value: "2026-10-01" },
    });
    expect(
      screen.getByText("启用日期必须晚于上一段结束日"),
    ).toBeInTheDocument();
    expect(container.querySelector("[data-edit-submit]")).toBeDisabled();
    expect(update).not.toHaveBeenCalled();
  });

  it("deletes a task only after confirmation", async () => {
    const { container } = render(<Manage />);

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="delete"]',
      ) as Element,
    );
    expect(screen.getByRole("dialog", { name: "删除「开会」" })).toBeInTheDocument();
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "启用区间、名称历史与全部打卡记录会一并删除",
    );

    fireEvent.click(screen.getByRole("button", { name: "取消" }));
    expect(screen.queryByRole("dialog")).not.toBeInTheDocument();
    expect(remove).not.toHaveBeenCalled();

    fireEvent.click(
      container.querySelector(
        '[data-manage-row="t2"] [data-manage-action="delete"]',
      ) as Element,
    );
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await act(async () => undefined);

    expect(remove).toHaveBeenCalledWith("t2", expect.anything());
    expect(
      container.querySelector('[data-manage-row="t2"]'),
    ).not.toBeInTheDocument();
  });

  it("rebalances a rotation group when deleting one of three members", async () => {
    const group: RotationGroup = {
      id: "g1",
      anchor: "2026-11-04",
      perDay: 1,
      taskIds: ["ra", "rb", "rc"],
      createdAt: "2026-11-04T00:00:00.000Z",
      updatedAt: "2026-11-04T00:00:00.000Z",
    };
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, rotationGroups: [group] },
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "voluntary", 10, [
          { start: "2026-11-04", end: null, everyDays: 3 },
        ]),
        task("rb", "卧推", "voluntary", 11, [
          { start: "2026-11-05", end: null, everyDays: 3 },
        ]),
        task("rc", "硬拉", "voluntary", 12, [
          { start: "2026-11-06", end: null, everyDays: 3 },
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
      "剩余动作会从 11/07 起重新排轮换",
    );
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await flushPromises();

    expect(remove).toHaveBeenCalledWith("ra", expect.anything());
    expect(closeInterval.mock.calls).toEqual([
      ["rb", "2026-11-06"],
      ["rc", "2026-11-06"],
    ]);
    expect(appendInterval.mock.calls).toEqual([
      ["rb", "2026-11-07", 2],
      ["rc", "2026-11-08", 2],
    ]);
    expect(updateSettings).toHaveBeenCalledWith({
      rotationGroups: [
        expect.objectContaining({
          id: "g1",
          anchor: "2026-11-07",
          taskIds: ["rb", "rc"],
        }),
      ],
    });
  });

  it("dissolves a rotation group when only one member remains", async () => {
    const group: RotationGroup = {
      id: "g1",
      anchor: "2026-11-04",
      perDay: 1,
      taskIds: ["ra", "rb"],
      createdAt: "2026-11-04T00:00:00.000Z",
      updatedAt: "2026-11-04T00:00:00.000Z",
    };
    useSettingsStore.setState((state) => ({
      settings: { ...state.settings, rotationGroups: [group] },
    }));
    useTasksStore.setState({
      tasks: [
        task("ra", "深蹲", "voluntary", 10, [
          { start: "2026-11-04", end: null, everyDays: 2 },
        ]),
        task("rb", "卧推", "voluntary", 11, [
          { start: "2026-11-05", end: null, everyDays: 2 },
        ]),
      ],
    });

    const { container } = render(<Manage />);
    fireEvent.click(
      container.querySelector(
        '[data-manage-row="rb"] [data-manage-action="delete"]',
      ) as Element,
    );
    expect(screen.getByRole("dialog")).toHaveTextContent(
      "删除后组里只剩 1 个动作，轮换组会解散",
    );
    fireEvent.click(screen.getByRole("button", { name: "确认删除" }));
    await flushPromises();

    expect(closeInterval).not.toHaveBeenCalled();
    expect(appendInterval).not.toHaveBeenCalled();
    expect(updateSettings).toHaveBeenCalledWith({ rotationGroups: [] });
    expect(
      container.querySelector('[data-manage-row="rb"]'),
    ).not.toBeInTheDocument();
    expect(
      container.querySelector('[data-manage-row="ra"]'),
    ).toBeInTheDocument();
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
