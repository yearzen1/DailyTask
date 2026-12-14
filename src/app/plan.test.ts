import { beforeEach, describe, expect, it, vi } from "vitest";

import type { RotationGroup, Settings, Task } from "../domain/types";
import { DEFAULT_SETTINGS } from "../domain/types";
import { useSettingsStore } from "../stores/settingsStore";
import { useTasksStore } from "../stores/tasksStore";
import { createPlan, updateRotationPlan } from "./plan";

const create = vi.fn(
  async (input: {
    name: string;
    typeId?: string;
    startDate: string;
    endDate?: string | null;
    everyDays?: number;
  }): Promise<Task> => {
    const task: Task = {
      id: `id-${input.name}`,
      name: input.name,
      typeId: input.typeId ?? "voluntary",
      category: "voluntary",
      intervals: [
        {
          id: `interval-${input.name}`,
          taskId: `id-${input.name}`,
          start: input.startDate,
          end: input.endDate ?? null,
          everyDays: input.everyDays ?? 1,
        },
      ],
      order: 0,
      createdAt: "2026-12-14T00:00:00.000Z",
      updatedAt: "2026-12-14T00:00:00.000Z",
    };
    useTasksStore.setState({
      tasks: [...useTasksStore.getState().tasks, task],
    });
    return task;
  },
);

const update = vi.fn(async (patch: Partial<Settings>) => {
  useSettingsStore.setState((state) => ({
    settings: { ...state.settings, ...patch },
  }));
});

describe("createPlan", () => {
  beforeEach(() => {
    create.mockClear();
    update.mockClear();
    useTasksStore.setState({ tasks: [], loaded: true, create });
    useSettingsStore.setState({
      settings: DEFAULT_SETTINGS,
      loaded: true,
      update,
    });
  });

  it("creates one task for a single plan and writes no group", async () => {
    const tasks = await createPlan({
      kind: "single",
      typeId: "health",
      anchor: "2026-12-14",
      name: "跑步",
      everyDays: 1,
      end: null,
    });

    expect(create).toHaveBeenCalledTimes(1);
    expect(create).toHaveBeenCalledWith({
      name: "跑步",
      typeId: "health",
      startDate: "2026-12-14",
      endDate: null,
      everyDays: 1,
    });
    expect(update).not.toHaveBeenCalled();
    expect(tasks).toHaveLength(1);
  });

  it("creates every rotation member and stores the group", async () => {
    await createPlan({
      kind: "rotation",
      typeId: "health",
      anchor: "2026-12-14",
      names: ["深蹲", "卧推", "硬拉"],
      perDay: 1,
    });

    expect(create).toHaveBeenCalledTimes(3);
    expect(create.mock.calls.map(([input]) => input)).toEqual([
      {
        name: "深蹲",
        typeId: "health",
        startDate: "2026-12-14",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "卧推",
        typeId: "health",
        startDate: "2026-12-15",
        endDate: null,
        everyDays: 3,
      },
      {
        name: "硬拉",
        typeId: "health",
        startDate: "2026-12-16",
        endDate: null,
        everyDays: 3,
      },
    ]);

    expect(update).toHaveBeenCalledTimes(1);
    const [{ rotationGroups }] = update.mock.calls[0] as [
      { rotationGroups: { anchor: string; taskIds: string[] }[] },
    ];
    expect(rotationGroups).toHaveLength(1);
    expect(rotationGroups[0]).toMatchObject({
      anchor: "2026-12-14",
      perDay: 1,
      taskIds: ["id-深蹲", "id-卧推", "id-硬拉"],
    });
  });

  it("stores per-day and groups same-day members", async () => {
    await createPlan({
      kind: "rotation",
      typeId: "health",
      anchor: "2026-12-14",
      names: ["深蹲", "卧推", "硬拉"],
      perDay: 2,
    });

    expect(create.mock.calls.map(([input]) => input)).toEqual([
      {
        name: "深蹲",
        typeId: "health",
        startDate: "2026-12-14",
        endDate: null,
        everyDays: 2,
      },
      {
        name: "卧推",
        typeId: "health",
        startDate: "2026-12-14",
        endDate: null,
        everyDays: 2,
      },
      {
        name: "硬拉",
        typeId: "health",
        startDate: "2026-12-15",
        endDate: null,
        everyDays: 2,
      },
    ]);
    expect(update.mock.calls[0][0]).toMatchObject({
      rotationGroups: [expect.objectContaining({ perDay: 2 })],
    });
  });

  it("keeps the created tasks and rethrows when the group write fails", async () => {
    update.mockRejectedValueOnce(new Error("db is locked"));

    await expect(
      createPlan({
        kind: "rotation",
        typeId: "health",
        anchor: "2026-12-14",
        names: ["深蹲", "卧推"],
        perDay: 1,
      }),
    ).rejects.toThrow("db is locked");

    expect(create).toHaveBeenCalledTimes(2);
    expect(useTasksStore.getState().tasks).toHaveLength(2);
  });
});

