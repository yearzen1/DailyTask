import { addDays, diffDays, isDateString } from "./date";
import { normalizeEveryDays } from "./intervals";
import type { Interval, RotationGroup, Task } from "./types";

/**
 * 计划规格：创建任务的统一输入契约。
 * `single` 生成 1 个任务，`rotation` 生成一组按日历轮流出现的任务。
 * 运行时仍以任务区间为准，不引入新的调度实体。
 */

export interface PlanBase {
  typeId: string;
  /** 第一个出现日；轮换组以这天作为第 1 个成员的日子。 */
  anchor: string;
}

export interface SinglePlan extends PlanBase {
  kind: "single";
  name: string;
  /** 1 = 每天；N = 每 N 天。 */
  everyDays: number;
  /** 截止日期；null = 一直有效。 */
  end: string | null;
}

export interface RotationPlan extends PlanBase {
  kind: "rotation";
  /** 2–12 个动作名，按轮换顺序。 */
  names: string[];
}

export type PlanSpec = SinglePlan | RotationPlan;

/** materializePlan 的唯一产物，和 repo.createTask 的输入同构。 */
export interface PlanTaskInput {
  name: string;
  typeId: string;
  startDate: string;
  endDate: string | null;
  everyDays: number;
}

export type PlanError =
  | "empty-name"
  | "duplicate-name"
  | "too-few-members"
  | "too-many-members"
  | "bad-anchor"
  | "missing-type"
  | "end-before-start";

export const MIN_ROTATION_MEMBERS = 2;
export const MAX_ROTATION_MEMBERS = 12;

export interface PreviewDay {
  date: string;
  label: string;
}

export interface RotationMembership {
  group: RotationGroup;
  /** 0-based 轮换位置。 */
  index: number;
  size: number;
}

export type PlanBadge =
  | { kind: "everyDays"; count: number }
  | { kind: "rotation"; index: number; size: number };

function trimmed(names: readonly string[]): string[] {
  return names.map((name) => name.trim());
}

export function validatePlan(spec: PlanSpec): PlanError | null {
  if (!spec.typeId) {
    return "missing-type";
  }
  if (!isDateString(spec.anchor)) {
    return "bad-anchor";
  }

  if (spec.kind === "single") {
    if (spec.name.trim() === "") {
      return "empty-name";
    }
    if (spec.end !== null && spec.end < spec.anchor) {
      return "end-before-start";
    }
    return null;
  }

  if (spec.names.length < MIN_ROTATION_MEMBERS) {
    return "too-few-members";
  }
  if (spec.names.length > MAX_ROTATION_MEMBERS) {
    return "too-many-members";
  }
  const names = trimmed(spec.names);
  if (names.some((name) => name === "")) {
    return "empty-name";
  }
  if (new Set(names).size !== names.length) {
    return "duplicate-name";
  }
  return null;
}

/**
 * 把计划编译成 1..N 条任务输入：
 * - single：1 条，启用日 = anchor
 * - rotation：第 i 条启用日 = anchor + i，间隔 = 成员数
 */
export function materializePlan(spec: PlanSpec): PlanTaskInput[] {
  if (spec.kind === "single") {
    return [
      {
        name: spec.name.trim(),
        typeId: spec.typeId,
        startDate: spec.anchor,
        endDate: spec.end,
        everyDays: normalizeEveryDays(spec.everyDays),
      },
    ];
  }

  const names = trimmed(spec.names);
  const everyDays = normalizeEveryDays(names.length);
  return names.map((name, index) => ({
    name,
    typeId: spec.typeId,
    startDate: addDays(spec.anchor, index),
    endDate: null,
    everyDays,
  }));
}

/** 从 anchor 起预览接下来几天分别做什么。 */
export function previewPlan(spec: PlanSpec, days: number): PreviewDay[] {
  const count = Math.max(0, Math.trunc(days));
  if (count === 0) {
    return [];
  }

  if (spec.kind === "single") {
    const everyDays = normalizeEveryDays(spec.everyDays);
    const name = spec.name.trim();
    const preview: PreviewDay[] = [];
    for (let index = 0; index < count; index += 1) {
      if (index % everyDays === 0) {
        preview.push({ date: addDays(spec.anchor, index), label: name });
      }
    }
    return preview;
  }

  const names = trimmed(spec.names);
  if (names.length === 0) {
    return [];
  }
  return Array.from({ length: count }, (_, index) => ({
    date: addDays(spec.anchor, index),
    label: names[index % names.length],
  }));
}

function hasAlignedOpenInterval(
  task: Task,
  expectedStart: string,
  everyDays: number,
): boolean {
  return task.intervals.some(
    (interval) =>
      interval.end === null &&
      interval.start === expectedStart &&
      normalizeEveryDays(interval.everyDays) === everyDays,
  );
}

/**
 * 把有效的轮换组展开成 taskId → 位置。组失效时整组跳过：
 * 成员都存在、数量一致、每人都有同一基准日的开放区间，且基准日与 anchor 对齐。
 */
export function buildRotationIndex(
  groups: readonly RotationGroup[],
  tasks: readonly Task[],
): Map<string, RotationMembership> {
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const index = new Map<string, RotationMembership>();

  for (const group of groups) {
    const size = group.taskIds.length;
    if (size < MIN_ROTATION_MEMBERS || size > MAX_ROTATION_MEMBERS) {
      continue;
    }
    if (new Set(group.taskIds).size !== size) {
      continue;
    }
    if (!isDateString(group.anchor)) {
      continue;
    }

    const members = group.taskIds.map((id) => byId.get(id));
    if (members.some((task) => task === undefined)) {
      continue;
    }
    const typed = members as Task[];

    // 一个任务最多属于一个有效组；后出现的重叠组整组忽略。
    if (group.taskIds.some((taskId) => index.has(taskId))) {
      continue;
    }

    const base = findRotationBase(typed, group.anchor, size);
    if (base === null) {
      continue;
    }

    group.taskIds.forEach((taskId, position) => {
      index.set(taskId, { group, index: position, size });
    });
  }

  return index;
}

/** 从第一个成员的开放区间反推基准日，再校验所有成员与 anchor 对齐。 */
function findRotationBase(
  members: readonly Task[],
  anchor: string,
  size: number,
): string | null {
  const first = members[0];
  const candidates = first.intervals.filter(
    (interval: Interval) =>
      interval.end === null &&
      normalizeEveryDays(interval.everyDays) === size,
  );

  for (const candidate of candidates) {
    if (diffDays(candidate.start, anchor) % size !== 0) {
      continue;
    }
    const aligned = members.every((task, position) =>
      hasAlignedOpenInterval(task, addDays(candidate.start, position), size),
    );
    if (aligned) {
      return candidate.start;
    }
  }
  return null;
}

/** 任务管理徽标：有效轮换组优先，避免同时显示「每 N 天」。 */
export function planBadges(
  membership: RotationMembership | undefined,
  latestEveryDays: number,
): PlanBadge[] {
  if (membership) {
    return [
      { kind: "rotation", index: membership.index, size: membership.size },
    ];
  }
  if (latestEveryDays > 1) {
    return [{ kind: "everyDays", count: latestEveryDays }];
  }
  return [];
}
