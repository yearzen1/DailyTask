import { MIN_ROTATION_MEMBERS, pruneRotationGroups } from "../domain/plan";
import type { Task } from "../domain/types";
import type { DeleteConfirmation } from "../shared/deleteConfirmation";
import { useSettingsStore } from "../stores/settingsStore";
import { useTasksStore } from "../stores/tasksStore";
import { updateRotationPlan } from "./plan";

/**
 * 删除任务后同步轮换组：
 * - 剩余现存成员 ≥ 2：从下一个周期起点自动重排；
 * - 剩余 < 2：解散组，最后任务保留自己的区间。
 *
 * 组写入失败只记录日志，不让删除弹窗误报：任务已经删掉了，
 * 启动/打开任务管理时的孤儿清理会兜底。
 */
export async function deleteTaskWithRotationCleanup(
  taskId: string,
  confirmation: DeleteConfirmation,
  today: string,
): Promise<void> {
  await useTasksStore.getState().remove(taskId, confirmation);

  const { settings, update } = useSettingsStore.getState();
  const group = settings.rotationGroups.find((item) =>
    item.taskIds.includes(taskId),
  );
  if (!group) {
    return;
  }

  const tasks = useTasksStore.getState().tasks;
  const members = group.taskIds
    .filter((id) => id !== taskId)
    .map((id) => tasks.find((task) => task.id === id))
    .filter((task): task is Task => task !== undefined)
    .map((task) => ({ taskId: task.id, name: task.name }));

  try {
    if (members.length < MIN_ROTATION_MEMBERS) {
      await update({
        rotationGroups: settings.rotationGroups.filter(
          (item) => item.id !== group.id,
        ),
      });
      return;
    }

    await updateRotationPlan({
      groupId: group.id,
      members,
      perDay: group.perDay,
      today,
    });
  } catch (error) {
    console.error("[rotation] 删除任务后更新轮换组失败", error);
  }
}

/**
 * 清理孤儿组：现存成员少于 2 的组整条删除。
 * 启动、打开任务管理、导入后调用；失败只记录日志，不阻塞主流程。
 */
export async function pruneOrphanRotationGroups(): Promise<void> {
  const { settings, update } = useSettingsStore.getState();
  const tasks = useTasksStore.getState().tasks;
  const next = pruneRotationGroups(settings.rotationGroups, tasks);
  if (next.length === settings.rotationGroups.length) {
    return;
  }

  try {
    await update({ rotationGroups: next });
  } catch (error) {
    console.error("[rotation] 清理孤儿轮换组失败", error);
  }
}
