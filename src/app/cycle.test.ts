import { beforeEach, describe, expect, it, vi } from "vitest";

import { addDays } from "../domain/date";
import type { CycleSchedule, Task, TaskType } from "../domain/types";
import { useTaskTypesStore } from "../stores/taskTypesStore";
import { useTasksStore } from "../stores/tasksStore";
import {
  assignTasksToTypeWithCycle,
  createCycleType,
  deleteTaskWithCycleCleanup,
  updateCyclePlan,
} from "./cycle";

const TODAY = "2026-12-15";
const NOW = "2026-12-15T00:00:00.000Z";

function task(
  id: string,
  name: string,
  typeId: string,
  start = "2026-12-14",
): Task {
  return {
    id,
    name,
    category: "voluntary",
    typeId,
    intervals: [
      { id: `${id}-i`, taskId: id, start, end: null, everyDays: 1 },
    ],
    order: 0,
    createdAt: NOW,
    updatedAt: NOW,
  };
}

function type(
  id: string,
  name: string,
  cycle?: CycleSchedule | null,
  parentId: string | null = "voluntary",
): TaskType {
  return {
    id,
    name,
    parentId,
    order: 0,
    systemKey: id === "voluntary" || id === "forced" ? id : null,
    color: null,
    ...(cycle ? { cycle } : {}),
    createdAt: NOW,
    updatedAt: NOW,
  };
}

const createTask = vi.fn(
  async (input: {
    name: string;
    typeId?: string;
    startDate: string;
    endDate?: string | null;
    everyDays?: number;
  }): Promise<Task> => {
    const created = task(
      `new-${input.name}`,
      input.name,
      input.typeId ?? "voluntary",
      input.startDate,
    );
    useTasksStore.setState({
      tasks: [...useTasksStore.getState().tasks, created],
    });
    return created;
  },
);

const createType = vi.fn(async (input: {
  name: string;
  parentId?: string | null;
  color?: TaskType["color"];
  cycle?: CycleSchedule | null;
}): Promise<TaskType> => {
  const created = type(
    `type-${input.name}`,
    input.name,
    input.cycle,
    input.parentId ?? null,
  );
  useTaskTypesStore.setState({
    types: [...useTaskTypesStore.getState().types, created],
  });
  return created;
});

const updateType = vi.fn(
  async (id: string, patch: { cycle?: CycleSchedule | null }) => {
    useTaskTypesStore.setState({
      types: useTaskTypesStore
        .getState()
        .types.map((item) =>
          item.id === id
            ? { ...item, cycle: patch.cycle ?? undefined }
            : item,
        ),
    });
  },
);

const assignType = vi.fn(async (taskIds: string[], typeId: string) => {
  const ids = new Set(taskIds);
  useTasksStore.setState({
    tasks: useTasksStore
      .getState()
      .tasks.map((item) =>
        ids.has(item.id) ? { ...item, typeId } : item,
      ),
  });
});

const removeTask = vi.fn(async (id: string) => {
  useTasksStore.setState({
    tasks: useTasksStore.getState().tasks.filter((item) => item.id !== id),
  });
});

