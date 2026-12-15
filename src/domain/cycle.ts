import { addDays, diffDays, isDateString } from "./date";
import type { CycleSchedule, CycleScheduleVersion, TaskType } from "./types";

export const MAX_CYCLE_DAYS = 14;
export const MAX_CYCLE_TASKS = 30;

export interface CyclePreviewDay {
  date: string;
  dayIndex: number;
  taskIds: string[];
}

export interface CycleBinding {
  typeId: string;
  dayIndex: number;
  dayCount: number;
  scheduledToday: boolean;
}

export interface CycleIndex {
  bindingAt(taskId: string, date: string): CycleBinding | null;
}

export interface CycleItemDraft {
  taskId: string | null;
  name: string;
}

export type CyclePlanError =
  | "empty-cycle"
  | "too-many-days"
  | "too-many-tasks"
  | "empty-name"
  | "duplicate-name"
  | "duplicate-task-day";

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === "object" && value !== null && !Array.isArray(value);
}

function mod(value: number, length: number): number {
  return ((value % length) + length) % length;
}

export function isCycleType(
  type: TaskType | null | undefined,
): type is TaskType & { cycle: CycleSchedule } {
  return Boolean(type?.cycle);
}

function sanitizeDays(raw: unknown): string[][] | null {
  if (!Array.isArray(raw) || raw.length === 0 || raw.length > MAX_CYCLE_DAYS) {
    return null;
  }
  const days: string[][] = [];
  const all = new Set<string>();
  for (const rawDay of raw) {
    if (!Array.isArray(rawDay)) {
      return null;
    }
    const day: string[] = [];
    const seen = new Set<string>();
    for (const rawId of rawDay) {
      if (typeof rawId !== "string" || rawId === "" || seen.has(rawId)) {
        return null;
      }
      seen.add(rawId);
      day.push(rawId);
      all.add(rawId);
    }
    days.push(day);
  }
  if (all.size === 0 || all.size > MAX_CYCLE_TASKS) {
    return null;
  }
  return days;
}

/** 循环日程结构校验；无效返回 null，不做任何隐式修复。 */
export function sanitizeCycleSchedule(raw: unknown): CycleSchedule | null {
  if (!isRecord(raw)) {
    return null;
  }
  if (typeof raw.anchor !== "string" || !isDateString(raw.anchor)) {
    return null;
  }
  if (!Array.isArray(raw.versions) || raw.versions.length === 0) {
    return null;
  }
  const versions: CycleScheduleVersion[] = [];
  const seenEffective = new Set<string>();
  for (const item of raw.versions) {
    if (!isRecord(item)) {
      return null;
    }
    if (typeof item.effectiveFrom !== "string" || !isDateString(item.effectiveFrom)) {
      return null;
    }
    if (seenEffective.has(item.effectiveFrom)) {
      return null;
    }
    const days = sanitizeDays(item.days);
    if (days === null) {
      return null;
    }
    seenEffective.add(item.effectiveFrom);
    versions.push({ effectiveFrom: item.effectiveFrom, days });
  }
  versions.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  if (versions[0].effectiveFrom !== raw.anchor) {
    return null;
  }
  for (const version of versions) {
    if (version.effectiveFrom < raw.anchor) {
      return null;
    }
  }
  return { anchor: raw.anchor, versions };
}

export function cloneDays(days: readonly (readonly string[])[]): string[][] {
  return days.map((day) => [...day]);
}

export function createCycleSchedule(
  anchor: string,
  days: readonly (readonly string[])[],
): CycleSchedule {
  return {
    anchor,
    versions: [{ effectiveFrom: anchor, days: cloneDays(days) }],
  };
}

export function cycleVersionAt(
  schedule: CycleSchedule,
  date: string,
): CycleScheduleVersion | null {
  let found: CycleScheduleVersion | null = null;
  for (const version of schedule.versions) {
    if (version.effectiveFrom <= date) {
      found = version;
    }
  }
  return found;
}

/** 当天在循环中的 0-based 位置；用当前生效版本的天数计算。 */
export function cycleDayIndex(
  schedule: CycleSchedule,
  date: string,
): number {
  const version = cycleVersionAt(schedule, date) ?? schedule.versions[0];
  if (!version || version.days.length === 0) {
    return 0;
  }
  return mod(diffDays(date, schedule.anchor), version.days.length);
}

