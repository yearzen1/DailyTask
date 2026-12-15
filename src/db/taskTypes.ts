import { sanitizeCycleSchedule } from "../domain/cycle";
import {
  compareTaskTypes,
  isTypeDescendant,
} from "../domain/taskTypes";
import type {
  CycleSchedule,
  TaskCategory,
  TaskType,
  TaskTypeColor,
} from "../domain/types";
import type { SqlDatabase } from "./client";

export interface TaskTypeRow {
  id: string;
  name: string | null;
  parent_id: string | null;
  sort_order: number;
  system_key: TaskCategory | null;
  color: TaskTypeColor | null;
  /** 循环日程 JSON；旧测试构造的行可缺省。 */
  cycle_schedule?: string | null;
  created_at: string;
  updated_at: string;
}

export type TaskTypeErrorCode =
  | "not-found"
  | "duplicate-name"
  | "empty-name"
  | "cycle"
  | "parent-is-cycle"
  | "invalid-cycle"
  | "has-tasks"
  | "has-children"
  | "last-type";

export class TaskTypeError extends Error {
  readonly code: TaskTypeErrorCode;

  constructor(code: TaskTypeErrorCode) {
    super(code);
    this.name = "TaskTypeError";
    this.code = code;
  }
}

function cycleFromJson(raw: string | null | undefined): CycleSchedule | null {
  if (!raw) {
    return null;
  }
  try {
    return sanitizeCycleSchedule(JSON.parse(raw));
  } catch {
    return null;
  }
}

