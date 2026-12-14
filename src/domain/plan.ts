import { addDays, diffDays, isDateString } from "./date";
import { normalizeEveryDays } from "./intervals";
import type { RotationGroup, Task } from "./types";

/**
 * 计划规格：创建任务的统一输入契约。
 * `single` 生成 1 个任务，`rotation` 生成一组按日历分块轮流出现的任务。
 * 运行时仍以任务区间为准，不引入新的调度实体。
 */

export interface PlanBase {
  typeId: string;
  /** 第一个出现日；轮换组以这天作为当前周期的第 1 天。 */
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
  /** 每天做几个动作；1..names.length，缺省 1。 */
  perDay: number;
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
  perDay: number;
  /** 0-based 第几天（一个周期内）。 */
  day: number;
  dayCount: number;
}

function trimmed(names: readonly string[]): string[] {
  return names.map((name) => name.trim());
}

/** 每天动作数：取整后夹到 1..成员数；坏值按 1。 */
export function normalizePerDay(value: number, memberCount: number): number {
  const size = Number.isFinite(memberCount)
    ? Math.max(0, Math.trunc(memberCount))
    : 0;
  if (size === 0 || !Number.isFinite(value)) {
    return 1;
  }
  return Math.min(size, Math.max(1, Math.trunc(value)));
}

/** 轮换动作名规则；创建与编辑共用。 */
export function validateRotationNames(
  names: readonly string[],
): PlanError | null {
  if (names.length < MIN_ROTATION_MEMBERS) {
    return "too-few-members";
  }
  if (names.length > MAX_ROTATION_MEMBERS) {
    return "too-many-members";
  }
  const trimmedNames = trimmed(names);
  if (trimmedNames.some((name) => name === "")) {
    return "empty-name";
  }
  if (new Set(trimmedNames).size !== trimmedNames.length) {
    return "duplicate-name";
  }
  return null;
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

  return validateRotationNames(spec.names);
}

/**
 * 把计划编译成 1..N 条任务输入：
 * - single：1 条，启用日 = anchor
 * - rotation：第 i 条启用日 = anchor + floor(i / perDay)，
 *   间隔 = ceil(成员数 / perDay)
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
  if (names.length === 0) {
    return [];
  }
  const perDay = normalizePerDay(spec.perDay, names.length);
  const dayCount = Math.ceil(names.length / perDay);

  return names.map((name, index) => ({
    name,
    typeId: spec.typeId,
    startDate: addDays(spec.anchor, Math.floor(index / perDay)),
    endDate: null,
    everyDays: dayCount,
  }));
}

/** 从 anchor 起预览每天做什么；同一天的多个动作名用 ` + ` 连接。 */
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
  const perDay = normalizePerDay(spec.perDay, names.length);
  const dayCount = Math.ceil(names.length / perDay);

  return Array.from({ length: count }, (_, offset) => {
    const cycleDay = offset % dayCount;
    const start = cycleDay * perDay;
    return {
      date: addDays(spec.anchor, offset),
      label: names.slice(start, start + perDay).join(" + "),
    };
  });
}

/**
 * 把有效的轮换组展开成 taskId → 位置。组失效时整组跳过：
 * 成员都存在、数量一致，且每人都有 `anchor + floor(i / perDay)` 的开放区间。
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

    const perDay = normalizePerDay(group.perDay ?? 1, size);
    const dayCount = Math.ceil(size / perDay);
    const aligned = typed.every((task, position) => {
      const start = addDays(group.anchor, Math.floor(position / perDay));
      return task.intervals.some(
        (interval) =>
          interval.end === null &&
          interval.start === start &&
          normalizeEveryDays(interval.everyDays) === dayCount,
      );
    });
    if (!aligned) {
      continue;
    }

    group.taskIds.forEach((taskId, position) => {
      index.set(taskId, {
        group,
        index: position,
        size,
        perDay,
        day: Math.floor(position / perDay),
        dayCount,
      });
    });
  }

  return index;
}

/** 只保留现存成员 ≥ 2 的组；不足 2 个的整组删除，用于启动 / 导入兜底。 */
export function pruneRotationGroups(
  groups: readonly RotationGroup[],
  tasks: readonly Task[],
): RotationGroup[] {
  const existing = new Set(tasks.map((task) => task.id));
  return groups.filter(
    (group) =>
      group.taskIds.filter((taskId) => existing.has(taskId)).length >=
      MIN_ROTATION_MEMBERS,
  );
}

