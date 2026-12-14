import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Settings, Task } from "../domain/types";
import { DEFAULT_SETTINGS } from "../domain/types";
import { useSettingsStore } from "../stores/settingsStore";
import { useTasksStore } from "../stores/tasksStore";
import { createPlan } from "./plan";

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
      taskIds: ["id-深蹲", "id-卧推", "id-硬拉"],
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
      }),
    ).rejects.toThrow("db is locked");

    expect(create).toHaveBeenCalledTimes(2);
    expect(useTasksStore.getState().tasks).toHaveLength(2);
  });
});
