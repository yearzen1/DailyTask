import type {
  Interval,
  NamePeriod,
  Task,
  TaskCategory,
} from "../domain/types";
import { addDays, formatDate } from "../domain/date";
import { normalizeEveryDays } from "../domain/intervals";
import type { SqlDatabase } from "./client";
import { rootCategoryForTaskType } from "./taskTypes";

export interface TaskRow {
  id: string;
  name: string;
  category: TaskCategory;
  type_id: string | null;
  sort_order: number;
  created_at: string;
  updated_at: string;
}

export interface IntervalRow {
  id: string;
  task_id: string;
  start_date: string;
  end_date: string | null;
  every_days: number;
}

export interface NamePeriodRow {
  id: string;
  task_id: string;
  name: string;
  start_date: string;
  end_date: string | null;
}

export function intervalFromRow(row: IntervalRow): Interval {
  return {
    id: row.id,
    taskId: row.task_id,
    start: row.start_date,
    end: row.end_date,
    everyDays: normalizeEveryDays(row.every_days),
  };
}

export function namePeriodFromRow(row: NamePeriodRow): NamePeriod {
  return {
    id: row.id,
    taskId: row.task_id,
    name: row.name,
    start: row.start_date,
    end: row.end_date,
  };
}

export function taskFromRows(
  row: TaskRow,
  intervals: Interval[],
  namePeriods: NamePeriod[] = [],
): Task {
  const sorted = [...namePeriods].sort((a, b) =>
    a.start.localeCompare(b.start),
  );
  return {
    id: row.id,
    name: sorted.length > 0 ? sorted[sorted.length - 1].name : row.name,
    typeId: row.type_id ?? row.category,
    category: row.category,
    intervals,
    namePeriods: sorted,
    order: row.sort_order,
    createdAt: row.created_at,
    updatedAt: row.updated_at,
  };
}

function groupIntervals(rows: IntervalRow[]): Map<string, Interval[]> {
  const byTask = new Map<string, Interval[]>();
  for (const row of rows) {
    const list = byTask.get(row.task_id);
    if (list) {
      list.push(intervalFromRow(row));
    } else {
      byTask.set(row.task_id, [intervalFromRow(row)]);
    }
  }
  return byTask;
}

function groupNamePeriods(rows: NamePeriodRow[]): Map<string, NamePeriod[]> {
  const byTask = new Map<string, NamePeriod[]>();
  for (const row of rows) {
    const list = byTask.get(row.task_id);
    if (list) {
      list.push(namePeriodFromRow(row));
    } else {
      byTask.set(row.task_id, [namePeriodFromRow(row)]);
    }
  }
  return byTask;
}

export async function listTasks(db: SqlDatabase): Promise<Task[]> {
  const [taskRows, intervalRows, namePeriodRows] = await Promise.all([
    db.select<TaskRow[]>(
      "SELECT id, name, category, type_id, sort_order, created_at, updated_at " +
        "FROM tasks ORDER BY sort_order ASC, created_at ASC",
    ),
    db.select<IntervalRow[]>(
      "SELECT id, task_id, start_date, end_date, every_days " +
        "FROM task_intervals ORDER BY start_date ASC",
    ),
    db.select<NamePeriodRow[]>(
      "SELECT id, task_id, name, start_date, end_date " +
        "FROM task_name_periods ORDER BY start_date ASC",
    ),
  ]);

  const byTask = groupIntervals(intervalRows);
  const namePeriods = groupNamePeriods(namePeriodRows);
  return taskRows.map((row) =>
    taskFromRows(
      row,
      byTask.get(row.id) ?? [],
      namePeriods.get(row.id) ?? [],
    ),
  );
}

export interface CreateTaskInput {
  name: string;
  /** 所属类型；缺省时用 category（旧调用）或自愿。 */
  typeId?: string;
  category?: TaskCategory;
  startDate: string;
  /** 截止日期；null / 缺省表示一直有效。 */
  endDate?: string | null;
  everyDays?: number;
  order?: number;
}