/** 当前周期跑完后的下一个周期起点；组还没开始时返回 anchor。 */
export function rotationNextCycle(
  group: RotationGroup,
  today: string,
): string {
  const size = group.taskIds.length;
  if (size === 0) {
    return group.anchor;
  }
  const perDay = normalizePerDay(group.perDay ?? 1, size);
  const dayCount = Math.max(1, Math.ceil(size / perDay));
  if (today < group.anchor) {
    return group.anchor;
  }
  const cycles = Math.floor(diffDays(today, group.anchor) / dayCount) + 1;
  return addDays(group.anchor, cycles * dayCount);
}

export interface RotationEditMember {
  /** null = 新动作。 */
  taskId: string | null;
  name: string;
}

export interface RotationEditInput {
  group: RotationGroup;
  tasks: readonly Task[];
  /** 目标顺序。 */
  members: readonly RotationEditMember[];
  perDay: number;
  today: string;
}

export interface RotationKeptMember {
  taskId: string | null;
  name: string;
  start: string;
  /** 未进入当前周期的开放区间，原地改；没有则按 closeOpen / append 处理。 */
  rewriteIntervalId: string | null;
  /** 已进入当前周期的开放区间截到 effective - 1，之后再追加新段。 */
  closeOpen: boolean;
  /** 生效日及以后、还没生效的区间（异常数据），直接删除。 */
  discardIntervalIds: string[];
  create: boolean;
}

export interface RotationRemovedMember {
  taskId: string;
  closeOpen: boolean;
  discardIntervalIds: string[];
}

export interface RotationEditPlan {
  effective: string;
  perDay: number;
  dayCount: number;
  kept: RotationKeptMember[];
  removed: RotationRemovedMember[];
}

/**
 * 把「改每天动作数 / 增删成员 / 调顺序」编译成区间操作。
 * 生效日是下一个周期起点；当前周期按旧计划跑完。
 */
export function planRotationEdit(
  input: RotationEditInput,
): RotationEditPlan {
  const { group, tasks, members, today } = input;
  const perDay = normalizePerDay(input.perDay, members.length);
  const dayCount = Math.max(1, Math.ceil(members.length / perDay));
  const effective = rotationNextCycle(group, today);
  const byId = new Map(tasks.map((task) => [task.id, task]));
  const targetIds = new Set(
    members
      .map((member) => member.taskId)
      .filter((taskId): taskId is string => taskId !== null),
  );

  const kept: RotationKeptMember[] = [];
  members.forEach((member, position) => {
    const name = member.name.trim();
    const start = addDays(effective, Math.floor(position / perDay));
    const task = member.taskId ? byId.get(member.taskId) : undefined;

    if (!task) {
      kept.push({
        taskId: null,
        name,
        start,
        rewriteIntervalId: null,
        closeOpen: false,
        discardIntervalIds: [],
        create: true,
      });
      return;
    }

    const open = task.intervals.filter((interval) => interval.end === null);
    const started = open.filter((interval) => interval.start < effective);
    const future = task.intervals.filter(
      (interval) => interval.start >= effective,
    );
    const rewrite =
      future.find((interval) => interval.end === null) ?? null;

    kept.push({
      taskId: task.id,
      name,
      start,
      rewriteIntervalId: rewrite?.id ?? null,
      closeOpen: started.length > 0,
      discardIntervalIds: future
        .filter((interval) => interval.id !== rewrite?.id)
        .map((interval) => interval.id),
      create: false,
    });
  });

  const removed: RotationRemovedMember[] = [];
  for (const taskId of group.taskIds) {
    if (targetIds.has(taskId)) {
      continue;
    }
    const task = byId.get(taskId);
    if (!task) {
      continue;
    }
    const open = task.intervals.filter((interval) => interval.end === null);
    removed.push({
      taskId,
      closeOpen: open.some((interval) => interval.start < effective),
      discardIntervalIds: task.intervals
        .filter((interval) => interval.start >= effective)
        .map((interval) => interval.id),
    });
  }

  return { effective, perDay, dayCount, kept, removed };
}
