import {
  createCycleSchedule,
  nextCycleVersion,
  validateCycleDays,
  type CycleItemDraft,
} from "../domain/cycle";
import { addDays, isDateString } from "../domain/date";
import { resolveTaskTypeId } from "../domain/taskTypes";
import type {
  CycleSchedule,
  Task,
  TaskType,
  TaskTypeColor,
} from "../domain/types";
import type { DeleteConfirmation } from "../shared/deleteConfirmation";
import { useTaskTypesStore } from "../stores/taskTypesStore";
import { useTasksStore } from "../stores/tasksStore";

export type CycleEditorDay = CycleItemDraft[];

export interface CreateCycleTypeInput {
  name: string;
  parentId: string | null;
  color?: TaskTypeColor | null;
  anchor: string;
  days: CycleEditorDay[];
}

export interface UpdateCyclePlanInput {
  typeId: string;
  days: CycleEditorDay[];
  today: string;
}

function ordinaryTypeId(
  types: readonly TaskType[],
  preferredId: string | null,
): string {
  const preferred = types.find((type) => type.id === preferredId);
  if (preferred && !preferred.cycle) {
    return preferred.id;
  }
  const fallback =
    types.find((type) => type.id === "voluntary" && !type.cycle) ??
    types.find((type) => type.id === "forced" && !type.cycle) ??
    types.find((type) => !type.cycle);
  return fallback?.id ?? "voluntary";
}

function tasksById(tasks: readonly Task[]): Map<string, Task> {
  return new Map(tasks.map((task) => [task.id, task]));
}

function validateDraft(
  days: readonly CycleEditorDay[],
  tasks: readonly Task[],
): void {
  const error = validateCycleDays(days, tasksById(tasks));
  if (error) {
    throw new Error(error);
  }
}

function latestDays(type: TaskType): string[][] {
  const versions = type.cycle?.versions ?? [];
  const latest = versions[versions.length - 1];
  return latest ? latest.days : [];
}

function memberIdsOf(days: readonly (readonly string[])[]): Set<string> {
  const ids = new Set<string>();
  for (const day of days) {
    for (const id of day) {
      ids.add(id);
    }
  }
  return ids;
}

function containsTask(schedule: CycleSchedule, taskId: string): boolean {
  const latest = schedule.versions[schedule.versions.length - 1];
  return latest ? latest.days.some((day) => day.includes(taskId)) : false;
}

/** 新建循环类型：先建新任务，再建带日程的类型，最后把成员移入该类型。 */
export async function createCycleType(
  input: CreateCycleTypeInput,
): Promise<TaskType> {
  if (input.name.trim() === "") {
    throw new Error("empty-name");
  }
  if (!isDateString(input.anchor)) {
    throw new Error("bad-anchor");
  }
  const tasksStore = useTasksStore.getState();
  const typesStore = useTaskTypesStore.getState();
  validateDraft(input.days, tasksStore.tasks);

  const tempTypeId = ordinaryTypeId(typesStore.types, input.parentId);
  const memberIds: string[] = [];
  const finalDays: string[][] = [];

  for (const day of input.days) {
    const ids: string[] = [];
    for (const item of day) {
      if (item.taskId !== null) {
        ids.push(item.taskId);
        memberIds.push(item.taskId);
        continue;
      }
      const created = await useTasksStore.getState().create({
        name: item.name.trim(),
        typeId: tempTypeId,
        startDate: input.anchor,
        endDate: null,
        everyDays: 1,
      });
      ids.push(created.id);
      memberIds.push(created.id);
    }
    finalDays.push(ids);
  }

  const cycle = createCycleSchedule(input.anchor, finalDays);
  const cycleType = await useTaskTypesStore.getState().create({
    name: input.name.trim(),
    parentId: input.parentId,
    color: input.color ?? null,
    cycle,
  });

  if (memberIds.length > 0) {
    await useTasksStore
      .getState()
      .assignType([...new Set(memberIds)], cycleType.id);
  }
  return cycleType;
}

/**
 * 编辑循环类型：从明天起追加/替换版本；新任务建立、移入/移出任务归属。
 * 不改任何任务区间与历史打卡。
 */