/** 某个日期轮到哪些任务；没有生效版本时返回空。 */
export function cycleTasksOn(
  schedule: CycleSchedule,
  date: string,
): string[] {
  const version = cycleVersionAt(schedule, date);
  if (!version || version.days.length === 0) {
    return [];
  }
  const index = mod(diffDays(date, schedule.anchor), version.days.length);
  return version.days[index] ?? [];
}

export function nextCycleVersion(
  schedule: CycleSchedule,
  days: readonly (readonly string[])[],
  effectiveFrom: string,
): CycleSchedule {
  const nextDays = cloneDays(days);
  const exists = schedule.versions.some(
    (version) => version.effectiveFrom === effectiveFrom,
  );
  const versions = schedule.versions.map((version) =>
    version.effectiveFrom === effectiveFrom
      ? { effectiveFrom, days: nextDays }
      : { effectiveFrom: version.effectiveFrom, days: cloneDays(version.days) },
  );
  if (!exists) {
    versions.push({ effectiveFrom, days: nextDays });
    versions.sort((a, b) => a.effectiveFrom.localeCompare(b.effectiveFrom));
  }
  return { anchor: schedule.anchor, versions };
}

export function previewCycleSchedule(
  anchor: string,
  days: readonly (readonly string[])[],
  start: string,
  count: number,
): CyclePreviewDay[] {
  const total = Math.max(0, Math.trunc(count));
  if (days.length === 0 || total === 0) {
    return [];
  }
  return Array.from({ length: total }, (_, offset) => {
    const date = addDays(start, offset);
    const dayIndex = mod(diffDays(date, anchor), days.length);
    return { date, dayIndex, taskIds: [...days[dayIndex]] };
  });
}

export function buildCycleIndex(types: readonly TaskType[]): CycleIndex {
  const cache = new Map<string, Map<string, CycleBinding>>();
  const byDate = (date: string): Map<string, CycleBinding> => {
    const cached = cache.get(date);
    if (cached) {
      return cached;
    }
    const map = new Map<string, CycleBinding>();
    for (const type of types) {
      const schedule = type.cycle;
      if (!schedule) {
        continue;
      }
      const version = cycleVersionAt(schedule, date);
      if (!version || version.days.length === 0) {
        continue;
      }
      const dayIndex = mod(
        diffDays(date, schedule.anchor),
        version.days.length,
      );
      const scheduled = new Set(version.days[dayIndex] ?? []);
      for (const day of version.days) {
        for (const taskId of day) {
          if (map.has(taskId)) {
            continue;
          }
          map.set(taskId, {
            typeId: type.id,
            dayIndex,
            dayCount: version.days.length,
            scheduledToday: scheduled.has(taskId),
          });
        }
      }
    }
    cache.set(date, map);
    return map;
  };

  return {
    bindingAt: (taskId, date) => byDate(date).get(taskId) ?? null,
  };
}

export function validateCycleDays(
  days: readonly (readonly CycleItemDraft[])[],
  tasks: ReadonlyMap<string, { name: string }>,
): CyclePlanError | null {
  if (days.length > MAX_CYCLE_DAYS) {
    return "too-many-days";
  }
  const identities = new Set<string>();
  const newNames = new Set<string>();
  const existingNames = new Set<string>();

  for (const day of days) {
    const seenTasks = new Set<string>();
    for (const item of day) {
      if (item.taskId !== null) {
        if (seenTasks.has(item.taskId)) {
          return "duplicate-task-day";
        }
        seenTasks.add(item.taskId);
        identities.add(`id:${item.taskId}`);
        existingNames.add((tasks.get(item.taskId)?.name ?? item.name).trim());
        continue;
      }
      const name = item.name.trim();
      if (name === "") {
        return "empty-name";
      }
      if (newNames.has(name)) {
        return "duplicate-name";
      }
      newNames.add(name);
      identities.add(`new:${name}`);
    }
  }

  if (identities.size === 0) {
    return "empty-cycle";
  }
  if (identities.size > MAX_CYCLE_TASKS) {
    return "too-many-tasks";
  }
  for (const name of newNames) {
    if (existingNames.has(name)) {
      return "duplicate-name";
    }
  }
  return null;
}
