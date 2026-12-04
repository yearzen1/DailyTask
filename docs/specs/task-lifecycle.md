# 任务生命周期与状态

> 类型：参考
> 状态：已实现
> 适用版本：未发布
> 相关：../reference/tasks-and-intervals.md、../reference/domain-functions.md、../reference/ui-spec.md

## 目标

用一套纯领域函数回答「任务今天处于什么阶段」，任务管理表、任务表已停用分组和类型移入/移出弹窗共用同一答案；状态与操作列都由这个阶段派生，而不是各自根据 `hasOpen` / 最新一段 `end` 猜。

## 背景

旧实现（`stores/selectors/manage.ts`）先看「有没有开放区间」，再决定是比 `start` 还是比 `end`：

```ts
if (!hasOpen) {
  // 只看 end
} else if (latest.start > today) {
  // 未开始
}
```

「未来才开始、但填了截止日」的区间 `hasOpen === false`，于是直接落到 `end > today → endingLater`。截图里的 `2026-12-07 – 2027-01-15`、今天 `2026-12-04` 因此被标成「即将停用」，实际应为「未开始」。这不是跨年比较问题，跨年只是让错误看起来更显眼；同年的未来区间 `2026-11-10 – 2026-11-20` 同样会错。

同时，任务表已停用分组用 `domain/grid.ts` 的 `isRetired`，与任务管理的停用判定不是同一套规则，空档和重叠区间下会给出不同答案。

第二个问题是「即将停用」没有时间窗口：只要今天在区间内且 `end > today`，哪怕还有两个多月结束，也显示「即将停用」。例如 `2026-11-05 – 2027-02-15`、今天 `2026-12-04`，任务正在进行中，不应提前预警。现在改为截止前 7 天内才显示「即将停用」。

## 状态模型

先判断「今天被哪一段区间覆盖」，再按该段是否结束、距离截止还有几天分流；今天没有任何区间覆盖时，看是否还有未来区间。

```text
今天在区间内
 ├─ end = null            → active       进行中
 ├─ end - today > 7       → activeUntil  进行中（有截止日）
 ├─ 1 ≤ end - today ≤ 7   → endingLater  即将停用
 └─ end = today           → endingToday  今日为止

今天不在区间内
 ├─ 还有未来区间 → scheduled    未开始
 └─ 没有未来区间 → ended        已停用
```

没有任何区间是 `never`，对用户也显示「已停用」。`activeUntil` 是内部阶段，对用户仍显示「进行中」，截止日期继续由右侧日期列展示。

| 输入 | 新结果 |
|---|---|
| 未来区间，`end = null` | 未开始 |
| 未来区间，`end > today` | 未开始 |
| 今天覆盖，`end = null` | 进行中 |
| 今天覆盖，`end - today > 7` | 进行中 |
| 今天覆盖，`1 ≤ end - today ≤ 7` | 即将停用 |
| 今天覆盖，`end = today` | 今日为止 |
| 空档，后面还有区间 | 未开始 |
| 所有区间都已结束 | 已停用 |
| 没有任何区间 | 已停用 |

### 判定顺序

1. 按 `start` 升序、再按 `end` 升序（`null` 视为最晚）排序。
2. `current` = 覆盖今天的区间中排序最后的一段（`start` 最晚）。
3. `current !== null`：
   - `end === null` → `active`
   - `end === today` → `endingToday`
   - `diffDays(end, today) <= ENDING_SOON_DAYS` → `endingLater`
   - 否则 → `activeUntil`
4. `current === null`，存在 `start > today` 的最早一段 → `scheduled`。
5. 否则，区间为空 → `never`；有区间 → `ended`。

`ENDING_SOON_DAYS = 7`，边界为闭区间：第 7 天仍是「即将停用」，第 8 天回到「进行中」。

覆盖判定：

```ts
function intervalCovers(interval: Interval, date: string): boolean {
  return interval.start <= date && (interval.end === null || date <= interval.end);
}
```

- 只看日期是否落在 `[start, end ?? +∞]`，不看 `everyDays`。
- 「每 N 天」只决定今天是否要打卡，不决定任务是否处于启用阶段。
- 今天命中的最早一段不是工作区间的起点，多段重叠时以 `start` 最晚的一段为准。

## 领域 API

