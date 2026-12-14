import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RotationGroup, Settings, Task } from "../domain/types";
import { DEFAULT_SETTINGS } from "../domain/types";
import type { DeleteConfirmation } from "../shared/deleteConfirmation";
import { useSettingsStore } from "../stores/settingsStore";
import { useTasksStore } from "../stores/tasksStore";
import {
  deleteTaskWithRotationCleanup,
  pruneOrphanRotationGroups,
} from "./rotation";

const confirmation = {} as DeleteConfirmation;

function task(
  id: string,
  name: string,
  start: string,
  everyDays: number,
): Task {
  return {
    id,
    name,
    typeId: "voluntary",
    category: "voluntary",
    intervals: [
      { id: `${id}-0`, taskId: id, start, end: null, everyDays },
    ],
    order: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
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

const remove = vi.fn(async (taskId: string) => {
  useTasksStore.setState({
    tasks: useTasksStore.getState().tasks.filter((item) => item.id !== taskId),
  });
});
const create = vi.fn();
const closeInterval = vi.fn(async () => undefined);
const appendInterval = vi.fn(async () => undefined);
const updateInterval = vi.fn(async () => undefined);
const discardInterval = vi.fn(async () => undefined);
const rename = vi.fn(async () => undefined);

const update = vi.fn(async (patch: Partial<Settings>) => {
  useSettingsStore.setState((state) => ({
    settings: { ...state.settings, ...patch },
  }));
});

function setup(groups: RotationGroup[], tasks: Task[], groupUpdate = update) {
  useTasksStore.setState({
    tasks,
    loaded: true,
    create,
    remove,
    closeInterval,
    appendInterval,
    updateInterval,
    discardInterval,
    rename,
  });
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, rotationGroups: groups },
    loaded: true,
    update: groupUpdate,
  });
}

const fourMemberTasks = [
  task("a", "深蹲", "2026-12-14", 4),
  task("b", "卧推", "2026-12-15", 4),
  task("c", "硬拉", "2026-12-16", 4),
  task("d", "划船", "2026-12-17", 4),
];

describe("deleteTaskWithRotationCleanup", () => {
  beforeEach(() => {
    remove.mockClear();
    create.mockClear();
    closeInterval.mockClear();
    appendInterval.mockClear();
    updateInterval.mockClear();
    discardInterval.mockClear();
    rename.mockClear();
    update.mockClear();
  });

  it("does not touch settings for a task outside any group", async () => {
    setup([], [task("t1", "阅读", "2026-12-14", 1)]);

    await deleteTaskWithRotationCleanup("t1", confirmation, "2026-12-15");

    expect(remove).toHaveBeenCalledWith("t1", confirmation);
    expect(update).not.toHaveBeenCalled();
  });

  it("rebalances the remaining members from the next cycle", async () => {
    setup([group(["a", "b", "c", "d"])], fourMemberTasks);

    await deleteTaskWithRotationCleanup("b", confirmation, "2026-12-15");

    expect(remove).toHaveBeenCalledWith("b", confirmation);
    expect(closeInterval.mock.calls).toEqual([
      ["a", "2026-12-17"],
      ["c", "2026-12-17"],
      ["d", "2026-12-17"],
    ]);
    expect(appendInterval.mock.calls).toEqual([
      ["a", "2026-12-18", 3],
      ["c", "2026-12-19", 3],
      ["d", "2026-12-20", 3],
    ]);
    expect(update).toHaveBeenCalledWith({
      rotationGroups: [
        expect.objectContaining({
          id: "g1",
          anchor: "2026-12-18",
          perDay: 1,
          taskIds: ["a", "c", "d"],
        }),
      ],
    });
  });

  it("dissolves the group when fewer than two members remain", async () => {
    setup(
      [group(["a", "b"])],
      [
        task("a", "深蹲", "2026-12-14", 2),
        task("b", "卧推", "2026-12-15", 2),
      ],
    );

    await deleteTaskWithRotationCleanup("b", confirmation, "2026-12-15");

    expect(closeInterval).not.toHaveBeenCalled();
    expect(appendInterval).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({ rotationGroups: [] });
    expect(useTasksStore.getState().tasks.map((item) => item.id)).toEqual(["a"]);
  });

  it("drops a one-member group when its last task is deleted", async () => {
    setup([group(["a"])], [task("a", "深蹲", "2026-12-14", 2)]);

    await deleteTaskWithRotationCleanup("a", confirmation, "2026-12-15");

    expect(update).toHaveBeenCalledWith({ rotationGroups: [] });
  });

  it("keeps the delete successful when the group write fails", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    update.mockRejectedValueOnce(new Error("database is locked"));
    setup([group(["a", "b", "c", "d"])], fourMemberTasks);

    await expect(
      deleteTaskWithRotationCleanup("b", confirmation, "2026-12-15"),
    ).resolves.toBeUndefined();

    expect(remove).toHaveBeenCalledWith("b", confirmation);
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});

describe("pruneOrphanRotationGroups", () => {
  beforeEach(() => {
    update.mockClear();
  });

  it("drops groups with fewer than two existing members", async () => {
    setup(
      [
        group(["a", "b"], "2026-12-14", 1, "keep"),
        group(["c", "missing"], "2026-12-14", 1, "drop"),
        group(["missing", "gone"], "2026-12-14", 1, "empty"),
      ],
      [
        task("a", "深蹲", "2026-12-14", 2),
        task("b", "卧推", "2026-12-15", 2),
        task("c", "硬拉", "2026-12-16", 2),
      ],
    );

    await pruneOrphanRotationGroups();

    expect(update).toHaveBeenCalledWith({
      rotationGroups: [expect.objectContaining({ id: "keep" })],
    });
  });

  it("does not write when every group has two or more members", async () => {
    setup(
      [group(["a", "b"])],
      [
        task("a", "深蹲", "2026-12-14", 2),
        task("b", "卧推", "2026-12-15", 2),
      ],
    );

    await pruneOrphanRotationGroups();

    expect(update).not.toHaveBeenCalled();
  });

  it("swallows settings failures so startup is not blocked", async () => {
    const consoleError = vi.spyOn(console, "error").mockImplementation(() => {});
    update.mockRejectedValueOnce(new Error("database is locked"));
    setup([group(["a", "b"])], [task("a", "深蹲", "2026-12-14", 2)]);

    await expect(pruneOrphanRotationGroups()).resolves.toBeUndefined();
    expect(consoleError).toHaveBeenCalled();
    consoleError.mockRestore();
  });
});
