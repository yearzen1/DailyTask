import { diffDays } from "./date";
import type { Interval, Task } from "./types";

/** 截止前多少天开始显示「即将停用」；第 7 天仍是，第 8 天回到进行中。 */
export const ENDING_SOON_DAYS = 7;

/** 任务在某个业务日期所处的阶段；不依赖 everyDays。 */
export type TaskPhase =
  | "never"
  | "scheduled"
  | "active"
  | "activeUntil"
  | "endingToday"
  | "endingLater"
  | "ended";

export interface TaskLifecycle {
  phase: TaskPhase;
  /** 今天命中的最新一段；未覆盖今天时为 null。 */
  current: Interval | null;
  /** 未来最早开始的一段；今天已覆盖或没有未来段时为 null。 */
  next: Interval | null;
  /** 起止列展示用的最新一段。 */
  latest: Interval | null;
}

/** 面向界面的任务状态：never / ended 都显示为已停用。 */
export type TaskStatus =
  | "active"
  | "scheduled"
  | "endingToday"
  | "endingLater"
  | "disabled";

/** 区间是否覆盖指定日期；end = null 表示至今有效。 */
export function intervalCovers(interval: Interval, date: string): boolean {
  return (
    interval.start <= date &&
    (interval.end === null || date <= interval.end)
  );
}

/** start 升序；同 start 时 end 升序，null（无限）排最后。 */
function byStartThenEnd(a: Interval, b: Interval): number {
  const byStart = a.start.localeCompare(b.start);
  if (byStart !== 0) {
    return byStart;
  }
  const aEnd = a.end ?? "9999-12-31";
  const bEnd = b.end ?? "9999-12-31";
  return aEnd.localeCompare(bEnd);
}

/**
 * 先看今天被哪一段区间覆盖，再按该段是否结束分流；
 * 今天没有覆盖时，未来还有区间是「未开始」，否则才是「已停用」。
 * 详见 docs/specs/task-lifecycle.md。
 */
export function taskLifecycle(task: Task, today: string): TaskLifecycle {
  const sorted = [...task.intervals].sort(byStartThenEnd);
  const latest = sorted[sorted.length - 1] ?? null;

  let current: Interval | null = null;
  for (const interval of sorted) {
    if (intervalCovers(interval, today)) {
      current = interval;
    }
  }

  if (current !== null) {
    let phase: TaskPhase;
    if (current.end === null) {
      phase = "active";
    } else if (current.end === today) {
      phase = "endingToday";
    } else if (diffDays(current.end, today) <= ENDING_SOON_DAYS) {
      phase = "endingLater";
    } else {
      phase = "activeUntil";
    }
    return { phase, current, next: null, latest };
  }

  const next = sorted.find((interval) => interval.start > today) ?? null;
  if (next !== null) {
    return { phase: "scheduled", current: null, next, latest };
  }

  return {
    phase: sorted.length === 0 ? "never" : "ended",
    current: null,
    next: null,
    latest,
  };
}

export function taskStatusOf(lifecycle: TaskLifecycle): TaskStatus {
  switch (lifecycle.phase) {
    case "never":
    case "ended":
      return "disabled";
    case "activeUntil":
      return "active";
    default:
      return lifecycle.phase;
  }
}

/** 只有当前开放区间可以停用；已结束 / 未来才开始的段没有可关的区间。 */
export function canStop(lifecycle: TaskLifecycle): boolean {
  return lifecycle.phase === "active";
}

/** 只有已结束或从未启用的任务显示「重新启用」；仍在进行中的任务用编辑改截止日。 */
export function canResume(lifecycle: TaskLifecycle): boolean {
  return lifecycle.phase === "ended" || lifecycle.phase === "never";
}

export function isRetiredPhase(phase: TaskPhase): boolean {
  return phase === "never" || phase === "ended";
}
