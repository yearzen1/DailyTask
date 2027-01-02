import { act, fireEvent, render, screen, within } from "@testing-library/react";
import { afterEach, beforeEach, describe, expect, it, vi } from "vitest";

import {
  DEFAULT_SETTINGS,
  type Checkin,
  type Task,
  type TaskType,
  type Todo,
} from "../../../domain/types";
import { checkinKey } from "../../../domain/keys";
import { useCheckinsStore } from "../../../stores/checkinsStore";
import { useSettingsStore } from "../../../stores/settingsStore";
import { useTaskTypesStore } from "../../../stores/taskTypesStore";
import { useTasksStore } from "../../../stores/tasksStore";
import { useTodosStore } from "../../../stores/todosStore";
import Today from "./Today";

const NOW = new Date(2026, 10, 2, 9, 0, 0);
const TODAY = "2026-11-02";
const originalSetDone = useTodosStore.getState().setDone;
const originalClipboard = Object.getOwnPropertyDescriptor(
  navigator,
  "clipboard",
);

function todo(id: string, dueDate: string | null, done = false): Todo {
  return {
    id,
    title: id,
    dueDate,
    done,
    completedAt: done ? new Date(2026, 10, 2, 9, 0, 0).toISOString() : null,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

describe("Today due todos", () => {  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
    useTasksStore.setState({ tasks: [] });
    useTaskTypesStore.setState({ types: [] });
    useCheckinsStore.setState({ byKey: new Map() });
    useTodosStore.setState({
      todos: [
        todo("买猫粮", TODAY),
        todo("交房租", "2026-10-31"),
        todo("以后再说", "2026-11-06"),
        todo("已完成的待办", TODAY, true),
      ],
    });
  });

  afterEach(() => {
    vi.useRealTimers();
    useTodosStore.setState({ setDone: originalSetDone });
  });

  it("shows applicable tasks easiest first independently of widget and todos", () => {
    useTasksStore.setState({ tasks: [task(), { ...task(), id: "t2", category: "forced", name: "开会" }] });
    useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, todaySort: "difficulty", difficultyOrder: ["deleted", "t2", "t1"] } });
    const { container } = render(<Today />);
    expect(screen.getByLabelText("任务排序")).toHaveValue("difficulty");
    expect(container.querySelector("[data-status]")).toHaveTextContent("开会");
    act(() => useSettingsStore.setState(({ settings }) => ({
      settings: { ...settings, difficultyLevels: { t2: 5 } },
    })));
    expect(container.querySelector("[data-status]")).toHaveTextContent("引体向上");
    expect(screen.getByText("交房租")).toBeInTheDocument();
    act(() => useSettingsStore.setState({ settings: { ...DEFAULT_SETTINGS, widgetSort: "difficulty" } }));
    expect(container.querySelector("[data-status]")).toHaveTextContent("引体向上");
  });

  it("shows difficulty totals and collapses each level independently", () => {
    useTasksStore.setState({ tasks: [task(), { ...task(), id: "t2", name: "跑步" }] });
    useSettingsStore.setState({ settings: {
      ...DEFAULT_SETTINGS, todaySort: "difficulty", difficultyLevels: { t2: 5 },
    } });
    useCheckinsStore.setState({
      byKey: new Map([[checkinKey("t1", TODAY), { ...valueCell(null), status: "missed" }]]),
    });
    render(<Today />);
    expect(screen.getAllByText("一般")).toHaveLength(2);
    expect(screen.getAllByText("非常困难")).toHaveLength(2);
    expect(screen.queryByText("简单")).not.toBeInTheDocument();
    expect(screen.queryByText("自愿")).not.toBeInTheDocument();
    const normal = screen.getByRole("button", { name: "折叠一般" });
    expect(normal).toHaveTextContent("1 / 1");
    fireEvent.click(normal);
    expect(screen.queryByText("引体向上")).not.toBeInTheDocument();
    expect(screen.getByText("跑步")).toBeVisible();
    fireEvent.click(screen.getByRole("button", { name: "展开一般" }));
    expect(screen.getByText("引体向上")).toBeVisible();
  });

  it("uses the same switch for due todos even without daily tasks", () => {
    const settings = { ...DEFAULT_SETTINGS, todoDifficultyOrder: ["以后再说", "买猫粮", "交房租"] };
    useSettingsStore.setState({ settings: { ...settings, todaySort: "difficulty" } });
    const { container } = render(<Today />);
    expect(container.querySelector("[data-group]")).toHaveTextContent("买猫粮");
    expect(screen.queryByText("以后再说")).not.toBeInTheDocument();
    expect(screen.getByText("已完成的待办")).toBeInTheDocument();
    act(() => useSettingsStore.setState({ settings }));
    expect(container.querySelector("[data-group]")).toHaveTextContent("交房租");
  });

  it("renders overdue before today in one block and keeps done-today items", () => {
    const { container } = render(<Today />);

    expect(container.querySelector("[data-today-scroll]")).toHaveClass(
      "overflow-y-auto",
    );

    const rows = Array.from(container.querySelectorAll("[data-group]"));
    expect(rows.map((row) => row.getAttribute("data-group"))).toEqual([
      "overdue",
      "today",
      "today",
    ]);
    expect(rows[0]).toHaveTextContent("交房租");
    expect(rows[0]).toHaveTextContent("逾期 2 天");
    expect(rows[1]).toHaveTextContent("买猫粮");
    expect(rows[1]).toHaveTextContent("今天");
    expect(rows[2]).toHaveTextContent("已完成的待办");
    expect(rows[2]).toHaveAttribute("data-done");

    expect(screen.queryByText("以后再说")).not.toBeInTheDocument();
  });

  it("completes a due todo when its row is clicked", () => {
    const setDone = vi.fn(async () => undefined);
    useTodosStore.setState({ setDone });

    render(<Today />);
    fireEvent.click(screen.getByRole("button", { name: "完成 交房租" }));

    expect(setDone).toHaveBeenCalledWith("交房租", true);

    fireEvent.click(screen.getByRole("button", { name: "完成 买猫粮" }));
    expect(setDone).toHaveBeenCalledWith("买猫粮", true);
  });

  it("unchecks a todo completed today instead of hiding it", () => {
    const setDone = vi.fn(async () => undefined);
    useTodosStore.setState({ setDone });

    render(<Today />);
    fireEvent.click(
      screen.getByRole("button", { name: "取消完成 已完成的待办" }),
    );

    expect(setDone).toHaveBeenCalledWith("已完成的待办", false);
  });

  it("shows the deadline date together with the days left", () => {
    useTasksStore.setState({
      tasks: [
        {
          ...task(),
          intervals: [
            { id: "i1", taskId: "t1", start: "2026-11-01", end: "2026-11-05" },
          ],
        },
        {
          ...task(),
          id: "t2",
          name: "最后一天",
          order: 1,
          intervals: [
            { id: "i2", taskId: "t2", start: "2026-11-01", end: TODAY },
          ],
        },
        {
          ...task(),
          id: "t3",
          name: "一直有效",
          order: 2,
          intervals: [
            { id: "i3", taskId: "t3", start: "2026-11-01", end: null },
          ],
        },
      ],
    });

    const { container } = render(<Today />);

    const future = container.querySelector(
      '[data-deadline="2026-11-05"]',
    ) as HTMLElement;
    expect(future).toHaveTextContent("11/05");
    expect(future).toHaveTextContent("还差 3 天");

    const today = container.querySelector(
      `[data-deadline="${TODAY}"]`,
    ) as HTMLElement;
    expect(today).toHaveTextContent("11/02");
    expect(today).toHaveTextContent("今天截止");

    expect(container.querySelectorAll("[data-deadline-days]")).toHaveLength(2);
  });

  it("collapses task groups and the due todo block from the headers", () => {
    const voluntary = task();
    const forced: Task = {
      ...task(),
      id: "t2",
      name: "开会",
      category: "forced",
      order: 1,
      intervals: [{ id: "i2", taskId: "t2", start: "2026-11-01", end: null }],
    };
    useTasksStore.setState({ tasks: [voluntary, forced] });

    const { container } = render(<Today />);

    // 待办计入总打卡率，并在汇总区单独显示 x/n。
    expect(screen.getByText(/已打卡 1 \/ 5 项/)).toBeInTheDocument();
    expect(screen.getByText("待办")).toBeInTheDocument();

    const todoHeader = screen.getByRole("button", {
      name: "折叠今日到期待办",
    });
    expect(todoHeader).toHaveAttribute("aria-expanded", "true");
    expect(within(todoHeader).getByText("1 / 3")).toBeInTheDocument();
    expect(container.querySelector("[data-todo-bar]")).not.toBeNull();

    const voluntaryHeader = screen.getByRole("button", {
      name: "折叠自愿",
    });
    fireEvent.click(voluntaryHeader);
    expect(voluntaryHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("引体向上")).not.toBeInTheDocument();
    expect(screen.getByText("开会")).toBeInTheDocument();

    fireEvent.click(voluntaryHeader);
    expect(voluntaryHeader).toHaveAttribute("aria-expanded", "true");
    expect(screen.getByText("引体向上")).toBeInTheDocument();

    fireEvent.click(todoHeader);
    expect(todoHeader).toHaveAttribute("aria-expanded", "false");
    expect(screen.queryByText("交房租")).not.toBeInTheDocument();
    expect(within(todoHeader).getByText("1 / 3")).toBeInTheDocument();
  });

  it("collapses a parent type and hides its child type and tasks", () => {
    const types: TaskType[] = [
      {
        id: "voluntary",
        name: "自愿",
        parentId: null,
        order: 0,
        systemKey: "voluntary",
        color: null,
        createdAt: "2026-11-01T00:00:00.000Z",
        updatedAt: "2026-11-01T00:00:00.000Z",
      },
      {
        id: "forced",
        name: "被迫",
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
        color: null,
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
    useTaskTypesStore.setState({ types });
    useTasksStore.setState({
      tasks: [
        { ...task(), id: "p1", name: "体检", typeId: "health", order: 0 },
        { ...task(), id: "c1", name: "晨跑", typeId: "run", order: 1 },
      ],
    });

    render(<Today />);
    expect(screen.getByText("体检")).toBeInTheDocument();
    expect(screen.getByText("晨跑")).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "折叠健康" }));

    expect(screen.queryByText("体检")).not.toBeInTheDocument();
    expect(screen.queryByText("跑步")).not.toBeInTheDocument();
    expect(screen.queryByText("晨跑")).not.toBeInTheDocument();
    expect(screen.getByRole("button", { name: "折叠自愿" })).toBeInTheDocument();
  });
});