const closeInterval = vi.fn(async () => undefined);
const appendInterval = vi.fn(async () => undefined);
const updateInterval = vi.fn(async () => undefined);
const discardInterval = vi.fn(async () => undefined);
const rename = vi.fn(async () => undefined);

function rotationTask(
  id: string,
  name: string,
  start: string,
  everyDays = 3,
): Task {
  return {
    id,
    name,
    typeId: "voluntary",
    category: "voluntary",
    intervals: [
      {
        id: `${id}-0`,
        taskId: id,
        start,
        end: null,
        everyDays,
      },
    ],
    order: 0,
    createdAt: "2026-12-01T00:00:00.000Z",
    updatedAt: "2026-12-01T00:00:00.000Z",
  };
}

function dailyGroup(overrides: Partial<RotationGroup> = {}): RotationGroup {
  return {
    id: "g1",
    anchor: "2026-12-14",
    perDay: 1,
    taskIds: ["a", "b", "c"],
    createdAt: "2026-12-14T00:00:00.000Z",
    updatedAt: "2026-12-14T00:00:00.000Z",
    ...overrides,
  };
}

function setupRotation(
  group: RotationGroup,
  tasks: Task[],
  groupUpdate = update,
) {
  useTasksStore.setState({
    tasks,
    loaded: true,
    create,
    closeInterval,
    appendInterval,
    updateInterval,
    discardInterval,
    rename,
  });
  useSettingsStore.setState({
    settings: { ...DEFAULT_SETTINGS, rotationGroups: [group] },
    loaded: true,
    update: groupUpdate,
  });
}

