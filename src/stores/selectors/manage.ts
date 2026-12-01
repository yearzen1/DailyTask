import { useMemo } from "react";

import { logicalToday } from "../../domain/date";
import {
  DEFAULT_TASK_TYPES,
  buildTypeTree,
  flattenTypeTree,
  resolveTaskTypeId,
  resolveTaskTypes,
  type TypeNode,
} from "../../domain/taskTypes";
import type { Task, TaskType } from "../../domain/types";
import { useDayNow } from "../dayStore";
import { useSettingsStore } from "../settingsStore";
import { useTaskTypesStore } from "../taskTypesStore";
import { useTasksStore } from "../tasksStore";

export type ManageStatus =
  | "active"
  | "scheduled"
  | "endingToday"
  | "endingLater"
  | "disabled";

export interface ManageRow {
  task: Task;
  status: ManageStatus;
  /** 叶子类型；旧数据回退到内置类型。 */
  type: TaskType;
  /** 从根到叶的完整路径，用于悬停显示与筛选。 */
  typePath: TaskType[];
  /** 最新一段区间的起止日期。 */
  start: string;
  end: string | null;
  /** 最新一段区间的间隔天数；1 = 每天。 */
  everyDays: number;
  /** 是否还有未结束（end = null）的区间；决定操作列给「停用」还是「重新启用」。 */
  hasOpen: boolean;
  intervalCount: number;
}

/**
 * 任务管理表（Requirements §4.5）：一行一个任务，显示最新区间的起止；
 * 多段区间只展示最后一段，用「N 段」提示历史段仍保留。
 */
export function buildManageRows(
  tasks: Task[],
  today: string,
  types: readonly TaskType[] = DEFAULT_TASK_TYPES,
): ManageRow[] {
  const tree = resolveTaskTypes(types);
  const pathById = new Map(
    flattenTypeTree(tree).map((node) => [node.type.id, node.path]),
  );
  const fallback = new Map(tree.map((type) => [type.id, type]));

  return [...tasks]
    .sort((a, b) => a.order - b.order || a.createdAt.localeCompare(b.createdAt))
    .map((task) => {
      const typeId = resolveTaskTypeId(task);
      const path =
        pathById.get(typeId) ??
        pathById.get(task.category) ?? [fallback.get(task.category) as TaskType];
      const type = path[path.length - 1];
      const sorted = [...task.intervals].sort((a, b) =>
        a.start.localeCompare(b.start),
      );
      const latest = sorted[sorted.length - 1] ?? null;
      const hasOpen = task.intervals.some((interval) => interval.end === null);
      const end = latest?.end ?? null;

      let status: ManageStatus;
      if (!latest) {
        status = "disabled";
      } else if (!hasOpen) {
        // 停用日期含当天：end === today 表示今天仍生效、明天起停用。
        if (end === null) {
          status = "disabled";
        } else if (end < today) {
          status = "disabled";
        } else if (end === today) {
          status = "endingToday";
        } else {
          status = "endingLater";
        }
      } else if (latest.start > today) {
        status = "scheduled";
      } else {
        status = "active";
      }

      return {
        task,
        status,
        type,
        typePath: path,
        start: latest?.start ?? "",
        end,
        everyDays: latest?.everyDays ?? 1,
        hasOpen,
        intervalCount: task.intervals.length,
      };
    });
}

/**
 * 拆分「未停用」与「已停用」两组，组内保持原顺序。
 * 已停用组在任务管理里收在表尾折叠显示。
 */
export function splitManageRows(rows: ManageRow[]): {
  visible: ManageRow[];
  disabled: ManageRow[];
} {
  const visible: ManageRow[] = [];
  const disabled: ManageRow[] = [];
  for (const row of rows) {
    if (row.status === "disabled") {
      disabled.push(row);
    } else {
      visible.push(row);
    }
  }
  return { visible, disabled };
}

export interface ManageGroup {
  type: TaskType;
  /** 缩进层级，0 = 顶层类型。 */
  depth: number;
  /** 从根到当前类型的完整路径。 */
  path: TaskType[];
  /** 直属的未停用任务，保持 buildManageRows 的顺序。 */
  rows: ManageRow[];
  /** 整棵子树的未停用任务数。 */
  count: number;
  hasChildren: boolean;
}

/**
 * 按类型树把「未停用」任务分组：每个类型都出一组（含 0 任务的空类型），
 * 组内只放直属任务；父组计数聚合子树。停用任务由调用方单独收在表尾。
 */
export function buildManageGroups(
  rows: readonly ManageRow[],
  types: readonly TaskType[],
): ManageGroup[] {
  const tree = resolveTaskTypes(types);
  const roots = buildTypeTree(tree);
  const byType = new Map<string, ManageRow[]>();
  for (const row of rows) {
    if (row.status === "disabled") {
      continue;
    }
    const list = byType.get(row.type.id);
    if (list) {
      list.push(row);
    } else {
      byType.set(row.type.id, [row]);
    }
  }

  const counts = new Map<string, number>();
  const countOf = (node: TypeNode): number => {
    let total = byType.get(node.type.id)?.length ?? 0;
    for (const child of node.children) {
      total += countOf(child);
    }
    counts.set(node.type.id, total);
    return total;
  };
  for (const root of roots) {
    countOf(root);
  }

  return flattenTypeTree(tree).map((node) => ({
    type: node.type,
    depth: node.depth,
    path: node.path,
    rows: byType.get(node.type.id) ?? [],
    count: counts.get(node.type.id) ?? 0,
    hasChildren: node.children.length > 0,
  }));
}

export function useManageRows(): { today: string; rows: ManageRow[] } {
  const tasks = useTasksStore((state) => state.tasks);
  const types = useTaskTypesStore((state) => state.types);
  const settings = useSettingsStore((state) => state.settings);
  const now = useDayNow();

  return useMemo(
    () => {
      const today = logicalToday(now, settings.dayStartHour);
      return { today, rows: buildManageRows(tasks, today, types) };
    },
    [tasks, types, settings.dayStartHour, now],
  );
}
