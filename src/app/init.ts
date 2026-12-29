import { getSettings, setSetting } from "../db/settings";
import { sortedTasksByType } from "../domain/taskTypes";
import { addDays, logicalToday } from "../domain/date";
import type { SqlDatabase } from "../db/client";
import { migrateLegacyRotationGroups } from "../db/legacyRotation";
import { listCheckins } from "../db/checkins";
import { listTaskTypes } from "../db/taskTypes";
import { listTasks } from "../db/tasks";
import { listTodos } from "../db/todos";
import type {
  Checkin,
  Settings,
  Task,
  TaskType,
  Todo,
} from "../domain/types";
import { getDb } from "../db/client";

export interface AppData {
  settings: Settings;
  tasks: Task[];
  taskTypes: TaskType[];
  checkins: Checkin[];
  historyBefore?: string;
  todos: Todo[];
}

/**
 * 指定启动时刻时只预取昨天起的记录，覆盖日界线设置调整；不传时读取完整快照。
 */
export async function loadAppData(db: SqlDatabase, now?: Date): Promise<AppData> {
  await migrateLegacyRotationGroups(db);
  const settings = await getSettings(db);
  const historyBefore = now ? addDays(logicalToday(now, settings.dayStartHour), -1) : undefined;
  const [tasks, taskTypes, checkins, todos] = await Promise.all([
    listTasks(db), listTaskTypes(db), listCheckins(db, historyBefore), listTodos(db),
  ]);
  if (settings.difficultyOrder === null) {
    settings.difficultyOrder = sortedTasksByType(tasks, taskTypes).map((task) => task.id);
    await setSetting(db, "difficultyOrder", settings.difficultyOrder);
  }
  if (settings.todoDifficultyOrder === null) {
    // listTodos 已按完成状态、截止日期和创建时间排列。
    settings.todoDifficultyOrder = todos.map((todo) => todo.id);
    await setSetting(db, "todoDifficultyOrder", settings.todoDifficultyOrder);
  }
  return { settings, tasks, taskTypes, checkins, todos, historyBefore };
}

export async function initApp(): Promise<AppData> {
  return loadAppData(await getDb(), new Date());
}