describe("updateRotationPlan", () => {
  beforeEach(() => {
    create.mockClear();
    update.mockClear();
    closeInterval.mockClear();
    appendInterval.mockClear();
    updateInterval.mockClear();
    discardInterval.mockClear();
    rename.mockClear();
  });

  it("closes the current cycle and appends the new order", async () => {
    setupRotation(dailyGroup(), [
      rotationTask("a", "深蹲", "2026-12-14"),
      rotationTask("b", "卧推", "2026-12-15"),
      rotationTask("c", "硬拉", "2026-12-16"),
    ]);

    const result = await updateRotationPlan({
      groupId: "g1",
      members: [
        { taskId: "c", name: "硬拉" },
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
      ],
      perDay: 1,
      today: "2026-12-15",
    });

    expect(result).toEqual({ effective: "2026-12-17" });
    expect(closeInterval.mock.calls).toEqual([
      ["c", "2026-12-16"],
      ["a", "2026-12-16"],
      ["b", "2026-12-16"],
    ]);
    expect(appendInterval.mock.calls).toEqual([
      ["c", "2026-12-17", 3],
      ["a", "2026-12-18", 3],
      ["b", "2026-12-19", 3],
    ]);
    expect(create).not.toHaveBeenCalled();
    expect(update).toHaveBeenCalledWith({
      rotationGroups: [
        expect.objectContaining({
          id: "g1",
          anchor: "2026-12-17",
          perDay: 1,
          taskIds: ["c", "a", "b"],
        }),
      ],
    });
  });

  it("creates new members with the group type and new interval count", async () => {
    setupRotation(dailyGroup(), [
      rotationTask("a", "深蹲", "2026-12-14"),
      rotationTask("b", "卧推", "2026-12-15"),
      rotationTask("c", "硬拉", "2026-12-16"),
    ]);

    await updateRotationPlan({
      groupId: "g1",
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
        { taskId: null, name: "划船" },
      ],
      perDay: 1,
      today: "2026-12-15",
    });

    expect(create).toHaveBeenCalledWith({
      name: "划船",
      typeId: "voluntary",
      startDate: "2026-12-20",
      endDate: null,
      everyDays: 4,
    });
    expect(appendInterval).toHaveBeenCalledWith("a", "2026-12-17", 4);
    expect(update.mock.calls[0][0]).toMatchObject({
      rotationGroups: [
        expect.objectContaining({
          taskIds: ["a", "b", "c", "id-划船"],
        }),
      ],
    });
  });

  it("removes a started member without deleting the task", async () => {
    setupRotation(dailyGroup(), [
      rotationTask("a", "深蹲", "2026-12-14"),
      rotationTask("b", "卧推", "2026-12-15"),
      rotationTask("c", "硬拉", "2026-12-16"),
    ]);

    await updateRotationPlan({
      groupId: "g1",
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today: "2026-12-15",
    });

    expect(closeInterval).toHaveBeenCalledWith("b", "2026-12-16");
    expect(discardInterval).not.toHaveBeenCalled();
    expect(create).not.toHaveBeenCalled();
    expect(update.mock.calls[0][0]).toMatchObject({
      rotationGroups: [expect.objectContaining({ taskIds: ["a", "c"] })],
    });
    expect(useTasksStore.getState().tasks).toHaveLength(3);
  });

  it("rewrites future intervals and discards removed ones before start", async () => {
    setupRotation(
      dailyGroup({
        anchor: "2026-12-20",
        taskIds: ["a", "b", "c"],
      }),
      [
        rotationTask("a", "深蹲", "2026-12-20"),
        rotationTask("b", "卧推", "2026-12-21"),
        rotationTask("c", "硬拉", "2026-12-22"),
      ],
    );

    await updateRotationPlan({
      groupId: "g1",
      members: [
        { taskId: "c", name: "硬拉" },
        { taskId: "b", name: "卧推" },
      ],
      perDay: 1,
      today: "2026-12-14",
    });

    expect(discardInterval).toHaveBeenCalledWith("a-0");
    expect(closeInterval).not.toHaveBeenCalled();
    expect(appendInterval).not.toHaveBeenCalled();
    expect(updateInterval.mock.calls).toEqual([
      ["c-0", { start: "2026-12-20", end: null, everyDays: 2 }],
      ["b-0", { start: "2026-12-21", end: null, everyDays: 2 }],
    ]);
  });

  it("renames edited members with typo mode", async () => {
    setupRotation(dailyGroup(), [
      rotationTask("a", "腿", "2026-12-14"),
      rotationTask("b", "卧推", "2026-12-15"),
      rotationTask("c", "硬拉", "2026-12-16"),
    ]);

    await updateRotationPlan({
      groupId: "g1",
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today: "2026-12-15",
    });

    expect(rename).toHaveBeenCalledWith(
      "a",
      "深蹲",
      "2026-12-15",
      "rewrite-current",
    );
  });

  it("skips writes when nothing changed", async () => {
    setupRotation(dailyGroup(), [
      rotationTask("a", "深蹲", "2026-12-14"),
      rotationTask("b", "卧推", "2026-12-15"),
      rotationTask("c", "硬拉", "2026-12-16"),
    ]);

    const result = await updateRotationPlan({
      groupId: "g1",
      members: [
        { taskId: "a", name: "深蹲" },
        { taskId: "b", name: "卧推" },
        { taskId: "c", name: "硬拉" },
      ],
      perDay: 1,
      today: "2026-12-15",
    });

    expect(result).toEqual({ effective: "2026-12-17" });
    expect(closeInterval).not.toHaveBeenCalled();
    expect(appendInterval).not.toHaveBeenCalled();
    expect(updateInterval).not.toHaveBeenCalled();
    expect(discardInterval).not.toHaveBeenCalled();
    expect(rename).not.toHaveBeenCalled();
    expect(update).not.toHaveBeenCalled();
  });
});

