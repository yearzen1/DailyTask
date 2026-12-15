import { createCycleSchedule } from "../domain/cycle";
import { addDays, isDateString } from "../domain/date";
import { normalizeEveryDays } from "../domain/intervals";
import { resolveTaskTypeId } from "../domain/taskTypes";
import type { Task, TaskType } from "../domain/types";
import type { SqlDatabase } from "./client";
import { listTasks } from "./tasks";
import { listTaskTypes, rootCategoryForTaskType } from "./taskTypes";

interface LegacyGroup {
  id: string;
  anchor: string;
  perDay: number;
  taskIds: string[];
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function normalizePerDay(value: unknown, count: number): number {
  if (typeof value !== "number" || !Number.isFinite(value) || count <= 0) {
    return 1;
  }
  return Math.min(count, Math.max(1, Math.trunc(value)));
}

function parseLegacyGroups(raw: unknown): LegacyGroup[] {
  if (!Array.isArray(raw)) {
    return [];
  }
  const groups: LegacyGroup[] = [];
  for (const item of raw) {
    if (!isRecord(item)) {
      continue;
    }
    if (typeof item.id !== "string" || item.id === "") {
      continue;
    }
    if (typeof item.anchor !== "string" || !isDateString(item.anchor)) {
      continue;
    }
    if (!Array.isArray(item.taskIds) || item.taskIds.length < 2) {
      continue;
    }
    if (
      !item.taskIds.every(
        (id): id is string => typeof id === "string" && id !== "",
      )
    ) {
      continue;
    }
    if (new Set(item.taskIds).size !== item.taskIds.length) {
      continue;
    }
    groups.push({
      id: item.id,
      anchor: item.anchor,
      perDay: normalizePerDay(item.perDay, item.taskIds.length),
      taskIds: [...item.taskIds],
    });
  }
  return groups;
}

function isAlignedGroup(
  group: LegacyGroup,
  byId: Map<string, Task>,
): boolean {
  const size = group.taskIds.length;
  const dayCount = Math.ceil(size / group.perDay);
  return group.taskIds.every((taskId, position) => {
    const task = byId.get(taskId);
    if (!task) {
      return false;
    }
    const start = addDays(group.anchor, Math.floor(position / group.perDay));
    return task.intervals.some(
      (interval) =>
        interval.end === null &&
        interval.start === start &&
        normalizeEveryDays(interval.everyDays) === dayCount,
    );
  });
}

function uniqueSiblingName(
  types: readonly TaskType[],
  parentId: string | null,
  base: string,
): string {
  const used = new Set(
    types
      .filter((type) => type.parentId === parentId && type.name !== null)
      .map((type) => type.name as string),
  );
  if (!used.has(base)) {
    return base;
  }
  let index = 2;
  while (used.has(`${base} ${index}`)) {
    index += 1;
  }
  return `${base} ${index}`;
}

async function siblingNextOrder(
  db: SqlDatabase,
  parentId: string | null,
): Promise<number> {
  const rows = await db.select<{ next: number }[]>(
    "SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM task_types " +
      "WHERE (parent_id IS ? OR parent_id = ?)",
    [parentId, parentId],
  );
  return rows[0]?.next ?? 0;
}

/**
 * 把 v0.1.28 的 settings.rotationGroups 一次性迁移为循环类型。
 * 幂等：新类型 id 固定为 legacy-cycle-<groupId>；完成后删除旧设置键。
 */
export async function migrateLegacyRotationGroups(
  db: SqlDatabase,
): Promise<boolean> {
  const rows = await db.select<{ key: string; value: string }[]>(
    "SELECT key, value FROM settings WHERE key IN ('rotationGroups', 'language')",
  );
  const rawGroups = rows.find((row) => row.key === "rotationGroups");
  if (!rawGroups) {
    return false;
  }

  let language: unknown = "system";
  const rawLanguage = rows.find((row) => row.key === "language");
  if (rawLanguage) {
    try {
      language = JSON.parse(rawLanguage.value);
    } catch {
      language = "system";
    }
  }

  let parsed: unknown = [];
  try {
    parsed = JSON.parse(rawGroups.value);
  } catch {
    parsed = [];
  }

  const groups = parseLegacyGroups(parsed);
  const [types, tasks] = await Promise.all([
    listTaskTypes(db),
    listTasks(db),
  ]);
  const taskById = new Map(tasks.map((task) => [task.id, task]));
  const typeIds = new Set(types.map((type) => type.id));
  const usedTasks = new Set<string>();

  for (const group of groups) {
    if (group.taskIds.some((taskId) => usedTasks.has(taskId))) {
      continue;
    }
    if (!isAlignedGroup(group, taskById)) {
      continue;
    }

    const typeId = `legacy-cycle-${group.id}`;
    const days: string[][] = [];
    for (let index = 0; index < group.taskIds.length; index += group.perDay) {
      days.push(group.taskIds.slice(index, index + group.perDay));
    }

    let cycleType = types.find((type) => type.id === typeId);
    if (!cycleType) {
      const firstTask = taskById.get(group.taskIds[0]) as Task;
      const firstTypeId = resolveTaskTypeId(firstTask);
      const firstType = types.find((type) => type.id === firstTypeId);
      const parentId = firstType && !firstType.cycle ? firstType.id : null;
      const baseName = language === "en" ? "Cycle" : "循环";
      const name = uniqueSiblingName(types, parentId, baseName);
      const order = await siblingNextOrder(db, parentId);
      const now = new Date().toISOString();
      const schedule = createCycleSchedule(group.anchor, days);
      await db.execute(
        "INSERT OR IGNORE INTO task_types " +
          "(id, name, parent_id, sort_order, system_key, color, cycle_schedule, created_at, updated_at) " +
          "VALUES (?, ?, ?, ?, NULL, NULL, ?, ?, ?)",
        [typeId, name, parentId, order, JSON.stringify(schedule), now, now],
      );
      cycleType = {
        id: typeId,
        name,
        parentId,
        order,
        systemKey: null,
        color: null,
        cycle: schedule,
        createdAt: now,
        updatedAt: now,
      };
      types.push(cycleType);
      typeIds.add(typeId);
    }

    const category = typeIds.has(typeId)
      ? await rootCategoryForTaskType(db, typeId)
      : "voluntary";
    const now = new Date().toISOString();
    for (const taskId of group.taskIds) {
      await db.execute(
        "UPDATE tasks SET type_id = ?, category = ?, updated_at = ? WHERE id = ?",
        [typeId, category, now, taskId],
      );
      await db.execute(
        "UPDATE task_intervals SET every_days = 1 WHERE task_id = ?",
        [taskId],
      );
      usedTasks.add(taskId);
    }
  }

  await db.execute("DELETE FROM settings WHERE key = 'rotationGroups'");
  return true;
}