function task(): Task {
  return {
    id: "t1",
    name: "引体向上",
    category: "voluntary",
    intervals: [{ id: "i1", taskId: "t1", start: "2026-11-01", end: null }],
    order: 0,
    createdAt: "2026-11-01T00:00:00.000Z",
    updatedAt: "2026-11-01T00:00:00.000Z",
  };
}

function valueCell(value: string | null): Checkin {
  return {
    id: "c1",
    taskId: "t1",
    date: TODAY,
    status: "done",
    value,
    note: null,
    updatedAt: "2026-11-02T00:00:00.000Z",
  };
}

describe("Today values", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
    useTasksStore.setState({ tasks: [task()] });
    useTaskTypesStore.setState({ types: [] });
    useCheckinsStore.setState({
      byKey: new Map([[checkinKey("t1", TODAY), valueCell("3min")]]),
    });
    useTodosStore.setState({ todos: [] });
  });

  afterEach(() => {
    vi.useRealTimers();
  });

  it("renders the free-form value next to the task", () => {
    const { container } = render(<Today />);

    expect(container.querySelector("[data-value]")).toHaveTextContent("3min");
  });

  it("counts a value-only done cell in the progress total", () => {
    render(<Today />);

    expect(screen.getByText(/已打卡 1 \/ 1/)).toBeInTheDocument();
  });

  it("counts either mark once in the ring and removes it when cleared", () => {
    useTasksStore.setState({
      tasks: Array.from({ length: 26 }, (_, i) => ({ ...task(), id: `t${i + 1}` })),
    });
    render(<Today />);
    for (const status of ["missed", "done"] as const) {
      act(() => useCheckinsStore.setState({
        byKey: new Map([[checkinKey("t1", TODAY), { ...valueCell(null), status }]]),
      }));
      expect(screen.getByRole("img", { name: "今日进度 1 / 26" })).toBeInTheDocument();
      expect(screen.getByText("已打卡 1 / 26 项")).toBeInTheDocument();
      expect(screen.getByText("打卡率 4% · 还剩 25 项")).toBeInTheDocument();
    }
    act(() => useCheckinsStore.setState({ byKey: new Map() }));
    expect(screen.getByText("已打卡 0 / 26 项")).toBeInTheDocument();
    expect(screen.getByText("打卡率 0% · 还剩 26 项")).toBeInTheDocument();
  });

  it("wraps a long task name and lets the row grow", () => {
    const longName = "这是一个非常长的任务名称用于验证今日页换行显示";
    useTasksStore.setState({ tasks: [{ ...task(), name: longName }] });

    render(<Today />);

    const name = screen.getByText(longName);
    expect(name).toHaveClass("wrap-anywhere");
    expect(name).not.toHaveClass("truncate");

    const row = name.closest('[role="button"]') as HTMLElement;
    expect(row).toHaveClass("min-h-[34px]");
    expect(row).not.toHaveClass("h-[34px]");
  });
});

