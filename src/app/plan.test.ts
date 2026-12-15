import { beforeEach, describe, expect, it, vi } from "vitest";

import type { Task } from "../domain/types";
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

describe("createPlan", () => {
  beforeEach(() => {
    create.mockClear();
    useTasksStore.setState({ tasks: [], loaded: true, create });
  });

  it("creates one task for a single plan", async () => {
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
    expect(tasks).toHaveLength(1);
  });
});
