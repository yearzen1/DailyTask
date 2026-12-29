import { format, parseISO } from "date-fns";
import { useMemo } from "react";

import { dateLocale } from "../../shared/i18n";

import {
  applicableTasks,
  currentInterval,
} from "../../domain/applicability";
import { buildCycleIndex } from "../../domain/cycle";
import { byDifficulty } from "../../domain/difficulty";
import { diffDays, logicalToday } from "../../domain/date";
import { checkinKey } from "../../domain/keys";
import {
  combineProgress,
  dayProgress,
  projectCell,
  type CellState,
  type DayProgress,
} from "../../domain/settle";
import type { Checkin, Settings, Task, TaskType, Todo } from "../../domain/types";
import {
  DEFAULT_TASK_TYPES,
  descendantTypeIds,
  flattenTypeTree,
  resolveTaskTypeId,
  resolveTaskTypes,
  sortedTasksByType,
} from "../../domain/taskTypes";
import { useCheckinsStore } from "../checkinsStore";
import { useDayNow } from "../dayStore";
import { useSettingsStore } from "../settingsStore";
import { useTaskTypesStore } from "../taskTypesStore";
import { useTasksStore } from "../tasksStore";
import { useTodosStore } from "../todosStore";

export interface TodayTask {
  task: Task;
  state: CellState;
  /** 当天的自由值（次数 / 时长 / 文本），只展示不判定。 */
  value: string | null;
  /** 当前区间截止日（YYYY-MM-DD）；null = 无截止日期。 */
  deadline: string | null;
  /** 当前区间截止日距今天的天数；null = 无截止日期。0 = 今天截止。 */
  deadlineDays: number | null;
}

export interface CategoryStat {
  done: number;
  total: number;
}

/** 今日页 / 挂件的类型树分组；rows 只含直属任务，stat 聚合整棵子树。 */
export interface TodayTypeGroup {
  type: TaskType;
  depth: number;
  path: TaskType[];
  rows: TodayTask[];
  stat: CategoryStat;
}

export interface TodayTypeStat {
  type: TaskType;
  stat: CategoryStat;
}

export interface DueTodoItem {
  todo: Todo;
  overdueDays: number;
}

export interface TodayData {
  difficultyGroup: Pick<TodayTypeGroup, "rows" | "stat" | "depth"> | null;
  today: string;
  dateLabel: string;
  /** 兼容旧视图：两个内置根类型下的全部任务。 */
  voluntary: TodayTask[];
  forced: TodayTask[];
  /** 类型树展开顺序；父组折叠由 UI 处理。 */
  groups: TodayTypeGroup[];
  /** 顶层类型小计，用于今日页与挂件顶部。 */
  typeStats: TodayTypeStat[];
  progress: DayProgress;
  voluntaryStat: CategoryStat;
  forcedStat: CategoryStat;
  todoStat: CategoryStat;
  overdueTodos: DueTodoItem[];
  todayTodos: DueTodoItem[];
  dueTodos: DueTodoItem[];
}

function statOf(rows: TodayTask[]): CategoryStat {
  const countable = rows.filter((row) => row.state !== "skipped");
  return {
    done: countable.filter((row) => row.state === "done").length,
    total: countable.length,
  };
}

/** 今日到期待办：逾期在前；当天完成的保留，次日自动移除。 */
export function dueTodosFor(
  todos: Todo[],
  today: string,
  settings: Settings,
): DueTodoItem[] {
  return todos
    .filter((todo) => {
      if (todo.dueDate === null || todo.dueDate > today) {
        return false;
      }
      if (!todo.done) {
        return true;
      }
      return (
        todo.completedAt !== null &&
        logicalToday(new Date(todo.completedAt), settings.dayStartHour) === today
      );
    })
    .map((todo) => ({
      todo,
      overdueDays: diffDays(today, todo.dueDate as string),
    }))
    .sort((a, b) =>
      (a.todo.dueDate as string).localeCompare(b.todo.dueDate as string),
    );
}

/** 待办分母按列表行数算，当天完成保留的行也计入。 */
export function todoStatOf(items: DueTodoItem[]): CategoryStat {
  return {
    done: items.filter((item) => item.todo.done).length,
    total: items.length,
  };
}

