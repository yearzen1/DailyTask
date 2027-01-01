# 领域函数

> 类型：参考
> 状态：稳定
> 适用版本：v0.1.9+
> 相关：reference/data-model.md、explanation/product-decisions.md、how-to/testing.md

`src/domain/**` 是纯 TypeScript：无 IO、无 React、无 Tauri。所有规则必须能直接单测。

---

## 1. 日期

```ts
formatDate(date: Date): string
isDateString(value: string): boolean
logicalToday(now: Date, start: Pick<Settings, "dayStartHour" | "dayStartMinute">): string
addDays(date: string, days: number): string
diffDays(later: string, earlier: string): number
range(start: string, end: string): string[]
```

- 全应用只允许 `logicalToday()` 产出「今天」
- 业务日期统一 `YYYY-MM-DD`
- 每日换日时间默认 `00:00`，跟随自然日。其他时间到点进入明天，例如设为 `12:00`，1 月 1 日中午开始算 1 月 2 日

## 2. 区间与适用性

```ts
isApplicable(intervals: Interval[], date: string): boolean
applicableTasks(tasks: Task[], date: string): Task[]
currentInterval(intervals: Interval[], date: string): Interval | null
taskLifecycle(task: Task, today: string): TaskLifecycle
isRetired(task: Task, today: string): boolean
```

`currentInterval` 返回当天命中的最新一段区间，用于读取截止日期；多段重叠时以 `start` 最晚的为准。

`taskLifecycle` 返回任务在 `today` 的生命周期阶段，任务管理与任务表共用：

```ts
type TaskPhase =
  | "never"        // 没有任何区间
  | "scheduled"    // 今天不在区间内，但未来有区间
  | "active"       // 今天在开放区间内
  | "activeUntil"  // 今天在区间内，截止日还有 8 天以上
  | "endingToday"  // 今天在区间内，end = today
  | "endingLater"  // 今天在区间内，1 ≤ end - today ≤ 7
  | "ended";       // 所有区间都已结束

interface TaskLifecycle {
  phase: TaskPhase;
  current: Interval | null; // 今天命中的最新一段
  next: Interval | null;    // 未来最早开始的一段
  latest: Interval | null;  // 起止列展示用的最新一段
}
```

判定顺序见 [specs/task-lifecycle.md](../specs/task-lifecycle.md)：今天覆盖的段优先，其次未来段，最后才是已停用；`everyDays` 不参与状态判定。「即将停用」只在截止前 `ENDING_SOON_DAYS = 7` 天内出现，`activeUntil` 与 `active` 都映射为界面上的「进行中」。

`isRetired`：`phase === "never" || phase === "ended"` → 已停用；未来才启用的任务不算，空档里还有未来段的任务也不算。

规则：

1. 日期必须落在任一段区间 `[start, end ?? +∞]`
2. 区间有 `everyDays` 时，以 `start` 为第 1 天，`diffDays(date, start) % everyDays === 0`
3. 同一任务多段区间任一命中即适用
4. 每段区间的周期独立锚定，编辑某段不影响其他段

不画任何标记（留白）且不可点。

## 2.5 名称段

```ts
namePeriodsOf(task: Task): NamePeriod[]      // 按 start 升序；缺省时合成一段
currentNamePeriod(task: Task): NamePeriod
currentName(task: Task): string
isDateInNamePeriod(period: NamePeriod, date: string): boolean
nameOn(task: Task, date: string): string
```

- 任务名按日期分段保存，旧段永不改写
- `namePeriodsOf` 在任务没有 `namePeriods` 时，用 `task.name` 合成一段覆盖最早区间到至今
- `namePeriodsOf` 让第一个名称段的起点始终等于任务最早区间起点（无区间时用创建日）；该起点不越过第一段自己的 `end`
- 日期落在段外时 `nameOn` 退回最近的段，保证异常数据下也有名字
- 网格与统计按名称段拆行；今日页、挂件继续使用 `currentName`

## 2.6 任务类型树

```ts
resolveTaskTypeId(task: Task): string          // typeId ?? category
resolveTaskTypes(types?: TaskType[]): TaskType[]
buildTypeTree(types: TaskType[]): TypeNode[]
flattenTypeTree(types: TaskType[]): FlatType[] // 带 depth / path
descendantTypeIds(types: TaskType[], id: string): Set<string>
isTypeDescendant(types, ancestorId, id): boolean
sortedTasksByType(tasks: Task[], types: TaskType[]): Task[]
typeDropZone(clientY, top, height): "before" | "inside" | "after"
planTypeMove(types, sourceId, targetId, position): { parentId, index } | null
```