export async function updateCyclePlan(
  input: UpdateCyclePlanInput,
): Promise<{ effective: string }> {
  const typesStore = useTaskTypesStore.getState();
  const type = typesStore.types.find((item) => item.id === input.typeId);
  if (!type?.cycle) {
    throw new Error("cycle-type-not-found");
  }
  const tasksStore = useTasksStore.getState();
  validateDraft(input.days, tasksStore.tasks);

  const currentMemberIds = memberIdsOf(latestDays(type));
  const tomorrow = addDays(input.today, 1);
  const effectiveFrom =
    tomorrow < type.cycle.anchor ? type.cycle.anchor : tomorrow;
  const addedExisting: string[] = [];
  const finalDays: string[][] = [];

  for (const day of input.days) {
    const ids: string[] = [];
    for (const item of day) {
      if (item.taskId !== null) {
        ids.push(item.taskId);
        if (!currentMemberIds.has(item.taskId)) {
          addedExisting.push(item.taskId);
        }
        continue;
      }
      const created = await useTasksStore.getState().create({
        name: item.name.trim(),
        typeId: type.id,
        startDate: effectiveFrom,
        endDate: null,
        everyDays: 1,
      });
      ids.push(created.id);
      addedExisting.push(created.id);
    }
    finalDays.push(ids);
  }

  const nextSchedule = nextCycleVersion(
    type.cycle,
    finalDays,
    effectiveFrom,
  );
  await useTaskTypesStore.getState().update(type.id, {
    cycle: nextSchedule,
  });

  const nextIds = memberIdsOf(finalDays);
  const removed = [...currentMemberIds].filter((id) => !nextIds.has(id));
  if (addedExisting.length > 0) {
    await useTasksStore
      .getState()
      .assignType([...new Set(addedExisting)], type.id);
  }
  if (removed.length > 0) {
    const fallback = ordinaryTypeId(
      useTaskTypesStore.getState().types,
      type.parentId,
    );
    await useTasksStore.getState().assignType(removed, fallback);
  }

  return { effective: effectiveFrom };
}

/**
 * 把任务移到目标类型：
 * - 目标是循环类型：拒绝，加入循环必须走循环编辑器
 * - 来源是循环类型：追加明天生效的版本去掉这些任务；所有天为空则清空日程
 */
export async function assignTasksToTypeWithCycle(
  taskIds: string[],
  targetTypeId: string,
  today: string,
): Promise<void> {
  if (taskIds.length === 0) {
    return;
  }
  const typesStore = useTaskTypesStore.getState();
  const target = typesStore.types.find((type) => type.id === targetTypeId);
  if (target?.cycle) {
    throw new Error("target-is-cycle");
  }

  const removing = new Set(taskIds);
  const tomorrow = addDays(today, 1);
  for (const type of [...typesStore.types]) {
    if (!type.cycle) {
      continue;
    }
    const latest = type.cycle.versions[type.cycle.versions.length - 1];
    if (!latest || !latest.days.some((day) => day.some((id) => removing.has(id)))) {
      continue;
    }
    const effectiveFrom =
      tomorrow < type.cycle.anchor ? type.cycle.anchor : tomorrow;
    const nextDays = latest.days.map((day) =>
      day.filter((id) => !removing.has(id)),
    );
    const hasAny = nextDays.some((day) => day.length > 0);
    await useTaskTypesStore.getState().update(type.id, {
      cycle: hasAny
        ? nextCycleVersion(type.cycle, nextDays, effectiveFrom)
        : null,
    });
  }

  await useTasksStore.getState().assignType(taskIds, targetTypeId);
}

/**
 * 删除任务：正常删除后尽力把它从各循环类型最新日程的明天版本里去掉。
 * 日程清理失败只记日志，不阻断删除；运行时忽略不存在的任务 id。
 */
export async function deleteTaskWithCycleCleanup(
  taskId: string,
  confirmation: DeleteConfirmation,
  today: string,
): Promise<void> {
  await useTasksStore.getState().remove(taskId, confirmation);

  const tomorrow = addDays(today, 1);
  const types = useTaskTypesStore.getState().types;
  const remainingTaskIds = new Set(
    useTasksStore.getState().tasks.map((task) => task.id),
  );

  for (const type of types) {
    if (!type.cycle || !containsTask(type.cycle, taskId)) {
      continue;
    }
    const effectiveFrom =
      tomorrow < type.cycle.anchor ? type.cycle.anchor : tomorrow;
    const latest = type.cycle.versions[type.cycle.versions.length - 1];
    const nextDays = latest.days.map((day) =>
      day.filter((id) => id !== taskId),
    );
    const remaining = [...memberIdsOf(nextDays)].filter((id) =>
      remainingTaskIds.has(id),
    );
    try {
      await useTaskTypesStore.getState().update(type.id, {
        cycle:
          remaining.length === 0
            ? null
            : nextCycleVersion(type.cycle, nextDays, effectiveFrom),
      });
    } catch (error) {
      console.error("[cycle] 删除任务后更新循环日程失败", error);
    }
  }
}

/** 供 UI 展示/测试的普通类型回退目标。 */
export function fallbackOrdinaryTypeId(
  types: readonly TaskType[],
  parentId: string | null,
): string {
  return ordinaryTypeId(types, parentId);
}

/** 任务当前是否属于某个循环类型（按当前 typeId，不含历史日程）。 */
export function isTaskInCycleType(
  task: Pick<Task, "category"> & { typeId?: string | null },
  types: readonly TaskType[],
): boolean {
  const typeId = resolveTaskTypeId(task);
  return Boolean(types.find((type) => type.id === typeId)?.cycle);
}
