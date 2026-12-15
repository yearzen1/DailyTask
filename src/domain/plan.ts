import { isDateString } from "./date";
import { normalizeEveryDays } from "./intervals";

/**
 * 计划规格：新建单个任务的统一输入契约。
 * 循环类型由 domain/cycle.ts 管理，不再把轮换编译进任务区间。
 */

export interface PlanBase {
  typeId: string;
  /** 任务启用日。 */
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

export type PlanSpec = SinglePlan;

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
  | "bad-anchor"
  | "missing-type"
  | "end-before-start";

export function validatePlan(spec: PlanSpec): PlanError | null {
  if (!spec.typeId) {
    return "missing-type";
  }
  if (!isDateString(spec.anchor)) {
    return "bad-anchor";
  }
  if (spec.name.trim() === "") {
    return "empty-name";
  }
  if (spec.end !== null && spec.end < spec.anchor) {
    return "end-before-start";
  }
  return null;
}

export function materializePlan(spec: PlanSpec): PlanTaskInput[] {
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
