import { materializePlan, type PlanSpec } from "../domain/plan";
import type { Task } from "../domain/types";
import { useTasksStore } from "../stores/tasksStore";

/**
 * 计划用例：把 PlanSpec 编译成任务并落库。
 * 只负责新建单个普通任务；循环类型走 app/cycle.ts。
 */
export async function createPlan(spec: PlanSpec): Promise<Task[]> {
  const created: Task[] = [];
  for (const input of materializePlan(spec)) {
    created.push(await useTasksStore.getState().create(input));
  }
  return created;
}
