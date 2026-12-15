import type { CycleIndex } from "./cycle";
import { diffDays } from "./date";
import { normalizeEveryDays } from "./intervals";
import { intervalCovers } from "./lifecycle";
import type { Interval, Task } from "./types";

/**
 * 任一区间命中即适用；日期是 YYYY-MM-DD，可直接按字符串比较。
 * end 为 null 表示至今有效；everyDays 以区间启用日为第 1 天，
 * 每 N 天命中一次，1 表示每天。
 */
export function isApplicable(intervals: Interval[], date: string): boolean {
  return intervals.some((interval) => {
    if (interval.start > date) {
      return false;
    }
    if (interval.end !== null && date > interval.end) {
      return false;
    }
    const everyDays = normalizeEveryDays(interval.everyDays);
    return everyDays === 1 || diffDays(date, interval.start) % everyDays === 0;
  });
}

function inActiveRange(intervals: Interval[], date: string): boolean {
  return intervals.some((interval) => intervalCovers(interval, date));
}

/**
 * 统一的任务适用性入口：
 * - 日期受循环日程控制：当天轮到它，且至少一段区间覆盖当天（忽略 everyDays）
 * - 否则走普通任务的区间 + everyDays
 */
export function isTaskApplicable(
  task: Pick<Task, "id" | "intervals">,
  date: string,
  cycles?: CycleIndex,
): boolean {
  const binding = cycles?.bindingAt(task.id, date);
  if (binding) {
    return binding.scheduledToday && inActiveRange(task.intervals, date);
  }
  return isApplicable(task.intervals, date);
}

export function applicableTasks(
  tasks: Task[],
  date: string,
  cycles?: CycleIndex,
): Task[] {
  return tasks.filter((task) => isTaskApplicable(task, date, cycles));
}

/**
 * 当天命中的最新一段区间；多段重叠时以 start 最晚的为准。
 * 用于读取当前区间的截止日期，避免拿旧区间的 end 误显示倒计时。
 * coverageOnly 用于受循环控制的任务：节奏由循环决定，区间只看起止。
 */
export function currentInterval(
  intervals: Interval[],
  date: string,
  coverageOnly = false,
): Interval | null {
  let current: Interval | null = null;
  for (const interval of intervals) {
    if (coverageOnly ? !intervalCovers(interval, date) : !isApplicable([interval], date)) {
      continue;
    }
    if (current === null || interval.start > current.start) {
      current = interval;
    }
  }
  return current;
}