describe("cycle use cases", () => {
  beforeEach(() => {
    createTask.mockClear();
    createType.mockClear();
    updateType.mockClear();
    assignType.mockClear();
    removeTask.mockClear();

    useTaskTypesStore.setState({
      types: [
        type("voluntary", "自愿"),
        type("forced", "被迫"),
        type("health", "健康"),
      ],
      create: createType,
      update: updateType,
    });
    useTasksStore.setState({
      tasks: [task("a", "深蹲", "health"), task("b", "卧推", "health")],
      create: createTask,
      assignType,
      update: vi.fn(async () => undefined),
      remove: removeTask,
    });
  });

  it("creates a leaf cycle type with new and existing tasks", async () => {
    const created = await createCycleType({
      name: "健身",
      parentId: "health",
      color: "green",
      anchor: "2026-12-14",
      days: [
        [{ taskId: "a", name: "深蹲" }, { taskId: null, name: "硬拉" }],
        [],
        [{ taskId: "a", name: "深蹲" }, { taskId: "b", name: "卧推" }],
      ],
    });

    expect(createTask).toHaveBeenCalledTimes(1);
    expect(createTask).toHaveBeenCalledWith({
      name: "硬拉",
      typeId: "health",
      startDate: "2026-12-14",
      endDate: null,
      everyDays: 1,
    });
    expect(createType).toHaveBeenCalledWith({
      name: "健身",
      parentId: "health",
      color: "green",
      cycle: {
        anchor: "2026-12-14",
        versions: [
          {
            effectiveFrom: "2026-12-14",
            days: [["a", "new-硬拉"], [], ["a", "b"]],
          },
        ],
      },
    });
    expect(assignType).toHaveBeenCalledWith(
      ["a", "new-硬拉", "b"],
      "type-健身",
    );
    expect(created.id).toBe("type-健身");
  });

  it("rejects invalid cycle drafts before writing", async () => {
    await expect(
      createCycleType({
        name: "健身",
        parentId: "health",
        anchor: "2026-12-14",
        days: [[{ taskId: null, name: "" }]],
      }),
    ).rejects.toThrow("empty-name");
    expect(createTask).not.toHaveBeenCalled();
    expect(createType).not.toHaveBeenCalled();
  });

  it("updates a cycle from tomorrow with new, moved-in and moved-out tasks", async () => {
    const existingType = type("fitness", "健身", {
      anchor: "2026-12-14",
      versions: [{ effectiveFrom: "2026-12-14", days: [["a"], ["b"]] }],
    });
    const other = task("c", "划船", "health");
    useTaskTypesStore.setState({
      types: [type("voluntary", "自愿"), existingType],
      update: updateType,
    });
    useTasksStore.setState({
      tasks: [
        task("a", "深蹲", "fitness"),
        task("b", "卧推", "fitness"),
        other,
      ],
      create: createTask,
      assignType,
    });

    const result = await updateCyclePlan({
      typeId: "fitness",
      today: TODAY,
      days: [
        [{ taskId: "a", name: "深蹲" }, { taskId: null, name: "肩推" }],
        [{ taskId: "c", name: "划船" }],
      ],
    });

    expect(result).toEqual({ effective: addDays(TODAY, 1) });
    expect(createTask).toHaveBeenCalledWith({
      name: "肩推",
      typeId: "fitness",
      startDate: "2026-12-16",
      endDate: null,
      everyDays: 1,
    });
    expect(updateType).toHaveBeenCalledWith("fitness", {
      cycle: {
        anchor: "2026-12-14",
        versions: [
          { effectiveFrom: "2026-12-14", days: [["a"], ["b"]] },
          {
            effectiveFrom: "2026-12-16",
            days: [["a", "new-肩推"], ["c"]],
          },
        ],
      },
    });
    expect(assignType).toHaveBeenCalledWith(
      expect.arrayContaining(["c", "new-肩推"]),
      "fitness",
    );
    expect(assignType).toHaveBeenCalledWith(["b"], "voluntary");
  });

  it("moves tasks out of a cycle by appending tomorrow's version", async () => {
    useTaskTypesStore.setState({
      types: [
        type("voluntary", "自愿"),
        type("health", "健康"),
        type("fitness", "健身", {
          anchor: "2026-12-14",
          versions: [{ effectiveFrom: "2026-12-14", days: [["a"], ["b"]] }],
        }),
      ],
      update: updateType,
    });

    await assignTasksToTypeWithCycle(["a"], "health", TODAY);

    expect(updateType).toHaveBeenCalledWith("fitness", {
      cycle: {
        anchor: "2026-12-14",
        versions: [
          { effectiveFrom: "2026-12-14", days: [["a"], ["b"]] },
          { effectiveFrom: "2026-12-16", days: [[], ["b"]] },
        ],
      },
    });
    expect(assignType).toHaveBeenCalledWith(["a"], "health");
  });

  it("clears the schedule when the last cycle member moves out", async () => {
    useTaskTypesStore.setState({
      types: [
        type("voluntary", "自愿"),
        type("health", "健康"),
        type("fitness", "健身", {
          anchor: "2026-12-14",
          versions: [{ effectiveFrom: "2026-12-14", days: [["a"]] }],
        }),
      ],
      update: updateType,
    });

    await assignTasksToTypeWithCycle(["a"], "health", TODAY);

    expect(updateType).toHaveBeenCalledWith("fitness", { cycle: null });
  });

  it("refuses generic assignment into a cycle type", async () => {
    useTaskTypesStore.setState({
      types: [
        type("voluntary", "自愿"),
        type("fitness", "健身", {
          anchor: "2026-12-14",
          versions: [{ effectiveFrom: "2026-12-14", days: [["a"]] }],
        }),
      ],
      update: updateType,
    });

    await expect(
      assignTasksToTypeWithCycle(["b"], "fitness", TODAY),
    ).rejects.toThrow("target-is-cycle");
    expect(assignType).not.toHaveBeenCalled();
  });

  it("removes deleted tasks from future cycle days without rebalancing", async () => {
    useTaskTypesStore.setState({
      types: [
        type("voluntary", "自愿"),
        type("fitness", "健身", {
          anchor: "2026-12-14",
          versions: [{ effectiveFrom: "2026-12-14", days: [["a"], ["b"]] }],
        }),
      ],
      update: updateType,
    });

    await deleteTaskWithCycleCleanup("a", "confirmation" as never, TODAY);

    expect(removeTask).toHaveBeenCalledWith("a", "confirmation");
    expect(updateType).toHaveBeenCalledWith("fitness", {
      cycle: {
        anchor: "2026-12-14",
        versions: [
          { effectiveFrom: "2026-12-14", days: [["a"], ["b"]] },
          { effectiveFrom: "2026-12-16", days: [[], ["b"]] },
        ],
      },
    });
  });
});