export function buildToday(
  tasks: Task[],
  checkins: Map<string, Checkin>,
  settings: Settings,
  todos: Todo[],
  now: Date,
  types: readonly TaskType[] = DEFAULT_TASK_TYPES,
  sort = settings.todaySort,
): TodayData {
  const today = logicalToday(now, settings.dayStartHour);
  const tree = resolveTaskTypes(types);
  const flat = flattenTypeTree(tree);
  const known = new Set(flat.map((node) => node.type.id));
  const cycles = buildCycleIndex(tree);
  const rows: TodayTask[] = sortedTasksByType(
    applicableTasks(tasks, today, cycles),
    tree,
  ).map((task) => {
    const checkin = checkins.get(checkinKey(task.id, today));
    const inCycle = cycles.bindingAt(task.id, today) !== null;
    const interval = currentInterval(task.intervals, today, inCycle);
    const deadline = interval?.end ?? null;
    return {
      task,
      state: projectCell(task, today, checkin, settings, today, cycles),
      value: checkin?.value ?? null,
      deadline,
      deadlineDays: deadline === null ? null : diffDays(deadline, today),
    };
  });

  /** 旧数据只有 category 或类型被删时，回退到内置根类型。 */
  const groupIdOf = (row: TodayTask): string => {
    const id = resolveTaskTypeId(row.task);
    return known.has(id) ? id : row.task.category;
  };
  const pathById = new Map(flat.map((node) => [node.type.id, node.path]));

  const rootCategoryOf = (row: TodayTask): "voluntary" | "forced" => {
    const root = pathById.get(groupIdOf(row))?.[0];
    return root?.systemKey === "forced" ? "forced" : "voluntary";
  };

  const groups: TodayTypeGroup[] = [];
  const included = new Set<string>();
  for (const node of flat) {
    const subtree = descendantTypeIds(tree, node.type.id);
    const subtreeRows = rows.filter((row) => subtree.has(groupIdOf(row)));
    if (subtreeRows.length === 0) {
      continue;
    }
    included.add(node.type.id);
    groups.push({
      type: node.type,
      depth: node.depth,
      path: node.path,
      rows: rows.filter((row) => groupIdOf(row) === node.type.id),
      stat: statOf(subtreeRows),
    });
  }

  const typeStats = flat
    .filter((node) => node.depth === 0 && included.has(node.type.id))
    .map((node) => {
      const group = groups.find((item) => item.type.id === node.type.id);
      return {
        type: node.type,
        stat: group?.stat ?? { done: 0, total: 0 },
      };
    });

  const voluntary = rows.filter((row) => rootCategoryOf(row) === "voluntary");
  const forced = rows.filter((row) => rootCategoryOf(row) === "forced");

  // 当天完成的待办保留在列表里（打勾不消失），次日自动移除。
  const dueByDate = dueTodosFor(todos, today, settings);
  const dueTodos = sort === "difficulty"
    ? byDifficulty(dueByDate, settings.todoDifficultyOrder, (item) => item.todo)
    : dueByDate;
  const todoStat = todoStatOf(dueTodos);

  return {
    difficultyGroup: sort === "difficulty" && rows.length > 0 ? {
      rows: byDifficulty(rows, settings.difficultyOrder, (row) => row.task),
      stat: statOf(rows),
      depth: 0,
    } : null,
    today,
    dateLabel: format(parseISO(today), "MM/dd EEEE", {
      locale: dateLocale(settings.language),
    }),
    voluntary,
    forced,
    groups,
    typeStats,
    progress: combineProgress(
      dayProgress(tasks, checkins, today, settings, today, cycles),
      todoStat,
    ),
    voluntaryStat: statOf(voluntary),
    forcedStat: statOf(forced),
    todoStat,
    overdueTodos: dueTodos.filter((item) => item.overdueDays > 0),
    todayTodos: dueTodos.filter((item) => item.overdueDays === 0),
    dueTodos,
  };
}

export function useTodayData(field: "todaySort" | "widgetSort" = "todaySort"): TodayData {
  const tasks = useTasksStore((state) => state.tasks);
  const types = useTaskTypesStore((state) => state.types);
  const checkins = useCheckinsStore((state) => state.byKey);
  const settings = useSettingsStore((state) => state.settings);
  const todos = useTodosStore((state) => state.todos);
  const now = useDayNow();

  return useMemo(
    () => buildToday(tasks, checkins, settings, todos, now, types, settings[field]),
    [tasks, types, checkins, settings, todos, now, field],
  );
}