export async function createTask(
  db: SqlDatabase,
  input: CreateTaskInput,
): Promise<Task> {
  const now = new Date().toISOString();
  const id = crypto.randomUUID();
  const typeId = input.typeId ?? input.category ?? "voluntary";
  const category: TaskCategory =
    input.typeId !== undefined
      ? await rootCategoryForTaskType(db, input.typeId)
      : (input.category ?? "voluntary");
  const order =
    input.order ??
    (await db.select<{ next: number }[]>(
      "SELECT COALESCE(MAX(sort_order) + 1, 0) AS next FROM tasks",
    ))[0].next;

  await db.execute(
    "INSERT INTO tasks (id, name, category, type_id, sort_order, created_at, updated_at) " +
      "VALUES (?, ?, ?, ?, ?, ?, ?)",
    [id, input.name, category, typeId, order, now, now],
  );

  const interval: Interval = {
    id: crypto.randomUUID(),
    taskId: id,
    start: input.startDate,
    end: input.endDate || null,
    everyDays: normalizeEveryDays(input.everyDays),
  };
  await db.execute(
    "INSERT INTO task_intervals (id, task_id, start_date, end_date, every_days) " +
      "VALUES (?, ?, ?, ?, ?)",
    [
      interval.id,
      interval.taskId,
      interval.start,
      interval.end,
      interval.everyDays,
    ],
  );

  const namePeriod: NamePeriod = {
    id: crypto.randomUUID(),
    taskId: id,
    name: input.name,
    start: input.startDate,
    end: null,
  };
  await db.execute(
    "INSERT INTO task_name_periods (id, task_id, name, start_date, end_date) " +
      "VALUES (?, ?, ?, ?, ?)",
    [
      namePeriod.id,
      namePeriod.taskId,
      namePeriod.name,
      namePeriod.start,
      namePeriod.end,
    ],
  );

  return {
    id,
    name: input.name,
    typeId,
    category,
    intervals: [interval],
    namePeriods: [namePeriod],
    order,
    createdAt: now,
    updatedAt: now,
  };
}

export interface TaskPatch {
  category?: TaskCategory;
  typeId?: string;
  order?: number;
}

export async function updateTask(
  db: SqlDatabase,
  id: string,
  patch: TaskPatch,
): Promise<void> {
  const columns: string[] = [];
  const values: unknown[] = [];

  if (patch.typeId !== undefined) {
    const category = await rootCategoryForTaskType(db, patch.typeId);
    columns.push("type_id = ?", "category = ?");
    values.push(patch.typeId, category);
  } else if (patch.category !== undefined) {
    // 旧调用只给 category 时，同时把权威 type_id 拉回内置类型，避免两列分叉。
    columns.push("category = ?", "type_id = ?");
    values.push(patch.category, patch.category);
  }
  if (patch.order !== undefined) {
    columns.push("sort_order = ?");
    values.push(patch.order);
  }
  if (columns.length === 0) {
    return;
  }

  columns.push("updated_at = ?");
  values.push(new Date().toISOString(), id);
  await db.execute(
    `UPDATE tasks SET ${columns.join(", ")} WHERE id = ?`,
    values,
  );
}

export interface AssignTasksResult {
  typeId: string;
  category: TaskCategory;
  updatedAt: string;
}

/** 批量把任务移到指定类型；一次 UPDATE，category 根缓存同步。 */
export async function assignTasksToType(
  db: SqlDatabase,
  taskIds: string[],
  typeId: string,
): Promise<AssignTasksResult | null> {
  if (taskIds.length === 0) {
    return null;
  }
  const category = await rootCategoryForTaskType(db, typeId);
  const updatedAt = new Date().toISOString();
  const placeholders = taskIds.map(() => "?").join(", ");
  await db.execute(
    `UPDATE tasks SET type_id = ?, category = ?, updated_at = ? WHERE id IN (${placeholders})`,
    [typeId, category, updatedAt, ...taskIds],
  );
  return { typeId, category, updatedAt };
}

