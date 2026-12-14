import { materializePlan, type PlanSpec } from "../domain/plan";
import type { Task } from "../domain/types";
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
          taskIds: created.map((task) => task.id),
          createdAt: now,
          updatedAt: now,
        },
      ],
    });
  }

  return created;
}