- `resolveTaskTypes`：空列表才回退两个默认类型；非空列表原样使用
- `typeDropZone`：按行上三分之一 → 前插，下三分之一 → 后插，中间 → 作为子类型
- `planTypeMove`：拒绝移动自身、拖到自身子孙下

- 内置类型 id 为 `voluntary` / `forced`，可被改名、拖动、嵌套和删除，不再有行为限制
- 树顺序：先父后子；同级按 `sort_order`，相同再按 `created_at`
- 父组计数聚合整棵子树；父组折叠隐藏全部子孙
- 旧数据只有 `category` 时按同名内置类型分组
- 改父级不能形成环；同一父级下名称唯一

## 2.7 计划与循环类型

```ts
type PlanSpec = {
  kind: "single";
  typeId: string;
  anchor: string;
  name: string;
  everyDays: number;
  end: string | null;
};

type PlanError =
  | "empty-name" | "bad-anchor" | "missing-type" | "end-before-start";

validatePlan(spec: PlanSpec): PlanError | null
materializePlan(spec: PlanSpec): PlanTaskInput[]

interface CycleScheduleVersion { effectiveFrom: string; days: string[][] }
interface CycleSchedule { anchor: string; versions: CycleScheduleVersion[] }

interface CycleBinding {
  typeId: string;
  dayIndex: number;
  dayCount: number;
  scheduledToday: boolean;
}

interface CycleIndex {
  bindingAt(taskId: string, date: string): CycleBinding | null;
}

isCycleType(type: TaskType): boolean
sanitizeCycleSchedule(raw: unknown): CycleSchedule | null
cycleVersionAt(schedule: CycleSchedule, date: string): CycleScheduleVersion | null
cycleDayIndex(schedule: CycleSchedule, date: string): number
cycleTasksOn(schedule: CycleSchedule, date: string): string[]
buildCycleIndex(types: readonly TaskType[]): CycleIndex
createCycleSchedule(anchor: string, days: string[][]): CycleSchedule
validateCycleDays(
  days: { taskId: string | null; name: string }[][],
  tasks: ReadonlyMap<string, { name: string }>,
): CyclePlanError | null
previewCycleSchedule(
  anchor: string,
  days: string[][],
  start: string,
  count: number,
): { date: string; dayIndex: number; taskIds: string[] }[]
nextCycleVersion(
  schedule: CycleSchedule,
  days: string[][],
  effectiveFrom: string,
): CycleSchedule
```

- `materializePlan`：`single` → 1 条任务输入
- `buildCycleIndex`：扫描所有带 `cycle` 的类型，按日期选中各自最新生效版本；建立 `taskId → binding`，`scheduledToday` 表示当天 dayIndex 的列表是否包含该任务
- 受循环控制的任务适用性：`binding.scheduledToday && 至少一段区间覆盖当天（忽略 everyDays）`
- 不受循环控制的任务退回 `isApplicable(intervals, date)`（区间 + everyDays）
- 完整契约与验收见 [specs/plan-spec.md](../specs/plan-spec.md)

## 2.8 循环类型用例

```ts
// app/cycle.ts
createCycleType(input: { name; parentId; color?; anchor; days: CycleEditorDay[] }): Promise<TaskType>
updateCyclePlan(input: { typeId; days: CycleEditorDay[]; today }): Promise<{ effective: string }>
assignTasksToTypeWithCycle(taskIds: string[], targetTypeId: string, today: string): Promise<void>
deleteTaskWithCycleCleanup(taskId: string, confirmation: DeleteConfirmation, today: string): Promise<void>
migrateLegacyRotationGroups(db: SqlDatabase): Promise<boolean>
```

- `createCycleType`：建叶子循环类型 + 新任务 + 移入已有普通任务
- `updateCyclePlan`：从 `today + 1` 起追加/替换版本，新任务创建、移入/移出任务归属
- `assignTasksToTypeWithCycle`：目标为循环类型时拒绝；从循环类型移出时追加明天版本并从日程删除
- `deleteTaskWithCycleCleanup`：删除任务后尽力从各循环类型最新版本移除其 id，全部为空则清空日程
- `migrateLegacyRotationGroups`：把 v0.1.28 有效 `rotationGroups` 迁移为循环类型并删除旧键
- 完整规则与验收见 [specs/plan-spec.md](../specs/plan-spec.md)