export async function deleteTask(db: SqlDatabase, id: string): Promise<void> {
  // SQLite 外键默认可能关闭，级联删除不要只依赖 ON DELETE CASCADE。
  await db.execute("DELETE FROM checkins WHERE task_id = ?", [id]);
  await db.execute("DELETE FROM task_name_periods WHERE task_id = ?", [id]);
  await db.execute("DELETE FROM task_intervals WHERE task_id = ?", [id]);
  await db.execute("DELETE FROM tasks WHERE id = ?", [id]);
}

export type RenameMode = "from-today" | "rewrite-current";

/**
 * 改名。默认从 today 起生效：当前名称段截到昨天，新段从 today 开始。
 * rewrite-current 只改写当前段，用于修正错别字。
 * 返回改名后的全部名称段（按起始日升序）。
 */
export async function renameTask(
  db: SqlDatabase,
  id: string,
  newName: string,
  today: string,
  mode: RenameMode = "from-today",
): Promise<NamePeriod[]> {
  const [periodRows, taskRows] = await Promise.all([
    db.select<NamePeriodRow[]>(
      "SELECT id, task_id, name, start_date, end_date " +
        "FROM task_name_periods WHERE task_id = ? ORDER BY start_date ASC, id ASC",
      [id],
    ),
    db.select<{ created_at: string; first_interval_start: string | null }[]>(
      "SELECT created_at, " +
        "(SELECT MIN(i.start_date) FROM task_intervals i WHERE i.task_id = tasks.id) " +
        "AS first_interval_start FROM tasks WHERE id = ?",
      [id],
    ),
  ]);

  const periods = periodRows.map(namePeriodFromRow);
  const current = periods[periods.length - 1];
  const stamp = new Date().toISOString();
  const createdAt = taskRows[0]?.created_at;
  const anchor = taskRows[0]?.first_interval_start ?? null;
  const first = periods[0];
  if (
    first &&
    anchor !== null &&
    (first.end === null || anchor <= first.end) &&
    first.start !== anchor
  ) {
    await db.execute("UPDATE task_name_periods SET start_date = ? WHERE id = ?", [
      anchor,
      first.id,
    ]);
    first.start = anchor;
  }

  if (!current) {
    // 迁移与 createTask 都保证至少一段；这里只做防御性兜底。
    await db.execute("UPDATE tasks SET name = ?, updated_at = ? WHERE id = ?", [
      newName,
      stamp,
      id,
    ]);
    return periods;
  }

  if (current.name === newName) {
    return periods;
  }

  const createdToday =
    createdAt !== undefined && formatDate(new Date(createdAt)) === today;
  const inPlace =
    mode === "rewrite-current" || current.start >= today || createdToday;

  if (inPlace) {
    await db.execute("UPDATE task_name_periods SET name = ? WHERE id = ?", [
      newName,
      current.id,
    ]);
    current.name = newName;
  } else {
    const end = addDays(today, -1);
    await db.execute(
      "UPDATE task_name_periods SET end_date = ? " +
        "WHERE task_id = ? AND end_date IS NULL AND start_date < ?",
      [end, id, today],
    );
    const next: NamePeriod = {
      id: crypto.randomUUID(),
      taskId: id,
      name: newName,
      start: today,
      end: null,
    };
    await db.execute(
      "INSERT INTO task_name_periods (id, task_id, name, start_date, end_date) " +
        "VALUES (?, ?, ?, ?, ?)",
      [next.id, next.taskId, next.name, next.start, next.end],
    );
    for (const period of periods) {
      if (period.end === null && period.start < today) {
        period.end = end;
      }
    }
    periods.push(next);
  }

  await db.execute("UPDATE tasks SET name = ?, updated_at = ? WHERE id = ?", [
    newName,
    stamp,
    id,
  ]);
  return periods;
}

