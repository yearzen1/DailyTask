# 任务与区间参考

> 类型：参考
> 状态：稳定
> 适用版本：v0.1.9+
> 相关：reference/checkins.md、how-to/manage-tasks.md

---

## 1. Task

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | UUID |
| `name` | string | 当前名字；有 `namePeriods` 时以最新段为准 |
| `typeId` | string | 所属类型 id；缺省时回退 `category`（兼容旧数据） |
| `category` | `voluntary` / `forced` | 类型根节点缓存；只用于兼容旧版本与导出回退 |
| `intervals` | Interval[] | 至少一段 |
| `namePeriods` | NamePeriod[] | 名称历史；缺省时按 `name` 合成一段 |
| `order` | number | `sort_order` |
| `createdAt` | ISO string | |
| `updatedAt` | ISO string | |

## 1.5 TaskType

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | 内置为 `voluntary` / `forced`，自定义为 UUID |
| `name` | `string \| null` | null = 内置类型，显示跟随界面语言 |
| `parentId` | `string \| null` | null = 顶层 |
| `order` | number | 同级 `sort_order` |
| `systemKey` | `voluntary` / `forced` \| null | 内置类型标记 |
| `color` | string \| null | 调色板 key；null 用默认色 |

- 一个任务只属于一个类型
- 类型可任意嵌套；父组折叠隐藏全部子孙
- 内置类型与自定义类型行为一致，可拖动、嵌套和删除；有任务或子类型时拒绝删除
- 同一父级下名称唯一；不能把类型挂到自己的子孙下

## 1.6 RotationGroup（轮换组）

轮换组是一组任务按日历分块轮流出现，例如健身的「深蹲 / 卧推 / 硬拉」，也可以设置每天做多个动作。它只是创建与编辑期的编排信息：编译成错开的区间，运行时不参与判定。

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | UUID |
| `anchor` | `YYYY-MM-DD` | 当前周期的第 1 天；编辑重排后更新 |
| `perDay` | number | 每天做几个动作，1–成员数；缺省 1 |
| `taskIds` | string[] | 按轮换顺序排列的任务 id，2–12 个 |
| `createdAt` | ISO string | |
| `updatedAt` | ISO string | |

- `dayCount = ceil(成员数 / perDay)`
- 第 `i` 个成员的开放区间 `start = anchor + floor(i / perDay)`，`everyDays = dayCount`
- 元数据存在 `settings.rotationGroups`，不建表
- 成员被编辑、停用或删除后组失效：显示「轮换组（需修复）」，任务仍按自己的区间运行
- 删除成员任务：剩余现存成员 ≥ 2 时从下个周期自动重排；< 2 时组解散，最后任务保留自己的区间
- 启动 / 打开任务管理 / 导入后清理「现存成员 < 2」的组
- 一个任务最多属于一个有效轮换组
- 编辑从下一个周期起点生效，当前周期按旧计划跑完
- 详细规则见 [specs/plan-spec.md](../specs/plan-spec.md)

## 2. Interval

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | UUID |
| `taskId` | string | |
| `start` | `YYYY-MM-DD` | 含当天 |
| `end` | `YYYY-MM-DD \| null` | 截止日期，含当天；null = 一直有效 |
| `everyDays` | number | 1 = 每天；N = 每 N 天；缺省 1 |

## 2.5 NamePeriod

| 字段 | 类型 | 说明 |
|---|---|---|
| `id` | string | UUID；旧数据/测试数据的合成段用 taskId |
| `taskId` | string | |
| `name` | string | 该段显示的名字 |
| `start` | `YYYY-MM-DD` | 含当天 |
| `end` | `YYYY-MM-DD \| null` | null = 至今 |

- 一个任务至少有一段
- 按 `start` 升序读取；最新一段就是当前名字
- 同一任务同日只能有一段（唯一索引）
- `tasks.name` 只作为当前名字缓存，读取时以最新段为准

## 2.6 改名

- 默认从逻辑今天起生效：当前段 `end = today − 1`，追加一段从 `today` 开始
- 同名不操作
- 当前段已经 `start >= today`、任务今天刚创建、或勾选「只修正当前名字」时，原地改写当前段
- 改名不改任何打卡记录
- 网格与统计按名称段拆行；旧段以段结束日为统计终点

## 3. 适用性

```ts
isApplicable(intervals, date)
```

命中条件：

1. `start ≤ date ≤ (end ?? +∞)`
2. `everyDays === 1 || diffDays(date, start) % everyDays === 0`

- 锚点是该段 `start`
- 每段独立
- 任一命中即适用

## 4. 截止 / 停用 / 重新启用

- 截止日期就是区间 `end`：含当天，次日任务不再出现
- 新建任务时可留空（一直有效），也可直接设截止日期
- 停用：把开放区间 `end` 设为所选日期（含当天）
- 重新启用：追加新段，`start` = 所选日期，`end = null`
- 新段继承上一段 `everyDays`
- 历史段与打卡不变
- 今日页和挂件显示当前区间 `end` 的倒计时：`0` = 今天截止，`N` = 还差 N 天

## 5. 任务状态

状态由任务生命周期统一判定（详见 [specs/task-lifecycle.md](../specs/task-lifecycle.md)），先看今天被哪一段区间覆盖：

| 状态 | 条件 |
|---|---|
| `active` | 今天在某段区间内，且该段 `end = null`，或 `end - today > 7` |
| `endingToday` | 今天在某段区间内，且该段 `end = today` |
| `endingLater` | 今天在某段区间内，且 `1 ≤ end - today ≤ 7` |
| `scheduled` | 今天不在任何区间内，但存在 `start > today` 的区间 |
| `disabled` | 今天不在任何区间内，且没有未来区间；或没有任何区间 |

优先级：

1. 今天覆盖的段优先于未来段，即使后面还有新段。
2. `scheduled` 优先于 `disabled`：空档里还有未来段时任务仍是「未开始」，不提前归入已停用。
3. 多段重叠时，取 `start` 最晚的覆盖段；排序再按 `end`，`null` 视为最晚。
4. 未来才开始但已经填了截止日的区间仍然是 `scheduled`，不会因为 `end > today` 被标成 `endingLater`。
5. 「即将停用」有 7 天窗口：截止日在第 8 天及以后仍是「进行中」，第 7 天进入「即将停用」。
6. `everyDays` 只决定今天是否要打卡，不参与状态判定。

示例：

- 今天 `2026-12-04`，区间 `2026-12-07 – 2027-01-15` 整段都在未来 → `scheduled`（未开始）。
- 今天 `2026-12-04`，区间 `2026-11-05 – 2027-02-15` 已开始、截止日还很远 → `active`（进行中）。

## 6. 删除

显式级联：

```text
checkins → task_name_periods → task_intervals → tasks
```

不依赖 SQLite 外键开关。