## 3. 格子投影

```ts
type CellState = "done" | "missed" | "skipped" | "pending" | "none";

projectCell(
  task: Task,
  date: string,
  checkin: Checkin | undefined,
  settings: Settings,
  today: string,
  cycles?: CycleIndex,
): CellState
```

`dayProgress`、`taskStreak`、`completionRate30` 同样接受可选的 `CycleIndex` 作为末尾参数；选择器统一由类型列表构建一次并传入。

`progressOf(items, stateOf)` 汇总已经投影的行，跳过 `none`，与 `dayProgress` 使用相同口径。统计页用 `taskMetrics` 在同一轮倒序遍历中计算连续完成天数与近 30 天完成率；遇到 missed 只停止连续计数，仍须统计窗口内的更早记录。任务表仅在任务、类型或逻辑日改变时重建分组和日期轴，打卡更新会刷新格子缓存。

判定顺序：

1. 不适用 → `none`
2. 有打卡记录 → 直接返回记录状态
3. `date >= today` → `pending`
4. 过去 + `autoSettleMissed` → `missed`（只投影，不写库）
5. 其余 → `pending`

自动结算只影响展示，避免启动时批量写库，也避免改设置后历史被永久污染。

## 4. 今日进度

```ts
dayProgress(tasks, checkins, date, settings, today): {
  done, missed, skipped, pending, applicable, checkedIn, ratio
}

combineProgress(progress, { done, total }): DayProgress
```

- 任务分母 = `applicable - skipped`
- 总分母 = 任务分母 + 到期待办行数
- `skipped` 不进分母
- 值不是状态；没有判定时写值按 `done` 计算
- `checkedIn = done + missed`，`ratio` 为打卡率，分母为零时返回 0
- 待办没有 `skipped` / `missed`：`done` 进分子，未完成进 `pending`；`missed` 仍只统计任务
- 待办分母按当日列表行数算，当天完成保留的行也计入
- 没有到期待办时结果与纯任务进度一致

## 5. 连续天数

```ts
interface DateRange { start: string; end: string }

taskStreak(task, checkins, today, settings, range?: DateRange): number
```

- 从今天或 `range.end`（取较早者）往前遍历
- `done` +1
- `missed` 立即中断
- `skipped`、`pending`、不适用日期不计数也不中断
- 不越过 `range.start`，最多回看 3660 天
- 名称分段的旧段以段结束日为终点

## 6. 近 30 天完成率

```ts
completionRate30(task, checkins, today, settings, range?: DateRange): number
```

- 分母只含 `done + missed`
- `skipped`、`pending`、不适用日期不进分母
- 窗口固定 30 天，终点为今天或 `range.end`（取较早者）
- 不越过 `range.start`
- 分母为 0 时返回 0
- 名称分段的旧段以段结束日为窗口终点

## 7. 单击循环

```ts
nextCellState(state): CheckinStatus | null
```

```text
pending / skipped → done
done              → missed
missed            → null（删除该行）
```

今日页、挂件、网格状态编辑共用同一规则。

## 7.5 任务管理列宽

```ts
sanitizeManageColumnWidths(raw: unknown): number[]
resizeBoundary(widths: number[], boundary: number, delta: number): number[]
resetColumnWidth(widths: number[], index: number): number[]
```

- 5 列百分比，和 100；默认 `[24, 16, 16, 18, 26]`
- `sanitizeManageColumnWidths` 兼容旧版本的 6 段数组：丢掉「类型」列后等比缩放
- `resizeBoundary` 只改分隔线两侧两列，两侧夹在各自最小 / 最大宽之间
- `resetColumnWidth` 让目标列精确回到默认宽，差值按其余列余量分摊
- 规则细节见 [specs/manage-column-resize.md](../specs/manage-column-resize.md)

## 8. 边界与测试

必须覆盖：

- 区间首日 / 末日 / 前后一天
- `end = null`
- 多段区间与空档
- 每 N 天的锚点与跨段独立周期
- `today` 边界、自动结算开关
- skipped 对 streak / 完成率的影响
- 名称段边界、旧段统计终点
- 类型树嵌套、父组聚合、环拒绝、旧数据回退
- 旧 `recorded` 数据迁移后按 done 计算

测试文件：

- `src/domain/*.test.ts`
- `src/db/intervals.test.ts`（真实 SQLite）
- `src/db/checkins.test.ts`（真实 SQLite）
- `src/db/migrations.test.ts`（迁移回填）