/** 按传入顺序重排全部任务；拖拽只在同组内调整，顺序由调用方展开成全局列表。 */
export async function reorderTasks(
  db: SqlDatabase,
  taskIds: string[],
): Promise<void> {
  const now = new Date().toISOString();
  for (const [index, id] of taskIds.entries()) {
    await db.execute(
      "UPDATE tasks SET sort_order = ?, updated_at = ? WHERE id = ?",
      [index, now, id],
    );
  }
}

/** 停用：关掉当前开放区间（endDate 含当天），返回受影响的行数。 */
export async function closeOpenInterval(
  db: SqlDatabase,
  taskId: string,
  endDate: string,
): Promise<number> {
  const result = await db.execute(
    "UPDATE task_intervals SET end_date = ? WHERE task_id = ? AND end_date IS NULL",
    [endDate, taskId],
  );
  return result.rowsAffected;
}

/** 重新启用：追加第 2 段及以后的区间，历史区间不动。 */
export async function appendInterval(
  db: SqlDatabase,
  taskId: string,
  startDate: string,
  everyDays = 1,
): Promise<Interval> {
  const interval: Interval = {
    id: crypto.randomUUID(),
    taskId,
    start: startDate,
    end: null,
    everyDays: normalizeEveryDays(everyDays),
  };
  await db.execute(
    "INSERT INTO task_intervals (id, task_id, start_date, end_date, every_days) " +
      "VALUES (?, ?, ?, ?, ?)",
    [
      interval.id,
      interval.taskId,
      interval.start,
      interval.end,
      interval.everyDays,
    ],
  );
  return interval;
}

/** 删除单段区间；只用于从未生效的未来区间，历史段不经过这里。 */
export async function deleteInterval(
  db: SqlDatabase,
  intervalId: string,
): Promise<number> {
  const result = await db.execute("DELETE FROM task_intervals WHERE id = ?", [
    intervalId,
  ]);
  return result.rowsAffected;
}

/**
 * 第一个名称段的起点跟任务最早打卡区间对齐。
 * 只移动第一段，且新起点不能越过第一段自己的结束日（否则会破坏历史改名边界）。
 */
export async function syncFirstPeriodStart(
  db: SqlDatabase,
  taskId: string,
): Promise<void> {
  const [intervals, periods] = await Promise.all([
    db.select<{ start_date: string }[]>(
      "SELECT start_date FROM task_intervals WHERE task_id = ? " +
        "ORDER BY start_date ASC, id ASC LIMIT 1",
      [taskId],
    ),
    db.select<NamePeriodRow[]>(
      "SELECT id, task_id, name, start_date, end_date " +
        "FROM task_name_periods WHERE task_id = ? " +
        "ORDER BY start_date ASC, id ASC LIMIT 1",
      [taskId],
    ),
  ]);
  const anchor = intervals[0]?.start_date;
  const first = periods[0];
  if (
    anchor === undefined ||
    first === undefined ||
    first.start_date === anchor ||
    (first.end_date !== null && anchor > first.end_date)
  ) {
    return;
  }
  await db.execute("UPDATE task_name_periods SET start_date = ? WHERE id = ?", [
    anchor,
    first.id,
  ]);
}

/** 编辑单段区间的起止日期与间隔天数（M5 D65）；历史区间默认只读，由 UI 限定。 */
export async function updateIntervalDates(
  db: SqlDatabase,
  intervalId: string,
  startDate: string,
  endDate: string | null,
  everyDays = 1,
): Promise<void> {
  await db.execute(
    "UPDATE task_intervals SET start_date = ?, end_date = ?, every_days = ? " +
      "WHERE id = ?",
    [startDate, endDate, normalizeEveryDays(everyDays), intervalId],
  );
  const rows = await db.select<{ task_id: string }[]>(
    "SELECT task_id FROM task_intervals WHERE id = ?",
    [intervalId],
  );
  const taskId = rows[0]?.task_id;
  if (taskId !== undefined) {
    await syncFirstPeriodStart(db, taskId);
  }
}
