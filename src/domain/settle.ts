import { isTaskApplicable } from "./applicability";
import type { CycleIndex } from "./cycle";
import { checkinKey } from "./keys";
import type {
  CellState,
  Checkin,
  CheckinStatus,
  Settings,
  Task,
} from "./types";

export type { CellState };

/**
 * 判定顺序（docs/reference/domain-functions.md）：
 * 1. 不在启用区间 → none
 * 2. 有打卡记录 → 直接返回记录状态
 * 3. 今天及以后 → pending
 * 4. 过去 + 自动结算 → missed（只投影，不写库）
 * 5. 其余 → pending
 */
export function projectCell(
  task: Task,
  date: string,
  checkin: Checkin | undefined,
  settings: Settings,
  today: string,
  cycles?: CycleIndex,
): CellState {
  if (!isTaskApplicable(task, date, cycles)) return "none";
  if (checkin) return checkin.status;
  if (date >= today) {
    return "pending";
  }
  return settings.autoSettleMissed ? "missed" : "pending";
}

/** 单击循环：空 → done → missed → 空；skipped 只能通过「今天不做」进出。 */
export function nextCellState(state: CellState): CheckinStatus | null {
  if (state === "done") {
    return "missed";
  }
  if (state === "missed") {
    return null;
  }
  return "done";
}

export interface DayProgress {
  /** 已打卡任务（✓ 和 ×）及已完成的到期待办。 */
  checkedIn: number;
  done: number;
  missed: number;
  skipped: number;
  pending: number;
  /** 适用项总数，计算分母时再扣除「今天不做」。 */
  applicable: number;
  ratio: number;
}

function summarize(counts: Omit<DayProgress, "checkedIn" | "ratio">): DayProgress {
  const checkedIn = counts.done + counts.missed;
  const total = counts.applicable - counts.skipped;
  return { ...counts, checkedIn, ratio: total === 0 ? 0 : checkedIn / total };
}

/** 并入今日进度的待办完成情况。 */
export interface TodoProgress {
  done: number;
  total: number;
}

/**
 * 把到期待办并入任务进度：待办没有 skipped，直接进分母；
 * missed 仍只统计任务。
 */
export function combineProgress(
  progress: DayProgress,
  todos: TodoProgress,
): DayProgress {
  return summarize({
    done: progress.done + todos.done,
    missed: progress.missed,
    skipped: progress.skipped,
    pending: progress.pending + (todos.total - todos.done),
    applicable: progress.applicable + todos.total,
  });
}

export function dayProgress(
  tasks: Task[],
  checkins: Map<string, Checkin>,
  date: string,
  settings: Settings,
  today: string,
  cycles?: CycleIndex,
): DayProgress {
  return progressOf(tasks, (task) =>
    projectCell(task, date, checkins.get(checkinKey(task.id, date)), settings, today, cycles),
  );
}

/** 视图已有投影时直接汇总，避免再次查表和判断循环日程。 */
export function progressOf<T>(items: readonly T[], stateOf: (item: T) => CellState): DayProgress {
  let done = 0;
  let missed = 0;
  let skipped = 0;
  let pending = 0;
  let applicable = 0;

  for (const item of items) {
    const state = stateOf(item);
    if (state === "none") continue;
    applicable += 1;
    switch (state) {
      case "done":
        done += 1;
        break;
      case "missed":
        missed += 1;
        break;
      case "skipped":
        skipped += 1;
        break;
      case "pending":
        pending += 1;
        break;
    }
  }

  return summarize({ done, missed, skipped, pending, applicable });
}