export function taskTypeFromRow(row: TaskTypeRow): TaskType {
  const cycle = cycleFromJson(row.cycle_schedule);
  return {
    id: row.id,
    name: row.name,
    parentId: row.parent_id,
    order: row.sort_order,
    systemKey: row.system_key,
    color: isTypeColor(row.color) ? row.color : null,
    ...(cycle ? { cycle } : {}),
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

const TYPE_COLORS = new Set<string>([
  "green",
  "blue",
  "purple",
  "orange",
  "red",
  "teal",
  "pink",
  "gray",
]);

function isTypeColor(value: unknown): value is TaskTypeColor {
  return typeof value === "string" && TYPE_COLORS.has(value);
}

export async function listTaskTypes(db: SqlDatabase): Promise<TaskType[]> {
  const rows = await db.select<TaskTypeRow[]>(
    "SELECT id, name, parent_id, sort_order, system_key, color, cycle_schedule, created_at, updated_at " +
      "FROM task_types ORDER BY sort_order ASC, created_at ASC, id ASC",
  );
  return rows.map(taskTypeFromRow);
}

export interface CreateTaskTypeInput {
  name: string;
  parentId?: string | null;
  color?: TaskTypeColor | null;
  order?: number;
  cycle?: CycleSchedule | null;
}

async function siblingMaxOrder(
  db: SqlDatabase,
  parentId: string | null,
  excludeId?: string,
): Promise<number> {
  const rows = await db.select<{ next: number }[]>(
    "SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM task_types " +
      "WHERE (parent_id IS ? OR parent_id = ?) AND id <> ?",
    [parentId, parentId, excludeId ?? ""],
  );
  return rows[0]?.next ?? 0;
}

function normalizeName(name: string | null): string | null {
  if (name === null) {
    return null;
  }
  const trimmed = name.trim();
  return trimmed === "" ? null : trimmed;
}

function ensureUniqueName(
  types: TaskType[],
  id: string | null,
  parentId: string | null,
  name: string | null,
): void {
  if (name === null) {
    return;
  }
  const clash = types.some(
    (type) =>
      type.id !== id &&
      type.parentId === parentId &&
      type.name !== null &&
      type.name === name,
  );
  if (clash) {
    throw new TaskTypeError("duplicate-name");
  }
}

export async function createTaskType(
  db: SqlDatabase,
  input: CreateTaskTypeInput,
): Promise<TaskType> {
  const name = normalizeName(input.name);
  if (name === null) {
    throw new TaskTypeError("empty-name");
  }

  const types = await listTaskTypes(db);
  const parentId = input.parentId ?? null;
  const parent = parentId === null ? undefined : types.find((type) => type.id === parentId);
  if (parentId !== null && !parent) {
    throw new TaskTypeError("not-found");
  }
  if (parent?.cycle) {
    throw new TaskTypeError("parent-is-cycle");
  }
  ensureUniqueName(types, null, parentId, name);
  const cycle = input.cycle == null ? null : sanitizeCycleSchedule(input.cycle);
  if (input.cycle != null && cycle === null) {
    throw new TaskTypeError("invalid-cycle");
  }

  const order =
    input.order ?? (await siblingMaxOrder(db, parentId));
  const now = new Date().toISOString();
  const id = crypto.randomUUID();

  await db.execute(
    "INSERT INTO task_types (id, name, parent_id, sort_order, system_key, color, cycle_schedule, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, NULL, ?, ?, ?, ?)",
    [
      id,
      name,
      parentId,
      order,
      input.color ?? null,
      cycle ? JSON.stringify(cycle) : null,
      now,
      now,
    ],
  );

  return {
    id,
    name,
    parentId,
    order,
    systemKey: null,
    color: input.color ?? null,
    ...(cycle ? { cycle } : {}),
    createdAt: now,
    updatedAt: now,
  };
}

export interface TaskTypePatch {
  /** null 表示恢复内置类型的语言默认名；自定义类型不能为 null。 */
  name?: string | null;
  parentId?: string | null;
  color?: TaskTypeColor | null;
  order?: number;
  /** 非空设置循环日程；null 清空（类型退化为普通类型）。 */
  cycle?: CycleSchedule | null;
}

export async function updateTaskType(
  db: SqlDatabase,
  id: string,
  patch: TaskTypePatch,
): Promise<TaskType> {
  const types = await listTaskTypes(db);
  const target = types.find((type) => type.id === id);
  if (!target) {
    throw new TaskTypeError("not-found");
  }

  const columns: string[] = [];
  const values: unknown[] = [];

  if ("name" in patch) {
    const raw = patch.name ?? null;
    const name = normalizeName(raw);
    if (name === null && target.systemKey === null) {
      throw new TaskTypeError("empty-name");
    }
    const effectiveParent = "parentId" in patch ? patch.parentId ?? null : target.parentId;
    ensureUniqueName(types, id, effectiveParent, name);
    columns.push("name = ?");
    values.push(name);
  }

  if ("parentId" in patch) {
    const parentId = patch.parentId ?? null;
    if (parentId !== null) {
      const parent = types.find((type) => type.id === parentId);
      if (!parent) {
        throw new TaskTypeError("not-found");
      }
      if (parent.cycle) {
        throw new TaskTypeError("parent-is-cycle");
      }
      if (parentId === id || isTypeDescendant(types, id, parentId)) {
        throw new TaskTypeError("cycle");
      }
    }
    columns.push("parent_id = ?");
    values.push(parentId);

    if ("order" in patch) {
      columns.push("sort_order = ?");
      values.push(patch.order);
    } else if (parentId !== target.parentId) {
      columns.push("sort_order = ?");
      values.push(await siblingMaxOrder(db, parentId, id));
    }

    // 改父级后还要按新父级检查重名。
    const effectiveName =
      "name" in patch ? normalizeName(patch.name ?? null) : target.name;
    ensureUniqueName(types, id, parentId, effectiveName);
  } else if ("order" in patch) {
    columns.push("sort_order = ?");
    values.push(patch.order);
  }

  if ("color" in patch) {
    columns.push("color = ?");
    values.push(patch.color ?? null);
  }

  if ("cycle" in patch) {
    const cycle =
      patch.cycle == null ? null : sanitizeCycleSchedule(patch.cycle);
    if (patch.cycle != null && cycle === null) {
      throw new TaskTypeError("invalid-cycle");
    }
    columns.push("cycle_schedule = ?");
    values.push(cycle ? JSON.stringify(cycle) : null);
  }

  if (columns.length === 0) {
    return target;
  }

  columns.push("updated_at = ?");
  values.push(new Date().toISOString(), id);
  await db.execute(
    `UPDATE task_types SET ${columns.join(", ")} WHERE id = ?`,
    values,
  );

  const updated = (await listTaskTypes(db)).find((type) => type.id === id);
  if (!updated) {
    throw new TaskTypeError("not-found");
  }
  return updated;
}

/** 只调整同一父级下的顺序；调用方保证 ids 都是该父级的子节点。 */
export async function reorderTaskTypes(
  db: SqlDatabase,
  parentId: string | null,
  ids: string[],
): Promise<void> {
  const now = new Date().toISOString();
  for (const [index, id] of ids.entries()) {
    await db.execute(
      "UPDATE task_types SET sort_order = ?, updated_at = ? " +
        "WHERE id = ? AND COALESCE(parent_id, '') = ?",
      [index, now, id, parentId ?? ""],
    );
  }
}

/**
 * 拖拽移动：改父级并插入到指定同级下标，旧父级与新父级都会重排。
 * index 是在「排除被移动节点后」的同级列表里的下标。
 */
export async function moveTaskType(
  db: SqlDatabase,
  id: string,
  parentId: string | null,
  index: number,
): Promise<TaskType[]> {
  const types = await listTaskTypes(db);
  const target = types.find((type) => type.id === id);
  if (!target) {
    throw new TaskTypeError("not-found");
  }
  if (parentId !== null) {
    const parent = types.find((type) => type.id === parentId);
    if (!parent) {
      throw new TaskTypeError("not-found");
    }
    if (parent.cycle) {
      throw new TaskTypeError("parent-is-cycle");
    }
    if (parentId === id || isTypeDescendant(types, id, parentId)) {
      throw new TaskTypeError("cycle");
    }
  }

  const now = new Date().toISOString();
  const newSiblings = types
    .filter((type) => type.parentId === parentId && type.id !== id)
    .sort(compareTaskTypes);
  const at = Math.max(0, Math.min(Math.round(index), newSiblings.length));
  const ordered = [
    ...newSiblings.slice(0, at).map((type) => type.id),
    id,
    ...newSiblings.slice(at).map((type) => type.id),
  ];

  await db.execute(
    "UPDATE task_types SET parent_id = ?, sort_order = ?, updated_at = ? WHERE id = ?",
    [parentId, at, now, id],
  );
  for (const [position, siblingId] of ordered.entries()) {
    await db.execute(
      "UPDATE task_types SET sort_order = ?, updated_at = ? WHERE id = ?",
      [position, now, siblingId],
    );
  }

  if (target.parentId !== parentId) {
    const oldSiblings = types
      .filter((type) => type.parentId === target.parentId && type.id !== id)
      .sort(compareTaskTypes);
    for (const [position, siblingId] of oldSiblings.entries()) {
      await db.execute(
        "UPDATE task_types SET sort_order = ?, updated_at = ? WHERE id = ?",
        [position, now, siblingId.id],
      );
    }
  }

  return listTaskTypes(db);
}

export async function deleteTaskType(
  db: SqlDatabase,
  id: string,
): Promise<void> {
  const rows = await db.select<{ id: string }[]>(
    "SELECT id FROM task_types WHERE id = ?",
    [id],
  );
  if (!rows[0]) {
    throw new TaskTypeError("not-found");
  }

  const totalRows = await db.select<{ count: number }[]>(
    "SELECT COUNT(*) AS count FROM task_types",
  );
  if ((totalRows[0]?.count ?? 0) <= 1) {
    throw new TaskTypeError("last-type");
  }

  const taskCount = await db.select<{ count: number }[]>(
    "SELECT COUNT(*) AS count FROM tasks WHERE type_id = ?",
    [id],
  );
  if ((taskCount[0]?.count ?? 0) > 0) {
    throw new TaskTypeError("has-tasks");
  }

  const childCount = await db.select<{ count: number }[]>(
    "SELECT COUNT(*) AS count FROM task_types WHERE parent_id = ?",
    [id],
  );
  if ((childCount[0]?.count ?? 0) > 0) {
    throw new TaskTypeError("has-children");
  }

  await db.execute("DELETE FROM task_types WHERE id = ?", [id]);
}

/** 自定义类型可能挂在 forced 下面；旧 category 兼容列取根节点的 system_key。 */
export async function rootCategoryForTaskType(
  db: SqlDatabase,
  typeId: string,
): Promise<TaskCategory> {
  const rows = await db.select<{ system_key: TaskCategory | null }[]>(
    "WITH RECURSIVE chain(id, parent_id, system_key) AS (" +
      "SELECT id, parent_id, system_key FROM task_types WHERE id = ? " +
      "UNION ALL " +
      "SELECT t.id, t.parent_id, t.system_key FROM task_types t " +
      "JOIN chain c ON t.id = c.parent_id" +
      ") SELECT system_key FROM chain WHERE system_key IS NOT NULL LIMIT 1",
    [typeId],
  );
  return rows[0]?.system_key === "forced" ? "forced" : "voluntary";
}