```ts
const ENDING_SOON_DAYS = 7;

type TaskPhase =
  | "never"
  | "scheduled"
  | "active"
  | "activeUntil"
  | "endingToday"
  | "endingLater"
  | "ended";

interface TaskLifecycle {
  phase: TaskPhase;
  /** 今天命中的最新一段；未覆盖今天时为 null。 */
  current: Interval | null;
  /** 未来最早开始的一段；今天已覆盖或没有未来段时为 null。 */
  next: Interval | null;
  /** 起止列展示用的最新一段。 */
  latest: Interval | null;
}

taskLifecycle(task: Task, today: string): TaskLifecycle
```

- `latest` 始终是排序后的最后一段，用于任务管理表「启用日期 / 截止日期」列。
- `current` 与 `next` 互斥。
- `taskLifecycle` 纯函数，不依赖 React / store / 数据库。

任务管理状态映射：

| phase | 任务管理状态 |
|---|---|
| `active` | 进行中 |
| `activeUntil` | 进行中 |
| `scheduled` | 未开始 |
| `endingToday` | 今日为止 |
| `endingLater` | 即将停用 |
| `never` | 已停用 |
| `ended` | 已停用 |

`isRetired(task, today)` 改为 `phase === "never" || phase === "ended"`，任务表、类型移入/移出弹窗与任务管理使用同一判定。

## 操作列

操作由 phase 派生，不再看 `hasOpen`：

| phase | 停用 / 重新启用 | 编辑 | 删除 |
|---|---|---|---|
| `active` | 停用 | 有 | 有 |
| `activeUntil` | 无 | 有 | 有 |
| `endingToday` | 无 | 有 | 有 |
| `endingLater` | 无 | 有 | 有 |
| `ended` | 重新启用 | 有 | 有 |
| `never` | 重新启用 | 有 | 有 |
| `scheduled` | 无 | 有 | 有 |

- 「停用」只对开放区间有意义；已经填了截止日的进行中任务没有可关的区间。
- 「重新启用」只出现在已停用组；还在进行中的任务想延期，直接编辑截止日期。
- 「未开始」的任务还没有开放区间可关，也没有结束的区间可续，因此不显示停用 / 重新启用。要取消未来启用，使用编辑或删除，或等后续版本提供「删除未来区间」。

## 边界

- 区间长度为 0 天：`start === end`，当天为 `endingToday`。
- 未来区间 `end < today` 属于非法数据；按 `start > today` 仍判为 `scheduled`，不额外写库。
- 多段区间空档：今天在空档、后面还有区间 → `scheduled`，不提前归入已停用。
- 多段区间重叠：取 `start` 最晚的覆盖段。
- `everyDays > 1` 且今天不是周期日：仍在区间内，状态按区间判断，不显示「未开始」。
- 跨年、闰年、月末：全部按 `YYYY-MM-DD` 字符串比较，不解析月份或日期片段。
- 截止日窗口按日历天算：`end - today = 7` 是「即将停用」的最后一天，`8` 天回到「进行中」。

## 验收

| # | 操作 | 预期 |
|---|---|---|
| 1 | 新建 `2026-12-07 – 2027-01-15`，今天 `2026-12-04` | 状态「未开始」，不显示停用 / 重新启用 |
| 2 | 新建 `2026-11-10 – 2026-11-20`，今天 `2026-11-04` | 状态「未开始」 |
| 3 | 区间 `2026-10-01 – 2026-11-11`，今天 `2026-11-04` | 状态「即将停用」，不显示停用 / 重新启用 |
| 4 | 区间 `2026-10-01 – 2026-11-12`，今天 `2026-11-04` | 状态「进行中」，截止日仍在日期列显示 |
| 5 | 区间 `2026-10-01 – 2026-11-04`，今天 `2026-11-04` | 状态「今日为止」，不显示停用 / 重新启用 |
| 6 | 区间 `2026-10-01 – null`，今天 `2026-11-04` | 状态「进行中」，操作列显示停用 |
| 7 | 区间 `2026-09-01 – 2026-10-01`，今天 `2026-11-04` | 状态「已停用」，收进表尾折叠组，可重新启用 |
| 8 | 同一任务两段：`2026-09-01 – 2026-10-01`、`2026-12-01 – null`，今天 `2026-11-04` | 状态「未开始」，任务表仍留在原类型分组 |
| 9 | 任务没有区间 | 状态「已停用」，可重新启用 |
| 10 | 区间 `2026-11-05 – 2027-02-15`，今天 `2026-12-04` | 状态「进行中」，不显示停用 / 重新启用 |

