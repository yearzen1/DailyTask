import {
  buildRotationIndex,
  materializePlan,
  normalizePerDay,
  planRotationEdit,
  validateRotationNames,
  type PlanSpec,
  type RotationEditMember,
} from "../domain/plan";
import { resolveTaskTypeId } from "../domain/taskTypes";
import type { RotationGroup, Task } from "../domain/types";
import { addDays } from "../domain/date";
import { useSettingsStore } from "../stores/settingsStore";
import { useTasksStore } from "../stores/tasksStore";

/**
 * 计划用例：把 PlanSpec 编译成任务并落库。
 * 单个计划只建 1 个任务；轮换计划先建 N 个任务，再写一条组元数据。
 *
 * 两步不是事务：组写入失败时任务已经存在，调用方负责提示；
 * 组只影响徽标，不影响任务的区间与打卡。
 *
 * 放在 app/ 而不是 store 里：这是一次跨 store 的用例编排，
 * store 之间仍然不互相 import。
 */
export async function createPlan(spec: PlanSpec): Promise<Task[]> {
  const created: Task[] = [];
  for (const input of materializePlan(spec)) {
    created.push(await useTasksStore.getState().create(input));
  }

  if (spec.kind === "rotation") {
    const { settings, update } = useSettingsStore.getState();
    const now = new Date().toISOString();
    await update({
      rotationGroups: [
        ...settings.rotationGroups,
        {
          id: crypto.randomUUID(),
          anchor: spec.anchor,
          perDay: normalizePerDay(spec.perDay, spec.names.length),
          taskIds: created.map((task) => task.id),
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
  }

  return created;
}

function groupTypeId(
  tasks: readonly Task[],
  group: RotationGroup,
): string {
  for (const taskId of group.taskIds) {
    const task = tasks.find((item) => item.id === taskId);
    if (task) {
      return resolveTaskTypeId(task);
    }
  }
  return "voluntary";
}

export interface UpdateRotationInput {
  groupId: string;
  /** 目标顺序；taskId 为 null 表示新动作。 */
  members: RotationEditMember[];
  perDay: number;
  today: string;
}

export interface UpdateRotationResult {
  /** 新计划生效的周期起点。 */
  effective: string;
}

/**
 * 编辑轮换组：改每天动作数、增删成员、调顺序、改名。
 * 从下一个周期起点生效；当前周期按旧计划跑完，历史区间与打卡不动。
 *
 * 和创建一样，任务写入与组写入不是同一事务；组写失败时组会失效，
 * 但任务已经按新计划排好，可再次保存修复。
 */
export async function updateRotationPlan(
  input: UpdateRotationInput,
): Promise<UpdateRotationResult> {
  const { settings, update } = useSettingsStore.getState();
  const group = settings.rotationGroups.find(
    (item) => item.id === input.groupId,
  );
  if (!group) {
    throw new Error("rotation-group-not-found");
  }

  const namesError = validateRotationNames(
    input.members.map((member) => member.name),
  );
  if (namesError) {
    throw new Error(namesError);
  }

  const tasks = useTasksStore.getState().tasks;
  const plan = planRotationEdit({
    group,
    tasks,
    members: input.members,
    perDay: input.perDay,
    today: input.today,
  });

  const storedPerDay = normalizePerDay(group.perDay, group.taskIds.length);
  const sameOrder =
    input.members.length === group.taskIds.length &&
    input.members.every(
      (member, index) => member.taskId === group.taskIds[index],
    );
  const sameNames = input.members.every((member) => {
    const task = tasks.find((item) => item.id === member.taskId);
    return task !== undefined && task.name === member.name.trim();
  });
  if (
    buildRotationIndex([group], tasks).size > 0 &&
    sameOrder &&
    sameNames &&
    storedPerDay === plan.perDay
  ) {
    return { effective: plan.effective };
  }

  const stopAt = addDays(plan.effective, -1);
  const typeId = groupTypeId(tasks, group);
  const store = useTasksStore.getState();
  const taskIds: string[] = [];

  for (const removed of plan.removed) {
    for (const intervalId of removed.discardIntervalIds) {
      await store.discardInterval(intervalId);
    }
    if (removed.closeOpen) {
      await store.closeInterval(removed.taskId, stopAt);
    }
  }

  for (const kept of plan.kept) {
    if (kept.create) {
      const created = await store.create({
        name: kept.name,
        typeId,
        startDate: kept.start,
        endDate: null,
        everyDays: plan.dayCount,
      });
      taskIds.push(created.id);
      continue;
    }

    const taskId = kept.taskId as string;
    for (const intervalId of kept.discardIntervalIds) {
      await store.discardInterval(intervalId);
    }
    if (kept.closeOpen) {
      await store.closeInterval(taskId, stopAt);
    }
    if (kept.rewriteIntervalId) {
      await store.updateInterval(kept.rewriteIntervalId, {
        start: kept.start,
        end: null,
        everyDays: plan.dayCount,
      });
    } else {
      await store.appendInterval(taskId, kept.start, plan.dayCount);
    }

    const before = tasks.find((task) => task.id === taskId);
    if (before && before.name !== kept.name) {
      await store.rename(taskId, kept.name, input.today, "rewrite-current");
    }
    taskIds.push(taskId);
  }

  await update({
    rotationGroups: settings.rotationGroups.map((item) =>
      item.id === group.id
        ? {
            ...item,
            anchor: plan.effective,
            perDay: plan.perDay,
            taskIds,
            updatedAt: new Date().toISOString(),
          }
        : item,
    ),
  });

  return { effective: plan.effective };
}