describe("Today copy menu", () => {
  beforeEach(() => {
    vi.useFakeTimers();
    vi.setSystemTime(NOW);

    useSettingsStore.setState({ settings: DEFAULT_SETTINGS });
    useTasksStore.setState({ tasks: [task()] });
    useTaskTypesStore.setState({ types: [] });
    useCheckinsStore.setState({ byKey: new Map() });
    useTodosStore.setState({ todos: [todo("买猫粮", TODAY)] });
  });

  afterEach(() => {
    vi.useRealTimers();
    if (originalClipboard) {
      Object.defineProperty(navigator, "clipboard", originalClipboard);
    } else {
      delete (navigator as { clipboard?: Clipboard }).clipboard;
    }
  });

  it("copies task and todo names from the right-click menu", async () => {
    const writeText = vi.fn(async () => undefined);
    Object.defineProperty(navigator, "clipboard", {
      configurable: true,
      value: { writeText },
    });
    const setStatus = vi.fn(async () => undefined);
    useCheckinsStore.setState({ setStatus });

    render(<Today />);

    fireEvent.contextMenu(screen.getByText("引体向上"));
    const taskMenu = screen.getByRole("menu", { name: "任务操作" });
    expect(within(taskMenu).getByText("引体向上")).toBeInTheDocument();
    expect(setStatus).not.toHaveBeenCalled();

    await act(async () => {
      fireEvent.click(
        within(taskMenu).getByRole("menuitem", { name: "复制名字" }),
      );
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith("引体向上");
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
    expect(screen.getByRole("status")).toHaveTextContent("已复制");

    fireEvent.contextMenu(screen.getByText("买猫粮"));
    const todoMenu = screen.getByRole("menu", { name: "待办操作" });
    await act(async () => {
      fireEvent.click(
        within(todoMenu).getByRole("menuitem", { name: "复制名字" }),
      );
      await Promise.resolve();
    });

    expect(writeText).toHaveBeenCalledWith("买猫粮");
  });

  it("fits a wrapped menu above the pointer and allows internal scrolling", () => {
    render(<Today />);
    const bounds = vi.spyOn(HTMLElement.prototype, "getBoundingClientRect")
      .mockReturnValue(new DOMRect(0, 0, 208, 160));
    try {
      fireEvent.contextMenu(screen.getByText("引体向上"), {
        clientX: window.innerWidth - 10,
        clientY: window.innerHeight - 10,
      });
      const menu = screen.getByRole("menu");
      expect(menu).toHaveStyle({
        left: `${window.innerWidth - 218}px`,
        top: `${window.innerHeight - 170}px`,
      });
      fireEvent.scroll(menu);
      expect(menu).toBeInTheDocument();
      fireEvent.scroll(window);
      expect(menu).not.toBeInTheDocument();
    } finally {
      bounds.mockRestore();
    }
  });

  it("closes the right-click menu from the close button", () => {
    render(<Today />);

    fireEvent.contextMenu(screen.getByText("引体向上"));
    expect(screen.getByRole("menu", { name: "任务操作" })).toBeInTheDocument();

    fireEvent.click(screen.getByRole("button", { name: "关闭菜单" }));
    expect(screen.queryByRole("menu")).not.toBeInTheDocument();
  });
});
